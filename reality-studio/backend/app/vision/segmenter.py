"""Promptable image segmentation backends.

* ``UltralyticsSAM``  - SAM 2.1 (CUDA default) or MobileSAM (Mac/CPU default) through the ultralytics API.
* ``GrabCutSegmenter`` - classical fallback (no deep model), clearly labelled in the UI.

All backends take prompts in pixel coordinates of the given frame and return float32 masks in [0, 1].
"""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass, field

import cv2
import numpy as np

from ..config import settings
from ..devices import DEVICE

log = logging.getLogger("reality.segmenter")


@dataclass
class Prompt:
    box: tuple[float, float, float, float] | None = None  # x0, y0, x1, y1 (pixels)
    points: list[tuple[float, float]] = field(default_factory=list)
    labels: list[int] = field(default_factory=list)  # 1 positive, 0 negative


class Segmenter:
    name = "none"
    is_deep = False
    last_latency_ms = 0.0

    def segment_multi(self, bgr: np.ndarray, prompts: list[Prompt]) -> list[tuple[np.ndarray, float]]:
        raise NotImplementedError

    def segment(self, bgr: np.ndarray, prompt: Prompt) -> tuple[np.ndarray, float]:
        return self.segment_multi(bgr, [prompt])[0]


class GrabCutSegmenter(Segmenter):
    name = "grabcut (classical fallback)"

    def segment_multi(self, bgr, prompts):
        t0 = time.perf_counter()
        out = []
        h, w = bgr.shape[:2]
        for p in prompts:
            if p.box is not None:
                x0, y0, x1, y1 = p.box
            else:
                pos = [pt for pt, lb in zip(p.points, p.labels) if lb == 1] or p.points
                cx, cy = pos[0]
                s = 0.16 * min(w, h)
                x0, y0, x1, y1 = cx - s, cy - s, cx + s, cy + s
            x0, y0 = max(0, int(x0)), max(0, int(y0))
            x1, y1 = min(w - 1, int(x1)), min(h - 1, int(y1))
            if x1 - x0 < 4 or y1 - y0 < 4:
                out.append((np.zeros((h, w), np.float32), 0.0))
                continue
            mask = np.zeros((h, w), np.uint8)
            bgd, fgd = np.zeros((1, 65), np.float64), np.zeros((1, 65), np.float64)
            try:
                cv2.grabCut(bgr, mask, (x0, y0, x1 - x0, y1 - y0), bgd, fgd, 3, cv2.GC_INIT_WITH_RECT)
                for (px, py), lb in zip(p.points, p.labels):
                    cv2.circle(mask, (int(px), int(py)), 5, cv2.GC_FGD if lb == 1 else cv2.GC_BGD, -1)
                if p.points:
                    cv2.grabCut(bgr, mask, None, bgd, fgd, 2, cv2.GC_INIT_WITH_MASK)
            except cv2.error:
                out.append((np.zeros((h, w), np.float32), 0.0))
                continue
            m = np.where((mask == cv2.GC_FGD) | (mask == cv2.GC_PR_FGD), 1.0, 0.0).astype(np.float32)
            out.append((m, 0.5))
        self.last_latency_ms = (time.perf_counter() - t0) * 1000
        return out


