"""Generative edits via a cloud image-editing model (Google Gemini image models, "Nano Banana").

Design ("generate once, stick forever"): the browser sends ONE frame (or one object crop) plus an instruction;
the model returns an edited copy; we align it to the original, keep only the pixels that actually changed (the
"change mask") and return them as an RGBA layer. The browser then composites that layer every frame, anchored to
the room, to a tracked object or to the person, so the edit persists at full frame rate with no per-frame model.

Configuration: ``GEMINI_API_KEY`` (required) and ``RS_IMAGE_MODEL`` (default ``gemini-3.1-flash-lite-image``).
"""

from __future__ import annotations

import base64
import logging
import time
from typing import Any

import cv2
import numpy as np

from ..config import settings

log = logging.getLogger("reality.genedit")

API_URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
API_REVISION = "2026-05-20"

FRAME_PROMPT = (
    "Edit this webcam photo: {prompt}.\n"
    "Change ONLY what the instruction asks for. Keep every other pixel identical: same framing, camera angle, "
    "people, faces, poses, hands, objects and lighting. Do not crop, zoom, re-frame or add borders or text. "
    "The edit must look photorealistic and match the scene's lighting, perspective and camera grain."
)
OBJECT_PROMPT = (
    "Edit this photo of {label}: {prompt}.\n"
    "Change only the {label} in the middle of the image; keep its position, size, outline and the surroundings the "
    "same. Do not crop, zoom or re-frame. Photorealistic, match the lighting."
)


class GenEditUnavailable(RuntimeError):
    pass


class GenerativeEditor:
    def __init__(self) -> None:
        self.model_id = settings.image_model
        self.error: str | None = None if settings.gemini_api_key else "GEMINI_API_KEY not set"
        self.last_latency_ms = 0.0
        self._client = None

    @property
    def available(self) -> bool:
        return self.error is None

    def status(self) -> dict:
        return {"available": self.available, "model": self.model_id if self.available else None, "error": self.error}

    def _http(self):
        if self._client is None:
            import httpx

            self._client = httpx.AsyncClient(timeout=httpx.Timeout(90.0, connect=10.0))
        return self._client

    async def generate(self, bgr: np.ndarray, instruction: str) -> tuple[np.ndarray, str]:
        """Send one image + instruction, return the edited image (BGR, original size) and any model text."""
        if not self.available:
            raise GenEditUnavailable(self.error)
        ok, buf = cv2.imencode(".jpg", bgr, [cv2.IMWRITE_JPEG_QUALITY, 92])
        if not ok:
            raise ValueError("could not encode image")
        body = {"model": self.model_id, "input": [
            {"type": "text", "text": instruction},
            {"type": "image", "mime_type": "image/jpeg", "data": base64.b64encode(buf.tobytes()).decode()},
        ]}
        t0 = time.perf_counter()
        r = await self._http().post(API_URL, json=body,
                                    headers={"x-goog-api-key": settings.gemini_api_key, "Api-Revision": API_REVISION})
        self.last_latency_ms = (time.perf_counter() - t0) * 1000
        try:
            j = r.json()
        except Exception:
            j = {}
        if r.status_code != 200:
            msg = (j.get("error") or {}).get("message") if isinstance(j.get("error"), dict) else None
            raise GenEditUnavailable(f"image model error {r.status_code}: {(msg or r.text)[:200]}")
        img = _find_image(j)
        text = " ".join(_find_texts(j))[:200]
        if img is None:
            raise ValueError(f"the image model returned no image{': ' + text if text else ''}")
        out = cv2.imdecode(np.frombuffer(base64.b64decode(img["data"]), np.uint8), cv2.IMREAD_COLOR)
        if out is None:
            raise ValueError("could not decode the generated image")
        log.info("gemini edit %.0f ms (%s) %s", self.last_latency_ms, self.model_id, out.shape)
        return out, text

    async def edit_frame(self, bgr: np.ndarray, prompt: str, keep: np.ndarray | None = None) -> dict[str, Any]:
        """Full-frame edit. ``keep`` (optional HxW uint8) marks pixels that must NOT change (e.g. the person)."""
        import asyncio

        out, text = await self.generate(bgr, FRAME_PROMPT.format(prompt=prompt.strip().rstrip(".")))
        rgba, info = await asyncio.to_thread(change_layer, bgr, out, keep)
        return {"rgba": rgba, "text": text, **info}

    async def edit_object(self, bgr: np.ndarray, mask: np.ndarray, prompt: str, label: str) -> dict[str, Any]:
        """Object crop edit; returns an RGBA sprite of the crop size (alpha = object ∪ changed pixels near it)."""
        import asyncio

        out, text = await self.generate(bgr, OBJECT_PROMPT.format(prompt=prompt.strip().rstrip("."),
                                                                  label=label or "object"))
        rgba, info = await asyncio.to_thread(object_layer, bgr, out, mask)
        return {"rgba": rgba, "text": text, **info}


