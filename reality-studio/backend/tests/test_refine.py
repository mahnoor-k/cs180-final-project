import cv2
import numpy as np

from app.vision import refine as R


def _disk(h=120, w=160, c=(80, 60), r=30):
    m = np.zeros((h, w), np.uint8)
    cv2.circle(m, c, r, 1, -1)
    return m


def test_iou_basic():
    a = _disk()
    assert R.iou(a, a) == 1.0
    assert R.iou(a, np.zeros_like(a)) == 0.0
    assert 0.0 < R.iou(a, _disk(c=(90, 60))) < 1.0


def test_keep_main_components_drops_speckle():
    m = _disk()
    m[5:8, 5:8] = 1  # tiny isolated blob
    out = R.keep_main_components(m)
    assert out[6, 6] == 0
    assert out[60, 80] == 1


def test_refine_mask_snaps_to_image_edges():
    gt = _disk()
    img = np.where(gt > 0, 0.8, 0.2).astype(np.float32)
    # propagated mask that is slightly too large and noisy
    rng = np.random.default_rng(0)
    soft = cv2.GaussianBlur(_disk(r=34).astype(np.float32), (0, 0), 3)
    soft = np.clip(soft + rng.normal(0, 0.05, soft.shape).astype(np.float32), 0, 1)
    refined_soft, hard = R.refine_mask(img, soft)
    assert R.iou(hard, gt) > R.iou((soft > 0.5).astype(np.uint8), gt)
    assert refined_soft.dtype == np.float32 and refined_soft.max() <= 1.0


def test_hand_mask_from_landmarks_covers_hand():
    pts = np.array([[60 + 3 * i, 40 + 2 * i] for i in range(21)], np.float32)
    m = R.hand_mask_from_landmarks([pts], (120, 160))
    assert m is not None and m.shape == (120, 160)
    assert m[int(pts[10, 1]), int(pts[10, 0])] == 1
