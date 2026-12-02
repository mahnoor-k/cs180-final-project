"""Object proposals for natural-language selection.

* Closed-vocabulary instance segmentation (YOLO-seg, COCO classes: banana, apple, cup, laptop, bottle, ...).
* Open-vocabulary instance segmentation (YOLOE text prompts, default ``yoloe-26s-seg.pt``) for any other name
  ("headphones", "water bottle with a red cap"). YOLO-World checkpoints also work (boxes only).

Names are matched through a synonym table ("mug" -> "cup", "phone" -> "cell phone").
"""

from __future__ import annotations

import logging
import re
import threading
import time
from dataclasses import dataclass

import cv2
import numpy as np

from ..config import settings
from ..devices import DEVICE

log = logging.getLogger("reality.detector")

SYNONYMS: dict[str, str] = {
    "mug": "cup", "coffee mug": "cup", "coffee cup": "cup", "tea cup": "cup",
    "phone": "cell phone", "smartphone": "cell phone", "iphone": "cell phone", "mobile": "cell phone",
    "computer": "laptop", "macbook": "laptop", "notebook": "laptop",
    "monitor": "tv", "screen": "tv", "television": "tv", "display": "tv",
    "water bottle": "bottle", "can": "bottle", "soda": "bottle",
    "plant": "potted plant", "flower": "potted plant", "flowers": "vase",
    "teddy": "teddy bear", "stuffed animal": "teddy bear", "toy": "teddy bear",
    "remote control": "remote", "controller": "remote",
    "me": "person", "myself": "person", "man": "person", "woman": "person", "face": "person",
    "orange": "orange", "oranges": "orange", "apples": "apple", "bananas": "banana",
    "headphones": "headphones", "pen": "pen", "pencil": "pen", "book": "book", "books": "book",
    "keyboard": "keyboard", "mouse": "mouse", "scissors": "scissors", "bowl": "bowl", "plate": "bowl",
    "spoon": "spoon", "fork": "fork", "knife": "knife", "chair": "chair", "clock": "clock",
}


def clean_phrase(name: str) -> str:
    """User phrase without articles/possessives, for open-vocabulary prompts ("my headphones" -> "headphones")."""
    n = re.sub(r"[^a-z0-9 \-]", "", name.lower()).strip()
    return re.sub(r"^((the|a|an|my|your|this|that|those|these|all|of) )+", "", n).strip()


def normalize_name(name: str) -> str:
    n = re.sub(r"[^a-z ]", "", name.lower()).strip()
    n = re.sub(r"^(the|a|an|my|this|that|those|these|all) ", "", n)
    if n in SYNONYMS:
        return SYNONYMS[n]
    if n.endswith("es") and n[:-2] in SYNONYMS.values():
        return n[:-2]
    if n.endswith("s") and n[:-1] in SYNONYMS.values():
        return n[:-1]
    for k, v in SYNONYMS.items():
        if n.endswith(" " + k):
            return v
    for suf in ("sses", "ches", "shes", "xes"):
        if n.endswith(suf):
            return n[:-2]
    return n[:-1] if n.endswith("s") and len(n) > 3 and not n.endswith("ss") else n


@dataclass
class Detection:
    id: int
    label: str
    score: float
    box: tuple[float, float, float, float]  # pixels
    mask: np.ndarray | None  # float32 at frame resolution

    def as_dict(self, w: int, h: int) -> dict:
        x0, y0, x1, y1 = self.box
        return {"id": f"det_{self.id}", "label": self.label, "score": round(self.score, 3),
                "bbox": [x0 / w, y0 / h, x1 / w, y1 / h]}


class Detector:
    def __init__(self) -> None:
        from ultralytics import YOLO

        self.model = YOLO(str(settings.weights_dir / settings.detector_model))
        self.names: dict[int, str] = self.model.names
        self.vocab = set(self.names.values())
        self.openvocab = None
        self._ov_lock = threading.Lock()
        if settings.openvocab_model and settings.openvocab_model.lower() != "none":
            try:
                from ultralytics import YOLOE, YOLOWorld

                cls = YOLOE if "yoloe" in settings.openvocab_model else YOLOWorld
                self.openvocab = cls(str(settings.weights_dir / settings.openvocab_model))
                # first call loads the text encoder (downloaded once into the working directory)
                self.openvocab.set_classes(["object"])
                log.info("open-vocabulary detector: %s", settings.openvocab_model)
            except Exception as e:  # pragma: no cover
                log.warning("open-vocabulary detector unavailable: %s", e)
                self.openvocab = None
        self._next = 1
        self.last_latency_ms = 0.0
        self.detect(np.zeros((360, 640, 3), np.uint8))

    @property
    def name(self) -> str:
        return settings.detector_model.replace(".pt", "") + (" + open-vocab" if self.openvocab else "")

    def detect(self, bgr: np.ndarray, conf: float = 0.3) -> list[Detection]:
        t0 = time.perf_counter()
        h, w = bgr.shape[:2]
        res = self.model(bgr, conf=conf, device=DEVICE.device, verbose=False, imgsz=640, retina_masks=True)[0]
        out: list[Detection] = []
        if res.boxes is not None:
            masks = res.masks.data.float().cpu().numpy() if res.masks is not None else None
            for i, (b, c, s) in enumerate(zip(res.boxes.xyxy.cpu().numpy(), res.boxes.cls.cpu().numpy(),
                                              res.boxes.conf.cpu().numpy())):
                m = None
                if masks is not None:
                    m = masks[i]
                    if m.shape != (h, w):
                        m = cv2.resize(m, (w, h), interpolation=cv2.INTER_LINEAR)
                out.append(Detection(self._next, self.names[int(c)], float(s), tuple(map(float, b)), m))
                self._next += 1
        self.last_latency_ms = (time.perf_counter() - t0) * 1000
        return out

    def find(self, bgr: np.ndarray, query: str) -> list[Detection]:
        """Detections matching a free-form name: COCO classes first, then the open-vocabulary model."""
        label = normalize_name(query)
        if label in self.vocab:
            found = [d for d in self.detect(bgr, conf=0.2) if d.label == label]
            if found or self.openvocab is None:
                return found
        elif self.openvocab is None:
            return [d for d in self.detect(bgr, conf=0.2) if label and (label in d.label or d.label in label)]
        phrase = label if label in self.vocab else clean_phrase(query)
        return self.find_open(bgr, phrase) if phrase else []

    def find_open(self, bgr: np.ndarray, phrase: str, conf: float = 0.08) -> list[Detection]:
        h, w = bgr.shape[:2]
        with self._ov_lock:
            self.openvocab.set_classes([phrase])
            res = self.openvocab(bgr, conf=conf, device=DEVICE.device, verbose=False, retina_masks=True)[0]
        out = []
        if res.boxes is not None:
            masks = res.masks.data.float().cpu().numpy() if getattr(res, "masks", None) is not None else None
            for i, (b, s) in enumerate(zip(res.boxes.xyxy.cpu().numpy(), res.boxes.conf.cpu().numpy())):
                m = None
                if masks is not None:
                    m = masks[i]
                    if m.shape != (h, w):
                        m = cv2.resize(m, (w, h), interpolation=cv2.INTER_LINEAR)
                out.append(Detection(self._next, phrase, float(s), tuple(map(float, b)), m))
                self._next += 1
        return out


def create_detector() -> Detector | None:
    try:
        d = Detector()
        log.info("detector: %s", d.name)
        return d
    except Exception as e:  # pragma: no cover
        log.warning("detector unavailable: %s", e)
        return None