# ----------------------------------------------------------------------------------------------- image ops
def align(src: np.ndarray, gen: np.ndarray) -> np.ndarray:
    """Resize ``gen`` to ``src`` and remove small shifts/zooms the model introduced (ECC affine on grayscale)."""
    h, w = src.shape[:2]
    gen = cv2.resize(gen, (w, h), interpolation=cv2.INTER_AREA if gen.shape[1] > w else cv2.INTER_CUBIC)
    s = 320 / max(h, w)
    a = cv2.GaussianBlur(cv2.cvtColor(cv2.resize(src, None, fx=s, fy=s, interpolation=cv2.INTER_AREA),
                                      cv2.COLOR_BGR2GRAY), (5, 5), 0)
    b = cv2.GaussianBlur(cv2.cvtColor(cv2.resize(gen, None, fx=s, fy=s, interpolation=cv2.INTER_AREA),
                                      cv2.COLOR_BGR2GRAY), (5, 5), 0)
    warp = np.eye(2, 3, dtype=np.float32)
    try:
        _, warp = cv2.findTransformECC(a, b, warp, cv2.MOTION_AFFINE,
                                       (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 60, 1e-4), None, 5)
    except cv2.error:
        return gen
    # reject implausible solutions (the edit itself can fool ECC)
    if abs(warp[0, 0] - 1) > 0.08 or abs(warp[1, 1] - 1) > 0.08 or abs(warp[0, 1]) > 0.05 or abs(warp[1, 0]) > 0.05 \
            or abs(warp[0, 2]) > 0.06 * a.shape[1] or abs(warp[1, 2]) > 0.06 * a.shape[0]:
        return gen
    warp[:, 2] /= s
    return cv2.warpAffine(gen, warp, (w, h), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP,
                          borderMode=cv2.BORDER_REPLICATE)


def change_mask(src: np.ndarray, gen: np.ndarray, min_frac: float = 0.0015) -> np.ndarray:
    """Soft (0..255) mask of pixels that the edit really changed. ``gen`` must already be aligned to ``src``."""
    h, w = src.shape[:2]
    k = max(3, int(round(min(h, w) / 160)) | 1)
    la = cv2.cvtColor(cv2.GaussianBlur(src, (k, k), 0), cv2.COLOR_BGR2LAB).astype(np.float32)
    lb = cv2.cvtColor(cv2.GaussianBlur(gen, (k, k), 0), cv2.COLOR_BGR2LAB).astype(np.float32)
    d = la - lb
    # chroma changes count more than brightness changes (re-rendering often shifts exposure a little)
    diff = np.sqrt(0.5 * d[..., 0] ** 2 + d[..., 1] ** 2 + d[..., 2] ** 2)
    m = (diff > 18.0).astype(np.uint8)
    if m.mean() > 0.6:
        # the model re-rendered the whole picture (relighting, "make it night"): use all of it
        return np.full((h, w), 255, np.uint8)
    u = max(3, int(round(min(h, w) / 100)) | 1)
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (u, u)))
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3 * u, 3 * u)))
    n, lab, stats, _ = cv2.connectedComponentsWithStats(m, 8)
    keep = np.zeros(n, np.uint8)
    min_area = min_frac * h * w
    keep[1:] = (stats[1:, cv2.CC_STAT_AREA] >= min_area).astype(np.uint8)
    m = keep[lab]
    # fill holes (an edited object should be solid even where the new colour happens to match the old one)
    inv = (1 - m).astype(np.uint8)
    n2, lab2, stats2, _ = cv2.connectedComponentsWithStats(inv, 4)
    border = set(np.unique(np.concatenate([lab2[0], lab2[-1], lab2[:, 0], lab2[:, -1]])).tolist())
    holes = np.array([i not in border and stats2[i, cv2.CC_STAT_AREA] < 0.05 * h * w for i in range(n2)], bool)
    m[holes[lab2]] = 1
    m = cv2.dilate(m, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (u, u)))
    soft = cv2.GaussianBlur(m.astype(np.float32) * 255, (2 * u + 1, 2 * u + 1), 0)
    return np.clip(soft, 0, 255).astype(np.uint8)


