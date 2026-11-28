"""Explainable visual similarity between one detected face and facade images."""

from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np
from PIL import Image

WORK_SIZE = 128
WEIGHTS = {
    "color": 0.35,
    "texture": 0.35,
    "symmetry": 0.12,
    "edge density": 0.12,
    "shape": 0.06,
}


@dataclass
class Features:
    color: np.ndarray
    texture: np.ndarray
    symmetry: float
    edge_density: float
    aspect_ratio: float


def pil_to_rgb(image: Image.Image) -> np.ndarray:
    return np.asarray(image.convert("RGB"))


def face_crop(rgb: np.ndarray) -> np.ndarray:
    """Return the largest frontal face crop, or raise a useful error."""
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    cascade_path = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
    detector = cv2.CascadeClassifier(cascade_path)
    faces = detector.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=5, minSize=(48, 48))
    if len(faces) == 0:
        raise ValueError("I couldn't find a face. Try a front-facing selfie with your face clearly visible.")

    x, y, w, h = max(faces, key=lambda box: box[2] * box[3])
    margin_x, margin_y = int(w * 0.2), int(h * 0.2)
    x0, y0 = max(0, x - margin_x), max(0, y - margin_y)
    x1, y1 = min(rgb.shape[1], x + w + margin_x), min(rgb.shape[0], y + h + margin_y)
    return rgb[y0:y1, x0:x1]


def _features(rgb: np.ndarray) -> Features:
    height, width = rgb.shape[:2]
    aspect_ratio = width / max(height, 1)
    image = cv2.resize(rgb, (WORK_SIZE, WORK_SIZE), interpolation=cv2.INTER_AREA)
    hsv = cv2.cvtColor(image, cv2.COLOR_RGB2HSV)
    color = cv2.calcHist([hsv], [0, 1, 2], None, [8, 4, 4], [0, 180, 0, 256, 0, 256])
    color = cv2.normalize(color, color).flatten().astype(np.float32)

    gray = cv2.cvtColor(image, cv2.COLOR_RGB2GRAY)
    hog = cv2.HOGDescriptor(
        _winSize=(WORK_SIZE, WORK_SIZE), _blockSize=(32, 32), _blockStride=(16, 16),
        _cellSize=(16, 16), _nbins=9,
    )
    texture = hog.compute(gray).flatten().astype(np.float32)
    left, right = gray[:, : WORK_SIZE // 2], cv2.flip(gray[:, WORK_SIZE // 2 :], 1)
    symmetry = 1.0 - float(np.mean(cv2.absdiff(left, right))) / 255.0
    edges = cv2.Canny(gray, 80, 160)
    edge_density = float(np.count_nonzero(edges)) / edges.size
    return Features(color, texture, symmetry, edge_density, aspect_ratio)


def _cosine_similarity(a: np.ndarray, b: np.ndarray) -> float:
    denom = float(np.linalg.norm(a) * np.linalg.norm(b))
    return float(np.dot(a, b) / denom) if denom else 0.0


def _scalar_similarity(a: float, b: float, scale: float) -> float:
    return float(np.exp(-abs(a - b) / max(scale, 1e-6)))


def compare(face: Features, building: Features) -> dict[str, float]:
    """Return normalized component similarities and a weighted overall score."""
    parts = {
        "color": max(0.0, float(cv2.compareHist(face.color, building.color, cv2.HISTCMP_CORREL))),
        "texture": max(0.0, _cosine_similarity(face.texture, building.texture)),
        "symmetry": _scalar_similarity(face.symmetry, building.symmetry, 0.25),
        "edge density": _scalar_similarity(face.edge_density, building.edge_density, 0.12),
        "shape": _scalar_similarity(face.aspect_ratio, building.aspect_ratio, 0.7),
    }
    parts["overall"] = sum(parts[name] * weight for name, weight in WEIGHTS.items())
    return parts


def rank_buildings(face_rgb: np.ndarray, buildings: list[tuple[str, np.ndarray]]) -> list[dict]:
    face = _features(face_rgb)
    ranked = []
    for name, rgb in buildings:
        scores = compare(face, _features(rgb))
        ranked.append({"name": name, "image": rgb, "scores": scores})
    return sorted(ranked, key=lambda row: row["scores"]["overall"], reverse=True)
