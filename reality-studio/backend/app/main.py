"""Reality Studio backend: FastAPI app exposing the vision WebSocket and the agent / generation endpoints.

Run with ``python -m app.main`` (or ``./start.sh`` from the project root).
"""

from __future__ import annotations

import asyncio
import json
import logging
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import protocol
from .config import settings
from .devices import DEVICE

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("reality")

FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"


class ModelHub:
    """Loads the vision models in a background thread so the HTTP server is reachable immediately."""

    def __init__(self) -> None:
        self.models = None
        self.state = "loading"
        self.error: str | None = None
        self.ready = threading.Event()
        self.load_s = 0.0

    def load(self) -> None:
        t0 = time.perf_counter()
        try:
            from .session import Models
            from .vision.depth import create_depth
            from .vision.detector import create_detector
            from .vision.segmenter import SAM2MemoryTracker, create_segmenter
            from .workers import PriorityWorker

            seg = create_segmenter()
            memory = None
            if settings.sam2_memory:
                try:
                    memory = SAM2MemoryTracker(settings.sam_model or "sam2.1_b.pt")
                except Exception as e:  # pragma: no cover
                    log.warning("SAM2 memory tracker unavailable: %s", e)
            self.models = Models(segmenter=seg, segmenter_name=getattr(seg, "name", "?"), worker=PriorityWorker(),
                                 depth=create_depth(), detector=create_detector(), memory=memory)
            self.state = "ready"
        except Exception as e:  # pragma: no cover
            log.exception("model loading failed")
            self.state, self.error = "error", str(e)
        finally:
            self.load_s = time.perf_counter() - t0
            self.ready.set()

    def describe(self) -> dict:
        m = self.models
        return {
            "state": self.state, "error": self.error, "load_s": round(self.load_s, 1),
            "segmenter": None if m is None else m.segmenter_name,
            "segmenter_deep": None if m is None else bool(getattr(m.segmenter, "is_deep", False)),
            "depth": None if m is None or m.depth is None else m.depth.model_id,
            "detector": None if m is None or m.detector is None else m.detector.name,
            "sam2_memory": None if m is None else m.memory is not None,
            "latencies": {} if m is None else m.latencies,
        }


hub = ModelHub()


@asynccontextmanager
async def lifespan(_: FastAPI):
    threading.Thread(target=hub.load, name="model-loader", daemon=True).start()
    yield