def _box(alpha: np.ndarray) -> list[float] | None:
    ys, xs = np.nonzero(alpha > 24)
    if not len(xs):
        return None
    h, w = alpha.shape
    return [round(xs.min() / w, 4), round(ys.min() / h, 4), round((xs.max() + 1) / w, 4), round((ys.max() + 1) / h, 4)]


def change_layer(src: np.ndarray, gen: np.ndarray, keep: np.ndarray | None = None) -> tuple[np.ndarray, dict]:
    t0 = time.perf_counter()
    gen = align(src, gen)
    a = change_mask(src, gen)
    if keep is not None:
        k = cv2.resize(keep, (a.shape[1], a.shape[0]), interpolation=cv2.INTER_LINEAR)
        a = (a.astype(np.float32) * (1 - k.astype(np.float32) / 255)).astype(np.uint8)
    rgba = np.dstack([cv2.cvtColor(gen, cv2.COLOR_BGR2RGB), a])
    return rgba, {"box": _box(a), "changed": round(float((a > 127).mean()), 4),
                  "post_ms": round((time.perf_counter() - t0) * 1000, 1)}


def object_layer(src: np.ndarray, gen: np.ndarray, mask: np.ndarray) -> tuple[np.ndarray, dict]:
    t0 = time.perf_counter()
    gen = align(src, gen)
    h, w = mask.shape
    obj = (mask > 127).astype(np.uint8)
    r = max(5, int(0.08 * max(h, w)) | 1)
    near = cv2.dilate(obj, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (r, r)))
    ch = change_mask(src, gen, min_frac=0.004)
    a = np.maximum(cv2.GaussianBlur(obj * 255, (5, 5), 0), ch * near)
    rgba = np.dstack([cv2.cvtColor(gen, cv2.COLOR_BGR2RGB), a.astype(np.uint8)])
    return rgba, {"box": _box(a), "post_ms": round((time.perf_counter() - t0) * 1000, 1)}


def _find_image(o: Any) -> dict | None:
    if isinstance(o, dict):
        if o.get("type") == "image" and isinstance(o.get("data"), str):
            return o
        for v in o.values():
            r = _find_image(v)
            if r:
                return r
    elif isinstance(o, list):
        for v in o:
            r = _find_image(v)
            if r:
                return r
    return None


def _find_texts(o: Any) -> list[str]:
    out: list[str] = []
    if isinstance(o, dict):
        if o.get("type") == "text" and isinstance(o.get("text"), str):
            out.append(o["text"])
        for k, v in o.items():
            if k != "input":
                out += _find_texts(v)
    elif isinstance(o, list):
        for v in o:
            out += _find_texts(v)
    return out


def decode_b64_image(s: str, flags=cv2.IMREAD_UNCHANGED) -> np.ndarray:
    if "," in s[:80]:
        s = s.split(",", 1)[1]
    img = cv2.imdecode(np.frombuffer(base64.b64decode(s), np.uint8), flags)
    if img is None:
        raise ValueError("could not decode image")
    return img


def encode_png_b64(rgba: np.ndarray) -> str:
    ok, buf = cv2.imencode(".png", cv2.cvtColor(rgba, cv2.COLOR_RGBA2BGRA), [cv2.IMWRITE_PNG_COMPRESSION, 3])
    if not ok:
        raise ValueError("encode failed")
    return base64.b64encode(buf.tobytes()).decode()


editor = GenerativeEditor()
