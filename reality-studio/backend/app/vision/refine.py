"""Mask utilities: edge-aware refinement, morphology, connected components, prompts, metrics."""

from __future__ import annotations

import cv2
import numpy as np


def box_filter(x: np.ndarray, r: int) -> np.ndarray:
    return cv2.boxFilter(x, -1, (2 * r + 1, 2 * r + 1), normalize=True, borderType=cv2.BORDER_REFLECT)


def guided_filter(guide: np.ndarray, src: np.ndarray, r: int = 4, eps: float = 1e-3) -> np.ndarray:
    """Gray-guide guided filter (He et al. 2010). ``guide`` and ``src`` are float32 in [0, 1].

    Used to snap a propagated (slightly misaligned, blurry) mask to the image edges of the current frame.
    """
    mean_i = box_filter(guide, r)
    mean_p = box_filter(src, r)
    corr_ip = box_filter(guide * src, r)
    corr_ii = box_filter(guide * guide, r)
    var_i = corr_ii - mean_i * mean_i
    cov_ip = corr_ip - mean_i * mean_p
    a = cov_ip / (var_i + eps)
    b = mean_p - a * mean_i
    return box_filter(a, r) * guide + box_filter(b, r)


_K3 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
_K5 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))


def morph_clean(hard: np.ndarray) -> np.ndarray:
    """Open then close a uint8 {0,1} mask to remove speckles and fill pinholes."""
    m = cv2.morphologyEx(hard, cv2.MORPH_OPEN, _K3)
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, _K5)
    return m


def keep_main_components(hard: np.ndarray, prior: np.ndarray | None = None, min_frac: float = 0.15) -> np.ndarray:
    """Keep the connected component(s) that best overlap ``prior`` (or the largest), dropping small islands."""
    n, labels, stats, _ = cv2.connectedComponentsWithStats(hard.astype(np.uint8), connectivity=8)
    if n <= 2:
        return hard
    areas = stats[1:, cv2.CC_STAT_AREA].astype(np.float64)
    if prior is not None:
        overlap = np.bincount(labels.ravel(), weights=(prior > 0.5).ravel().astype(np.float64), minlength=n)[1:]
        score = overlap + 0.05 * areas
    else:
        score = areas
    best = int(np.argmax(score))
    keep = np.zeros(n, dtype=bool)
    keep[best + 1] = True
    keep[1:] |= areas >= min_frac * areas[best]
    return keep[labels].astype(np.uint8)


def mask_bbox(hard: np.ndarray) -> tuple[int, int, int, int] | None:
    ys, xs = np.nonzero(hard)
    if len(xs) == 0:
        return None
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


def interior_point(hard: np.ndarray) -> tuple[int, int] | None:
    """The point deepest inside the mask (max of the distance transform) - a robust positive SAM prompt."""
    if hard.sum() == 0:
        return None
    dt = cv2.distanceTransform(hard.astype(np.uint8), cv2.DIST_L2, 3)
    y, x = np.unravel_index(int(np.argmax(dt)), dt.shape)
    return int(x), int(y)


def iou(a: np.ndarray, b: np.ndarray) -> float:
    a = a > 0.5
    b = b > 0.5
    inter = np.logical_and(a, b).sum()
    union = np.logical_or(a, b).sum()
    return float(inter) / float(union) if union else 0.0


def boundary_f(a: np.ndarray, b: np.ndarray, tol: int = 2) -> float:
    """Boundary F-measure (DAVIS-style) with a pixel tolerance."""
    def edges(m: np.ndarray) -> np.ndarray:
        m = (m > 0.5).astype(np.uint8)
        return cv2.morphologyEx(m, cv2.MORPH_GRADIENT, _K3) > 0

    ea, eb = edges(a), edges(b)
    if ea.sum() == 0 and eb.sum() == 0:
        return 1.0
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * tol + 1, 2 * tol + 1))
    da = cv2.dilate(ea.astype(np.uint8), k) > 0
    db = cv2.dilate(eb.astype(np.uint8), k) > 0
    prec = (ea & db).sum() / max(ea.sum(), 1)
    rec = (eb & da).sum() / max(eb.sum(), 1)
    return float(2 * prec * rec / (prec + rec)) if prec + rec > 0 else 0.0


def color_hist(bgr: np.ndarray, hard: np.ndarray) -> np.ndarray | None:
    if hard.sum() < 20:
        return None
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    h = cv2.calcHist([hsv], [0, 1], hard.astype(np.uint8), [18, 8], [0, 180, 0, 256])
    cv2.normalize(h, h, 1.0, 0.0, cv2.NORM_L1)
    return h


def hist_similarity(a: np.ndarray | None, b: np.ndarray | None) -> float:
    if a is None or b is None:
        return 0.0
    return float(cv2.compareHist(a, b, cv2.HISTCMP_INTERSECT))


def refine_mask(gray01: np.ndarray, soft: np.ndarray, prior: np.ndarray | None = None) -> tuple[np.ndarray, np.ndarray]:
    """Edge-aware refinement of a propagated soft mask.

    Returns (refined_soft, hard). The guided filter pulls mask boundaries onto image edges; morphology and
    component filtering then remove noise. The soft output keeps anti-aliased edges for rendering.
    """
    g = guided_filter(gray01, soft.astype(np.float32), r=4, eps=2e-3)
    g = np.clip(g, 0.0, 1.0)
    hard = (g > 0.5).astype(np.uint8)
    hard = morph_clean(hard)
    hard = keep_main_components(hard, prior)
    # soft mask = guided output restricted to a band around the cleaned hard mask
    band = cv2.dilate(hard, _K5)
    soft_out = np.where(band > 0, g, 0.0).astype(np.float32)
    soft_out = np.maximum(soft_out, hard.astype(np.float32) * 0.999 * (cv2.erode(hard, _K3) > 0))
    return soft_out, hard


