"""One vision session per WebSocket connection.

The browser owns the camera and the renderer. It streams downscaled JPEG frames (plus MediaPipe hand
landmarks) to this session and receives, for every frame, the tracked object masks *for that frame id*, so
that the renderer can composite effects on exactly the frame the masks were computed for.

Threads:
- the asyncio loop receives messages and sends replies (never blocks on vision work);
- a per-session single-thread executor runs ``MultiObjectTracker.step`` (cheap: LK + guided filter);
- the shared ``PriorityWorker`` runs the accelerator-bound models (SAM, depth, detection).
"""

from __future__ import annotations

import asyncio
import base64
import logging
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any

import cv2
import numpy as np

from . import protocol
from .config import settings
from .devices import DEVICE
from .vision import refine as R
from .vision.detector import Detection, Detector, clean_phrase, normalize_name
from .vision.depth import DepthEstimator
from .vision.segmenter import Prompt, Segmenter, SAM2MemoryTracker
from .vision.tracker import FINGERTIPS, MODES, MultiObjectTracker
from .workers import (PRIORITY_DEPTH, PRIORITY_DETECT, PRIORITY_FIND, PRIORITY_RESEG, PRIORITY_SELECT,
                      PriorityWorker)

log = logging.getLogger("reality.session")


@dataclass
class Models:
    segmenter: Segmenter
    segmenter_name: str
    worker: PriorityWorker
    depth: DepthEstimator | None = None
    detector: Detector | None = None
    memory: SAM2MemoryTracker | None = None
    latencies: dict[str, float] = field(default_factory=dict)


