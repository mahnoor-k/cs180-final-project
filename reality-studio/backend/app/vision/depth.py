"""Monocular depth (Depth Anything V2 via Hugging Face transformers), run asynchronously at a few Hz.

Output is *relative inverse depth* (larger = nearer), normalised to uint8 with temporally smoothed
percentile ranges so that the material shaders see stable normals instead of per-frame rescaling flicker.
"""

from __future__ import annotations

import logging
import time

import cv2
import numpy as np

from ..config import settings
from ..devices import DEVICE

log = logging.getLogger("reality.depth")


class DepthEstimator:
    def __init__(self, model_id: str | None = None, input_size: int = 392) -> None:
        import torch
        from transformers import AutoImageProcessor, AutoModelForDepthEstimation

        self.torch = torch
        self.model_id = model_id or settings.depth_model
        self.processor = AutoImageProcessor.from_pretrained(self.model_id)
        dtype = torch.float16 if DEVICE.device == "cuda" else torch.float32
        self.model = AutoModelForDepthEstimation.from_pretrained(self.model_id, dtype=dtype).to(DEVICE.device).eval()
        self.dtype = dtype
        self.input_size = input_size  # multiple of 14 (ViT patch size)
        self._lo: float | None = None
        self._hi: float | None = None
        self.last_latency_ms = 0.0
        self.infer(np.zeros((360, 640, 3), np.uint8))  # warm-up

    def infer(self, bgr: np.ndarray, out_size: tuple[int, int] | None = None) -> np.ndarray:
        t0 = time.perf_counter()
        torch = self.torch
        h, w = bgr.shape[:2]
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        # keep aspect ratio, both sides multiples of 14
        s = self.input_size / max(h, w)
        nh, nw = max(14, int(round(h * s / 14)) * 14), max(14, int(round(w * s / 14)) * 14)
        x = cv2.resize(rgb, (nw, nh), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
        mean = np.array(self.processor.image_mean, np.float32)
        std = np.array(self.processor.image_std, np.float32)
        x = (x - mean) / std
        t = torch.from_numpy(x.transpose(2, 0, 1)[None]).to(DEVICE.device, self.dtype)
        with torch.inference_mode():
            pred = self.model(pixel_values=t).predicted_depth
        d = pred[0].float().cpu().numpy()
        lo, hi = np.percentile(d, 2), np.percentile(d, 98)
        if self._lo is None:
            self._lo, self._hi = lo, hi
        else:
            self._lo = 0.8 * self._lo + 0.2 * lo
            self._hi = 0.8 * self._hi + 0.2 * hi
        d = np.clip((d - self._lo) / max(self._hi - self._lo, 1e-6), 0, 1)
        ow, oh = out_size or (w // 2, h // 2)
        d = cv2.resize(d, (ow, oh), interpolation=cv2.INTER_LINEAR)
        d = cv2.bilateralFilter(d.astype(np.float32), 5, 0.1, 5)
        self.last_latency_ms = (time.perf_counter() - t0) * 1000
        return (d * 255).astype(np.uint8)


def create_depth() -> DepthEstimator | None:
    if not settings.depth_enabled:
        return None
    try:
        de = DepthEstimator(input_size=518 if DEVICE.device == "cuda" else 308)
        log.info("depth: %s on %s", de.model_id, DEVICE.device)
        return de
    except Exception as e:  # pragma: no cover
        log.warning("depth estimation unavailable: %s", e)
        return None