# MediaPipe hand topology (21 landmarks)
HAND_CONNECTIONS = (
    (0, 1), (1, 2), (2, 3), (3, 4), (0, 5), (5, 6), (6, 7), (7, 8), (5, 9), (9, 10), (10, 11), (11, 12),
    (9, 13), (13, 14), (14, 15), (15, 16), (13, 17), (17, 18), (18, 19), (19, 20), (0, 17),
)
PALM = (0, 1, 5, 9, 13, 17)


def hand_mask_from_landmarks(hands_px: list[np.ndarray], shape: tuple[int, int], grow: float = 1.0) -> np.ndarray | None:
    """Rasterise hands as capsules along the finger bones plus the palm polygon (uint8 {0,1}).

    The finger thickness is derived from the palm width so it scales with distance to the camera.
    The same construction runs in the browser (hands.ts) for compositing hands in front of effects.
    """
    if not hands_px:
        return None
    m = np.zeros(shape, np.uint8)
    for pts in hands_px:
        if len(pts) < 21:
            continue
        p = pts.astype(np.float32)
        palm_w = float(np.linalg.norm(p[5] - p[17])) + 1e-3
        th = max(3, int(round(0.42 * palm_w * grow)))
        cv2.fillConvexPoly(m, cv2.convexHull(p[list(PALM)].astype(np.int32)), 1)
        for a, b in HAND_CONNECTIONS:
            cv2.line(m, tuple(map(int, p[a])), tuple(map(int, p[b])), 1, th, cv2.LINE_8)
        for i in (4, 8, 12, 16, 20):
            cv2.circle(m, tuple(map(int, p[i])), th // 2 + 1, 1, -1)
    return m


def backproject(bgr_hsv: np.ndarray, hist: np.ndarray) -> np.ndarray:
    """Per-pixel object likelihood (uint8) from a normalised H-S histogram."""
    h = hist.copy()
    cv2.normalize(h, h, 0, 255, cv2.NORM_MINMAX)
    return cv2.calcBackProject([bgr_hsv], [0, 1], h, [0, 180, 0, 256], 1)


def discriminative_hist(bgr_hsv: np.ndarray, hard: np.ndarray) -> np.ndarray | None:
    """Object-vs-surroundings H-S likelihood ratio (Swain & Ballard style back-projection model).

    Colours common in the ring around the object (the desk it sits on) are suppressed, so back-projection
    highlights the object rather than everything with a similar hue.
    """
    area = float(hard.sum())
    if area < 20:
        return None
    r = int(np.clip(0.5 * np.sqrt(area), 6, 80))
    ring = cv2.dilate(hard, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))) & (1 - hard)
    ho = cv2.calcHist([bgr_hsv], [0, 1], hard.astype(np.uint8), [18, 8], [0, 180, 0, 256])
    hb = cv2.calcHist([bgr_hsv], [0, 1], ring.astype(np.uint8), [18, 8], [0, 180, 0, 256])
    ho /= max(float(ho.sum()), 1.0)
    hb /= max(float(hb.sum()), 1.0)
    ratio = ho / (ho + hb + 1e-3)
    return (ratio * (ho > 0.002)).astype(np.float32)


def relocalize(bgr_hsv: np.ndarray, dhist: np.ndarray, ref_area: float, size: tuple[float, float],
               exclude: np.ndarray | None = None,
               near: tuple[float, float] | None = None) -> tuple[tuple[int, int], tuple[float, float, float, float], float] | None:
    """Find the most object-like window in the frame from the discriminative colour model.

    Returns (peak point, search box, mean likelihood in the window) or None. Used to re-acquire an object
    after the flow tracker has drifted (e.g. latched onto static background while the object moved away).
    """
    h, w = bgr_hsv.shape[:2]
    bp = cv2.calcBackProject([bgr_hsv], [0, 1], dhist * 255.0, [0, 180, 0, 256], 1).astype(np.float32) / 255.0
    if exclude is not None:
        bp *= (1 - exclude).astype(np.float32)
    k = int(np.clip(np.sqrt(max(ref_area, 1.0)) * 0.7, 5, min(h, w) // 3)) | 1
    dens = cv2.boxFilter(bp, -1, (k, k))
    if near is not None:
        # objects move continuously: prefer candidates close to the last confident position
        sig = 1.2 * np.sqrt(max(ref_area, 1.0)) + 0.05 * np.hypot(h, w)
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        dens *= np.exp(-((xx - near[0]) ** 2 + (yy - near[1]) ** 2) / (2 * sig * sig))
    _, mx, _, loc = cv2.minMaxLoc(dens)
    if mx < 0.25:
        return None
    bw, bh = size
    x, y = loc
    box = (max(0.0, x - 0.65 * bw), max(0.0, y - 0.65 * bh), min(w - 1.0, x + 0.65 * bw), min(h - 1.0, y + 0.65 * bh))
    return (int(x), int(y)), box, float(mx)