class VisionSession:
    DEPTH_PERIOD = 0.33
    DETECT_PERIOD = 1.5

    def __init__(self, models: Models, send_bytes, send_json) -> None:
        self.m = models
        self._send_bytes = send_bytes
        self._send_json = send_json
        self.loop = asyncio.get_running_loop()
        self.exec = ThreadPoolExecutor(max_workers=1, thread_name_prefix="track")
        interval = settings.reseg_interval or (0.35 if DEVICE.device == "cuda" else 0.8)
        mode = "sam2mem" if (settings.sam2_memory and models.memory is not None) else "flow+sam"
        self.tracker = MultiObjectTracker(models.segmenter, submit_reseg=self._submit_reseg,
                                          reseg_interval=interval, mode=mode, memory_tracker=models.memory)
        self.shape: tuple[int, int] | None = None
        self.detections: list[Detection] = []
        self.det_frame: int = -1
        self.det_shape: tuple[int, int] = (1, 1)
        self.last_depth = 0.0
        self.last_detect = 0.0
        self.depth_enabled = models.depth is not None
        self.detect_enabled = models.detector is not None
        self.debug = False
        self.debug_every = 4
        self.frame_count = 0
        self.closed = False
        self.sam_ms = 0.0
        self._labels: dict[int, str] = {}

    # ------------------------------------------------------------------ plumbing
    def _send_threadsafe_json(self, msg: dict) -> None:
        if not self.closed:
            self.loop.call_soon_threadsafe(lambda: asyncio.ensure_future(self._send_json(msg)))

    def _send_threadsafe_bytes(self, data: bytes) -> None:
        if not self.closed:
            self.loop.call_soon_threadsafe(lambda: asyncio.ensure_future(self._send_bytes(data)))

    def _submit_reseg(self, fn, key: str):
        def timed() -> None:
            t0 = time.perf_counter()
            fn()
            self.sam_ms = (time.perf_counter() - t0) * 1000
            self.m.latencies["sam_ms"] = self.sam_ms

        return self.m.worker.submit(PRIORITY_RESEG, timed, key=f"{id(self)}:{key}")

    def close(self) -> None:
        self.closed = True
        self.exec.shutdown(wait=False, cancel_futures=True)

    # ------------------------------------------------------------------ frames
    async def on_frame(self, header: dict, payload: memoryview) -> None:
        t_recv = time.perf_counter()
        buf = np.frombuffer(payload, np.uint8)
        bgr = await self.loop.run_in_executor(self.exec, cv2.imdecode, buf, cv2.IMREAD_COLOR)
        if bgr is None:
            await self._send_bytes(protocol.pack({"type": "tracks", "frameId": header.get("frameId"),
                                                  "error": "decode"}))
            return
        h, w = bgr.shape[:2]
        if self.shape is not None and self.shape != (h, w):
            # camera / resolution change: masks no longer map, start over
            self.tracker.clear()
            self.tracker.prev_gray = None
            self.tracker.frames.clear()
            await self._send_json({"type": "status", "event": "tracking_reset", "reason": "resolution"})
        self.shape = (h, w)
        fid = int(header.get("frameId", 0))
        hands = header.get("hands") or []
        decode_ms = (time.perf_counter() - t_recv) * 1000
        timings = await self.loop.run_in_executor(self.exec, self.tracker.step, fid, bgr, hands)
        timings["decode_ms"] = decode_ms
        self.frame_count += 1
        self._maybe_recover()
        msg = self._tracks_message(fid, timings, header.get("ts"))
        await self._send_bytes(msg)
        now = time.time()
        if self.depth_enabled and now - self.last_depth > self.DEPTH_PERIOD:
            self.last_depth = now
            self._submit_depth(fid, bgr)
        if self.detect_enabled and now - self.last_detect > self.DETECT_PERIOD:
            self.last_detect = now
            self._submit_detect(fid, bgr)
        if self.debug and self.frame_count % self.debug_every == 0:
            await self._send_debug(fid)

    def _tracks_message(self, fid: int, timings: dict, ts: Any) -> bytes:
        objs = []
        chunks: list[bytes] = []
        offset = 0
        h, w = self.shape or (1, 1)
        S = np.diag([1.0 / w, 1.0 / h, 1.0])
        Si = np.diag([w, h, 1.0])
        for o in self.tracker.snapshot():
            soft = o.soft
            if o.front is not None:
                soft = soft * (1 - o.front)
            hard = (soft > 0.5).astype(np.uint8)
            bb = R.mask_bbox(hard)
            entry: dict[str, Any] = {
                "id": f"obj_{o.id}", "num": o.id, "label": o.label, "state": o.state, "conf": round(o.conf, 3),
                "area": float(hard.sum()) / (w * h), "depth": None if o.depth is None else round(o.depth, 3),
                "meanColor": [round(c, 3) for c in o.mean_color], "tiou": round(o.temporal_iou, 3),
                "inliers": o.inliers, "motion": round(o.motion_px, 2),
                "pose": (S @ o.pose @ Si)[:2].round(5).tolist(),
                "resegs": [o.resegs_accepted, o.resegs_rejected],
            }
            if bb is not None:
                x0, y0, x1, y1 = bb
                pad = 6
                cx0, cy0 = max(0, x0 - pad), max(0, y0 - pad)
                cx1, cy1 = min(w, x1 + pad + 1), min(h, y1 + pad + 1)
                crop = np.ascontiguousarray((np.clip(soft[cy0:cy1, cx0:cx1], 0, 1) * 255).astype(np.uint8))
                data = crop.tobytes()
                M = cv2.moments(hard, binaryImage=True)
                cx, cy = (M["m10"] / M["m00"], M["m01"] / M["m00"]) if M["m00"] > 0 else ((x0 + x1) / 2,
                                                                                          (y0 + y1) / 2)
                entry.update({
                    "bbox": [x0 / w, y0 / h, (x1 + 1) / w, (y1 + 1) / h],
                    "centroid": [cx / w, cy / h],
                    "crop": [cx0, cy0, cx1 - cx0, cy1 - cy0],
                    "offset": offset, "length": len(data),
                    "trail": [[round(x / w, 4), round(y / h, 4)] for x, y, _ in list(o.trail)[-30::3]],
                })
                chunks.append(data)
                offset += len(data)
            objs.append(entry)
        lat = dict(self.m.latencies)
        lat.update({k: round(v, 2) for k, v in timings.items()})
        header = {"type": "tracks", "frameId": fid, "ts": ts, "maskW": w, "maskH": h, "objects": objs,
                  "timings": lat}
        return protocol.pack(header, b"".join(chunks))

    async def _send_debug(self, fid: int) -> None:
        tr = self.tracker
        self.tracker.want_flow_viz = True
        h, w = self.shape or (1, 1)
        raw = np.zeros((h, w), np.uint8)
        ref = np.zeros((h, w), np.uint8)
        for o in tr.snapshot():
            if o.raw is not None and o.raw.shape == raw.shape:
                raw = np.maximum(raw, (np.clip(o.raw, 0, 1) * 255).astype(np.uint8))
            ref = np.maximum(ref, (np.clip(o.soft, 0, 1) * 255).astype(np.uint8))
        parts = {"raw_mask": raw, "refined_mask": ref}
        if tr.flow_viz is not None:
            parts["flow"] = tr.flow_viz
        if tr.hand_mask is not None:
            parts["hand_mask"] = tr.hand_mask * 255
        for kind, img in parts.items():
            ok, enc = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 70])
            if ok:
                await self._send_bytes(protocol.pack({"type": "debug", "kind": kind, "frameId": fid}, enc.tobytes()))

    # ------------------------------------------------------------------ background models
    def _submit_depth(self, fid: int, bgr: np.ndarray) -> None:
        de = self.m.depth

        def job() -> None:
            d = de.infer(bgr, out_size=(bgr.shape[1] // 2, bgr.shape[0] // 2))
            self.tracker.depth_map = d
            self.m.latencies["depth_ms"] = round(de.last_latency_ms, 1)
            self._send_threadsafe_bytes(protocol.pack({"type": "depth", "frameId": fid, "w": d.shape[1],
                                                       "h": d.shape[0]}, d.tobytes()))

        self.m.worker.submit(PRIORITY_DEPTH, job, key=f"{id(self)}:depth")

    def _submit_detect(self, fid: int, bgr: np.ndarray) -> None:
        det = self.m.detector

        def job() -> None:
            dets = det.detect(bgr, conf=0.35)
            self.detections, self.det_frame, self.det_shape = dets, fid, bgr.shape[:2]
            self.m.latencies["detect_ms"] = round(det.last_latency_ms, 1)
            h, w = bgr.shape[:2]
            self._send_threadsafe_json({"type": "detections", "frameId": fid,
                                        "items": [d.as_dict(w, h) for d in dets]})

        self.m.worker.submit(PRIORITY_DETECT, job, key=f"{id(self)}:detect")

    def _maybe_recover(self) -> None:
        """Re-acquire lost objects by matching the latest detections on label + colour histogram."""
        now = time.time()
        lost = [o for o in self.tracker.snapshot() if o.state == "lost" and o.lost_since
                and now - o.lost_since > 0.4]
        if not lost or not self.detections or self.tracker.cur_bgr is None:
            return
        if self.det_shape != self.shape or now - self.last_detect > 2 * self.DETECT_PERIOD:
            return
        taken = set()
        live = [o for o in self.tracker.snapshot() if o.state != "lost"]
        for o in lost:
            best, best_s = None, 0.0
            for d in self.detections:
                if d.mask is None or d.id in taken or normalize_name(d.label) != normalize_name(o.label):
                    continue
                dm = (d.mask > 0.5).astype(np.uint8)
                if any(R.iou(dm, l.hard) > 0.3 for l in live):
                    continue
                s = R.hist_similarity(o.hist, R.color_hist(self.tracker.cur_bgr, dm))
                if s > best_s:
                    best, best_s = d, s
            if best is not None and best_s > 0.45:
                taken.add(best.id)
                oid = self.tracker.register(self.det_frame, best.mask, o.label, obj_id=o.id)
                if oid is not None:
                    self._send_threadsafe_json({"type": "status", "event": "recovered", "id": f"obj_{oid}",
                                                "similarity": round(best_s, 3)})

    # ------------------------------------------------------------------ commands
    async def on_message(self, msg: dict) -> None:
        t = msg.get("type")
        if t == "select":
            self._select(msg)
        elif t == "select_detection":
            self._select_detection(msg)
        elif t == "find":
            self._find(msg)
        elif t == "remove_object":
            self.tracker.remove(_num(msg.get("id")))
        elif t == "rename":
            o = self.tracker.objects.get(_num(msg.get("id")))
            if o is not None:
                o.label = str(msg.get("label", o.label))[:40]
        elif t == "reset":
            self.tracker.clear()
        elif t == "settings":
            if "mode" in msg and msg["mode"] in MODES:
                if msg["mode"] != "sam2mem" or self.m.memory is not None:
                    self.tracker.mode = msg["mode"]
            if "debug" in msg:
                self.debug = bool(msg["debug"])
                self.tracker.want_flow_viz = self.debug
            if "depth" in msg:
                self.depth_enabled = bool(msg["depth"]) and self.m.depth is not None
            if "detect" in msg:
                self.detect_enabled = bool(msg["detect"]) and self.m.detector is not None
            if "resegInterval" in msg:
                self.tracker.reseg_interval = float(msg["resegInterval"])
            await self._send_json({"type": "settings_ack", "mode": self.tracker.mode, "debug": self.debug,
                                   "depth": self.depth_enabled, "detect": self.detect_enabled,
                                   "resegInterval": self.tracker.reseg_interval})
        elif t == "ping":
            await self._send_json({"type": "pong", "t": msg.get("t")})

    def _frame(self, fid: Any, wait_s: float = 0.0) -> tuple[int, np.ndarray] | None:
        tr = self.tracker
        # the client may reference the frame it is displaying, which can still be in flight: wait briefly for it
        deadline = time.monotonic() + wait_s
        while fid is not None and int(fid) > tr.cur_id and time.monotonic() < deadline:
            time.sleep(0.01)
        with tr._lock:
            if fid is not None and int(fid) in tr.frames:
                return int(fid), tr.frames[int(fid)][0]
            if tr.cur_bgr is not None:
                return tr.cur_id, tr.cur_bgr
        return None

    def _label_for(self, mask: np.ndarray, frame_id: int) -> str:
        best, best_iou = "object", 0.25
        if self.det_shape == mask.shape:
            for d in self.detections:
                if d.mask is not None:
                    i = R.iou((d.mask > 0.5).astype(np.uint8), mask)
                    if i > best_iou:
                        best, best_iou = d.label, i
        return best

    def _reply_error(self, req: Any, kind: str, error: str) -> None:
        self._send_threadsafe_json({"type": kind, "requestId": req, "ok": False, "error": error})

    def _select(self, msg: dict) -> None:
        req = msg.get("requestId")
        fr = self._frame(msg.get("frameId"), wait_s=0.4)
        if fr is None:
            self._reply_error(req, "selected", "no frame yet")
            return
        fid, bgr = fr
        h, w = bgr.shape[:2]
        px, py = msg["point"][0] * w, msg["point"][1] * h
        pts, lbs = [(px, py)], [1]
        for q in msg.get("negPoints") or []:
            pts.append((q[0] * w, q[1] * h))
            lbs.append(0)
        # fingertips are negatives so pointing at an object does not select the hand
        hands = [np.array(hd, np.float32)[:, :2] * [w, h] for hd in (msg.get("hands") or []) if len(hd) >= 21]
        if not hands:
            hands = list(self.tracker.hands_px)
        for hd in hands:
            for i in FINGERTIPS:
                fx, fy = hd[i]
                if np.hypot(fx - px, fy - py) > 0.03 * w:
                    pts.append((float(fx), float(fy)))
                    lbs.append(0)
        box = msg.get("box")
        prompt = Prompt(box=tuple(np.array(box) * [w, h, w, h]) if box else None, points=pts, labels=lbs)
        replace = _num(msg.get("replaceId")) if msg.get("replaceId") else None

        def clean(mask: np.ndarray, hm: np.ndarray | None) -> np.ndarray:
            hard = (mask > 0.5).astype(np.uint8)
            if hm is not None:
                hard = hard * (1 - hm)
            return R.keep_main_components(R.morph_clean(hard))

        def bg_like(hard: np.ndarray) -> bool:
            # SAM's "whole desk" answer: very large, or large and spanning several image borders
            frac = float(hard.mean())
            borders = int(hard[0].any()) + int(hard[-1].any()) + int(hard[:, 0].any()) + int(hard[:, -1].any())
            return frac > 0.35 or (frac > 0.15 and borders >= 2)

        def job() -> None:
            t0 = time.perf_counter()
            (mask, score), = self.m.segmenter.segment_multi(bgr, [prompt])
            hm = R.hand_mask_from_landmarks(hands, (h, w))
            hard = clean(mask, hm)
            if (hard.sum() < 30 or bg_like(hard)) and not box:
                # the click / fingertip landed just off the object (e.g. inside a banana's curve): re-prompt on a
                # small ring around it and snap to the nearest object-sized mask
                r = 0.035 * w
                ring = [(px + r * np.cos(a), py + r * np.sin(a)) for a in np.linspace(0, 2 * np.pi, 8, endpoint=False)]
                ring = [(x, y) for x, y in ring if 0 <= x < w and 0 <= y < h]
                cands = self.m.segmenter.segment_multi(
                    bgr, [Prompt(points=[q] + pts[1:], labels=[1] + lbs[1:]) for q in ring])
                best = None
                for (m2, s2) in cands:
                    h2 = clean(m2, hm)
                    if h2.sum() < 30 or h2.mean() > 0.25 or bg_like(h2):
                        continue
                    ys, xs = np.nonzero(h2)
                    dist = float(np.min(np.hypot(xs - px, ys - py)))
                    if dist <= 0.05 * w and (best is None or dist < best[0] - 2 or (abs(dist - best[0]) <= 2 and s2 > best[2])):
                        best = (dist, h2, s2)
                if best is not None:
                    _, hard, score = best
            ms = (time.perf_counter() - t0) * 1000
            if hard.sum() < 30:
                self._reply_error(req, "selected", "nothing segmented there")
                return
            if bg_like(hard) and not box:
                self._reply_error(req, "selected", "that looks like the background — click directly on an object")
                return
            label = msg.get("label") or self._label_for(hard, fid)
            oid = self.tracker.register(fid, hard.astype(np.float32), label, obj_id=replace)
            if oid is None:
                self._reply_error(req, "selected", "object too small")
                return
            self.m.latencies["select_ms"] = round(ms, 1)
            self._send_threadsafe_json({"type": "selected", "requestId": req, "ok": True, "id": f"obj_{oid}",
                                        "label": label, "score": round(float(score), 3), "ms": round(ms, 1)})

        self.m.worker.submit(PRIORITY_SELECT, job)

    def _segment_detection(self, bgr: np.ndarray, d: Detection) -> np.ndarray:
        """Refine a detection into a SAM mask (box prompt); falls back to the detector mask."""
        h, w = bgr.shape[:2]
        try:
            (m, s), = self.m.segmenter.segment_multi(bgr, [Prompt(box=d.box, points=[], labels=[])])
            hard = (m > 0.5).astype(np.uint8)
            if d.mask is not None:
                dm = (d.mask > 0.5).astype(np.uint8)
                if R.iou(hard, dm) < 0.3:
                    hard = dm
            if hard.sum() > 30:
                return hard
        except Exception as e:  # pragma: no cover
            log.warning("box segmentation failed: %s", e)
        if d.mask is not None:
            return (d.mask > 0.5).astype(np.uint8)
        x0, y0, x1, y1 = map(int, d.box)
        out = np.zeros((h, w), np.uint8)
        out[y0:y1, x0:x1] = 1
        return out

    def _select_detection(self, msg: dict) -> None:
        req = msg.get("requestId")
        did = str(msg.get("detId", ""))
        det = next((d for d in self.detections if f"det_{d.id}" == did), None)
        if det is None or self.det_frame not in self.tracker.frames:
            self._reply_error(req, "selected", "detection expired")
            return
        fid, bgr = self.det_frame, self.tracker.frames[self.det_frame][0]

        def job() -> None:
            hard = self._segment_detection(bgr, det)
            oid = self.tracker.register(fid, hard.astype(np.float32), det.label)
            if oid is None:
                self._reply_error(req, "selected", "object too small")
                return
            self._send_threadsafe_json({"type": "selected", "requestId": req, "ok": True, "id": f"obj_{oid}",
                                        "label": det.label, "score": round(det.score, 3)})

        self.m.worker.submit(PRIORITY_SELECT, job)

    def _locate_with_claude(self, bgr: np.ndarray, query: str, want_all: bool) -> list:
        """Fallback grounding for things no detector knows ("my hair"): Claude points, SAM segments.
        Runs on the worker thread; only used when snapshots are allowed (RS_ALLOW_SNAPSHOTS)."""
        from .agent.claude_agent import agent

        if not (agent.available and settings.allow_snapshots):
            return []
        h, w = bgr.shape[:2]
        ok, enc = cv2.imencode(".jpg", bgr, [cv2.IMWRITE_JPEG_QUALITY, 85])
        if not ok:
            return []
        try:
            fut = asyncio.run_coroutine_threadsafe(
                agent.locate(base64.b64encode(enc.tobytes()).decode(), w, h, query, want_all), self.loop)
            insts = fut.result(timeout=20)
        except Exception as e:
            log.warning("claude locate failed: %s", e)
            return []
        log.info("claude located %r: %s", query, insts)

        def seg(pts: list[tuple[float, float]]):
            try:
                (m, _), = self.m.segmenter.segment_multi(bgr, [Prompt(points=pts, labels=[1] * len(pts))])
            except Exception as e:  # pragma: no cover
                log.warning("point segmentation failed: %s", e)
                return None
            hard = (m > 0.5).astype(np.uint8)
            return hard if hard.sum() > 30 else None

        return [(clean_phrase(query) or i["label"], lambda p=i["points"]: seg(p)) for i in insts]

    def _find(self, msg: dict) -> None:
        req = msg.get("requestId")
        query = str(msg.get("query", "")).strip()
        want_all = bool(msg.get("all"))
        exclude = {normalize_name(x) for x in (msg.get("exclude") or [])}
        if self.m.detector is None:
            self._reply_error(req, "found", "object detector unavailable")
            return
        fr = self._frame(None)
        if fr is None:
            self._reply_error(req, "found", "no frame yet")
            return
        fid, bgr = fr

        def job() -> None:
            t0 = time.perf_counter()
            det = self.m.detector
            if query in ("", "*", "everything", "all", "objects"):
                found = [d for d in det.detect(bgr, conf=0.3) if d.label not in ("person", "dining table")]
            else:
                found = det.find(bgr, query)
            found = [d for d in found if normalize_name(d.label) not in exclude]
            found.sort(key=lambda d: -d.score)
            if not want_all:
                found = found[:1]
            cands = [(d.label, lambda d=d: self._segment_detection(bgr, d)) for d in found[:8]]
            # open-vocabulary scores for real objects are often low (0.1-0.3); when nothing is confident,
            # let Claude point at it instead and keep the weak detections only as a last resort
            weak = not found or max(d.score for d in found) < 0.3
            if weak and query not in ("", "*", "everything", "all", "objects"):
                cands = self._locate_with_claude(bgr, query, want_all) or cands
            ids, labels = [], []
            live = self.tracker.snapshot()
            for label, seg in cands:
                hard = seg()
                if hard is None:
                    continue
                # already tracked? reuse that object instead of creating a duplicate (overlap / smaller area,
                # since a tracked mask can be partial, enlarged by an effect's history, or slightly offset)
                def overlap(a: np.ndarray, b: np.ndarray) -> float:
                    inter = float(np.logical_and(a > 0, b > 0).sum())
                    return inter / max(1.0, min(float((a > 0).sum()), float((b > 0).sum())))
                dup = next((o for o in live if overlap(o.hard, hard) > 0.4), None) if \
                    all(o.hard.shape == hard.shape for o in live) else None
                if dup is not None:
                    ids.append(f"obj_{dup.id}")
                    labels.append(dup.label)
                    continue
                oid = self.tracker.register(fid, hard.astype(np.float32), label)
                if oid is not None:
                    ids.append(f"obj_{oid}")
                    labels.append(label)
            ms = (time.perf_counter() - t0) * 1000
            self._send_threadsafe_json({"type": "found", "requestId": req, "ok": bool(ids), "ids": ids,
                                        "labels": labels, "query": query, "ms": round(ms, 1),
                                        "error": None if ids else f"couldn't find '{query}'"})

        self.m.worker.submit(PRIORITY_FIND, job)


def _num(x: Any) -> int:
    s = str(x)
    return int(s.split("_")[-1]) if "_" in s else int(s)