app = FastAPI(title="Reality Studio", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

from .live import router as live_router  # noqa: E402

app.include_router(live_router)


@app.get("/api/health")
async def health() -> dict:
    from .agent.claude_agent import agent
    from .gen.genedit import editor
    from .gen.transcribe import transcriber
    from .live import status as live_status

    return {
        "ok": True,
        "device": DEVICE.as_dict(),
        "models": hub.describe(),
        "claude": {"available": agent.available, "model": settings.anthropic_model if agent.available else None,
                   "snapshots": settings.allow_snapshots},
        "genedit": editor.status(),
        "whisper": transcriber.status(),
        "live": live_status(),
    }


@app.post("/api/agent")
async def run_agent(req: dict) -> JSONResponse:
    from .agent.claude_agent import AgentUnavailable, agent

    try:
        return JSONResponse(await agent.run(req))
    except AgentUnavailable as e:
        return JSONResponse({"source": "unavailable", "error": str(e)}, status_code=503)
    except Exception as e:
        log.warning("agent call failed: %s", e)
        return JSONResponse({"source": "error", "error": f"{type(e).__name__}: {e}"[:300]}, status_code=502)


@app.post("/api/generate")
async def generate(req: dict) -> dict:
    """Object edit: RGBA crop (alpha = object mask, RGB = camera pixels incl. context) -> RGBA sprite."""
    from .gen.genedit import GenEditUnavailable, decode_b64_image, editor, encode_png_b64

    if not editor.available:
        raise HTTPException(503, editor.error)
    try:
        img = decode_b64_image(req["image"])
        if img.ndim != 3 or img.shape[2] != 4:
            raise ValueError("expected an RGBA png")
        r = await editor.edit_object(img[..., :3].copy(), img[..., 3].copy(), str(req.get("prompt", ""))[:300],
                                     str(req.get("label", "object"))[:40])
        return {"image": encode_png_b64(r["rgba"]), "box": r["box"], "text": r["text"],
                "latency_ms": round(editor.last_latency_ms), "model": editor.model_id}
    except GenEditUnavailable as e:
        raise HTTPException(503, str(e))
    except (KeyError, ValueError) as e:
        raise HTTPException(422, str(e))


@app.post("/api/edit")
async def edit_scene(req: dict) -> dict:
    """Scene edit: full camera frame (jpeg) + instruction -> RGBA layer of only the changed pixels."""
    from .gen.genedit import GenEditUnavailable, decode_b64_image, editor, encode_png_b64

    if not editor.available:
        raise HTTPException(503, editor.error)
    try:
        import cv2

        frame = decode_b64_image(req["image"], cv2.IMREAD_COLOR)
        keep = decode_b64_image(req["keep"], cv2.IMREAD_GRAYSCALE) if req.get("keep") else None
        r = await editor.edit_frame(frame, str(req.get("prompt", ""))[:400], keep)
        return {"image": encode_png_b64(r["rgba"]), "box": r["box"], "changed": r["changed"], "text": r["text"],
                "latency_ms": round(editor.last_latency_ms), "model": editor.model_id}
    except GenEditUnavailable as e:
        raise HTTPException(503, str(e))
    except (KeyError, ValueError) as e:
        raise HTTPException(422, str(e))


@app.post("/api/transcribe")
async def transcribe(audio: UploadFile = File(...)) -> dict:
    from .gen.transcribe import transcriber

    if not transcriber.available:
        raise HTTPException(503, transcriber.error)
    data = await audio.read()
    return await asyncio.to_thread(transcriber.transcribe, data)


@app.websocket("/ws/vision")
async def vision_ws(ws: WebSocket) -> None:
    await ws.accept()
    send_lock = asyncio.Lock()

    async def send_bytes(b: bytes) -> None:
        async with send_lock:
            try:
                await ws.send_bytes(b)
            except Exception:
                pass

    async def send_json(m: dict) -> None:
        async with send_lock:
            try:
                await ws.send_text(json.dumps(m))
            except Exception:
                pass

    await send_json({"type": "hello", "device": DEVICE.as_dict(), "models": hub.describe()})
    while not hub.ready.is_set():
        await asyncio.sleep(0.25)
        await send_json({"type": "status", "event": "loading", "models": hub.describe()})
    if hub.models is None:
        await send_json({"type": "status", "event": "error", "error": hub.error})
        await ws.close()
        return
    from .session import VisionSession

    sess = VisionSession(hub.models, send_bytes, send_json)
    await send_json({"type": "ready", "models": hub.describe(), "mode": sess.tracker.mode,
                     "resegInterval": sess.tracker.reseg_interval})
    busy = False
    pending: tuple[dict, memoryview] | None = None

    async def process(h: dict, p: memoryview) -> None:
        nonlocal busy, pending
        busy = True
        try:
            await sess.on_frame(h, p)
            # frame dropping: only the newest frame that arrived while busy is processed
            while pending is not None:
                (h2, p2), pending = pending, None
                await sess.on_frame(h2, p2)
        except Exception:
            log.exception("frame processing failed")
        finally:
            busy = False

    try:
        while True:
            msg = await ws.receive()
            if msg["type"] == "websocket.disconnect":
                break
            if msg.get("bytes") is not None:
                header, payload = protocol.unpack(msg["bytes"])
                if header.get("type") == "frame":
                    if busy:
                        if pending is not None:  # tell the client the superseded frame was dropped
                            await send_json({"type": "dropped", "frameId": pending[0].get("frameId")})
                        pending = (header, payload)
                    else:
                        asyncio.create_task(process(header, payload))
            elif msg.get("text") is not None:
                try:
                    await sess.on_message(json.loads(msg["text"]))
                except Exception as e:
                    log.exception("message failed")
                    await send_json({"type": "error", "error": str(e)[:200]})
    except WebSocketDisconnect:
        pass
    finally:
        sess.close()


if FRONTEND_DIST.exists():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{path:path}")
    async def spa(path: str):
        f = FRONTEND_DIST / path
        if path and f.is_file():
            return FileResponse(f)
        return FileResponse(FRONTEND_DIST / "index.html")


def main() -> None:
    import uvicorn

    uvicorn.run(app, host=settings.host, port=settings.port, log_level="info", ws_max_size=16 * 1024 * 1024)


if __name__ == "__main__":
    main()