class UltralyticsSAM(Segmenter):
    is_deep = True

    def __init__(self, model: str) -> None:
        from ultralytics.models.sam import Predictor, SAM2Predictor

        self.model_name = model
        self.name = model.replace(".pt", "")
        cls = SAM2Predictor if model.startswith("sam2") else Predictor
        overrides = dict(
            conf=0.25,
            task="segment",
            mode="predict",
            imgsz=1024,
            model=str(settings.weights_dir / model),
            device=DEVICE.device,
            quantize="fp16" if DEVICE.fp16 else None,
            save=False,
            verbose=False,
        )
        self._pred = cls(overrides=overrides)
        self._lock = threading.Lock()
        # warm-up so the first click is fast
        dummy = np.zeros((360, 640, 3), np.uint8)
        self.segment(dummy, Prompt(points=[(320, 180)], labels=[1]))

    def segment_multi(self, bgr, prompts):
        t0 = time.perf_counter()
        h, w = bgr.shape[:2]
        out: list[tuple[np.ndarray, float]] = []
        with self._lock:
            self._pred.set_image(bgr)
            try:
                for p in prompts:
                    kw: dict = {}
                    if p.box is not None:
                        kw["bboxes"] = [list(map(float, p.box))]
                    if p.points:
                        if p.box is not None:
                            kw["points"] = [[list(map(float, pt)) for pt in p.points]]
                            kw["labels"] = [list(p.labels)]
                        else:
                            kw["points"] = [[list(map(float, pt)) for pt in p.points]]
                            kw["labels"] = [list(p.labels)]
                    # A lone click is ambiguous (highlight / part / whole object): ask for SAM's three hypotheses
                    # and take the largest one whose score is close to the best, capped to a sane object size.
                    multi = p.box is None
                    res = self._pred(**kw, multimask_output=multi)
                    r = res[0]
                    if r.masks is None or len(r.masks.data) == 0:
                        out.append((np.zeros((h, w), np.float32), 0.0))
                        continue
                    k = 0
                    confs = r.boxes.conf.float().cpu().numpy() if r.boxes is not None else np.ones(len(r.masks.data))
                    if multi and len(r.masks.data) > 1:
                        areas = r.masks.data.float().sum(dim=(1, 2)).cpu().numpy() / float(r.masks.data[0].numel())
                        ok = [i for i in range(len(areas)) if confs[i] >= confs.max() - 0.04 and areas[i] < 0.35]
                        if ok:
                            k = max(ok, key=lambda i: areas[i])
                        else:  # every plausible hypothesis is huge (clicked near the background): take the smallest
                            near = [i for i in range(len(areas)) if confs[i] >= confs.max() - 0.15]
                            k = min(near, key=lambda i: areas[i])
                    m = r.masks.data[k].float().cpu().numpy()
                    if m.shape != (h, w):
                        m = cv2.resize(m, (w, h), interpolation=cv2.INTER_LINEAR)
                    score = float(confs[k]) if len(confs) else 0.9
                    out.append((m.astype(np.float32), score))
            finally:
                self._pred.reset_image()
        self.last_latency_ms = (time.perf_counter() - t0) * 1000
        return out


class SAM2MemoryTracker:
    """Persistent video segmentation with SAM 2's memory bank (ultralytics SAM2DynamicInteractivePredictor).

    Recommended only on CUDA: every call runs the full image encoder plus memory attention.
    Objects are registered with a mask/box prompt; afterwards ``track(frame)`` returns masks for all objects.
    """

    def __init__(self, model: str, max_objects: int = 8) -> None:
        from ultralytics.models.sam import SAM2DynamicInteractivePredictor

        overrides = dict(
            conf=0.25, task="segment", mode="predict", imgsz=1024, model=str(settings.weights_dir / model),
            device=DEVICE.device, quantize="fp16" if DEVICE.fp16 else None, save=False, verbose=False,
        )
        self._pred = SAM2DynamicInteractivePredictor(overrides=overrides, max_obj_num=max_objects)
        self._lock = threading.Lock()
        self.ids: list[int] = []
        self.last_latency_ms = 0.0

    def add(self, bgr: np.ndarray, obj_id: int, box: tuple[float, float, float, float]) -> None:
        with self._lock:
            self._pred(source=bgr, bboxes=[list(map(float, box))], obj_ids=[obj_id], update_memory=True)
            if obj_id not in self.ids:
                self.ids.append(obj_id)

    def track(self, bgr: np.ndarray) -> dict[int, tuple[np.ndarray, float]]:
        if not self.ids:
            return {}
        t0 = time.perf_counter()
        h, w = bgr.shape[:2]
        with self._lock:
            res = self._pred(source=bgr)
        r = res[0]
        out: dict[int, tuple[np.ndarray, float]] = {}
        if r.masks is not None:
            data = r.masks.data.float().cpu().numpy()
            cls = r.boxes.cls.cpu().numpy().astype(int) if r.boxes is not None else np.arange(len(data))
            conf = r.boxes.conf.cpu().numpy() if r.boxes is not None else np.ones(len(data))
            for m, c, s in zip(data, cls, conf):
                if m.shape != (h, w):
                    m = cv2.resize(m, (w, h))
                out[int(c)] = (m.astype(np.float32), float(s))
        self.last_latency_ms = (time.perf_counter() - t0) * 1000
        return out


def default_sam_model() -> str:
    if settings.sam_model:
        return settings.sam_model
    if DEVICE.device == "cuda":
        return "sam2.1_b.pt"
    return "mobile_sam.pt"


def create_segmenter() -> Segmenter:
    choice = settings.segmenter
    if choice == "grabcut":
        return GrabCutSegmenter()
    model = default_sam_model()
    if choice == "sam2" and not model.startswith("sam2"):
        model = "sam2.1_t.pt" if DEVICE.device != "cuda" else "sam2.1_b.pt"
    elif choice == "mobile_sam":
        model = "mobile_sam.pt"
    try:
        seg = UltralyticsSAM(model)
        log.info("segmenter: %s on %s", model, DEVICE.device)
        return seg
    except Exception as e:  # pragma: no cover - depends on environment
        log.warning("SAM unavailable (%s); falling back to GrabCut", e)
        return GrabCutSegmenter()
