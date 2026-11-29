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


def _hog_descriptor(gray: np.ndarray) -> np.ndarray:
    """Compute a compact HOG vector without depending on OpenCV's optional HOG API."""
    grad_x = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=1)
    grad_y = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=1)
    magnitude, angle = cv2.cartToPolar(grad_x, grad_y, angleInDegrees=True)
    angle %= 180.0

    cell_size, bins = 16, 9
    cells = WORK_SIZE // cell_size
    cell_histograms = np.zeros((cells, cells, bins), dtype=np.float32)
    bin_position = angle * (bins / 180.0)
    lower = np.floor(bin_position).astype(np.int32) % bins
    upper = (lower + 1) % bins
    upper_weight = bin_position - np.floor(bin_position)

    for row in range(cells):
        for col in range(cells):
            y0, y1 = row * cell_size, (row + 1) * cell_size
            x0, x1 = col * cell_size, (col + 1) * cell_size
            cell_mag = magnitude[y0:y1, x0:x1].ravel()
            cell_lower = lower[y0:y1, x0:x1].ravel()
            cell_upper = upper[y0:y1, x0:x1].ravel()
            cell_upper_weight = upper_weight[y0:y1, x0:x1].ravel()
            histogram = np.bincount(cell_lower, weights=cell_mag * (1 - cell_upper_weight), minlength=bins)
            histogram += np.bincount(cell_upper, weights=cell_mag * cell_upper_weight, minlength=bins)
            cell_histograms[row, col] = histogram

    blocks = []
    for row in range(cells - 1):
        for col in range(cells - 1):
            block = cell_histograms[row:row + 2, col:col + 2].ravel()
            block /= np.sqrt(float(np.dot(block, block)) + 1e-6)
            blocks.append(block)
    return np.concatenate(blocks).astype(np.float32)


def _features(rgb: np.ndarray) -> Features:
    height, width = rgb.shape[:2]
    aspect_ratio = width / max(height, 1)
    image = cv2.resize(rgb, (WORK_SIZE, WORK_SIZE), interpolation=cv2.INTER_AREA)
    hsv = cv2.cvtColor(image, cv2.COLOR_RGB2HSV)
    color = cv2.calcHist([hsv], [0, 1, 2], None, [8, 4, 4], [0, 180, 0, 256, 0, 256])
    color = cv2.normalize(color, color).flatten().astype(np.float32)

    gray = cv2.cvtColor(image, cv2.COLOR_RGB2GRAY)
    texture = _hog_descriptor(gray)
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


def normalized_weights(weights: dict[str, float] | None = None) -> dict[str, float]:
    selected = WEIGHTS if weights is None else {key: max(0.0, float(weights.get(key, 0.0))) for key in WEIGHTS}
    total = sum(selected.values())
    if total <= 0:
        return WEIGHTS.copy()
    return {key: value / total for key, value in selected.items()}


def compare(face: Features, building: Features, weights: dict[str, float] | None = None) -> dict[str, float]:
    """Return normalized component similarities and a weighted overall score."""
    parts = {
        "color": max(0.0, float(cv2.compareHist(face.color, building.color, cv2.HISTCMP_CORREL))),
        "texture": max(0.0, _cosine_similarity(face.texture, building.texture)),
        "symmetry": _scalar_similarity(face.symmetry, building.symmetry, 0.25),
        "edge density": _scalar_similarity(face.edge_density, building.edge_density, 0.12),
        "shape": _scalar_similarity(face.aspect_ratio, building.aspect_ratio, 0.7),
    }
    parts["overall"] = sum(parts[name] * weight for name, weight in normalized_weights(weights).items())
    return parts


def rank_buildings(
    face_rgb: np.ndarray,
    buildings: list[tuple[str, np.ndarray]],
    weights: dict[str, float] | None = None,
) -> list[dict]:
    face = _features(face_rgb)
    ranked = []
    for name, rgb in buildings:
        scores = compare(face, _features(rgb), weights)
        ranked.append({"name": name, "image": rgb, "scores": scores})
    return sorted(ranked, key=lambda row: row["scores"]["overall"], reverse=True)
