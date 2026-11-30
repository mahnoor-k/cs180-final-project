"""Smoke + numerical tests (< 1 min). Run: python tests/test_smoke.py  (or pytest tests/)

Checks crop geometry (square, aspect-preserving, box centred), descriptor normalisation and invariances,
exact top-k retrieval, diagnostics, and (if the weights and a London image are present) the RetinaFace port.
"""

import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import numpy as np
from PIL import Image, ImageDraw

from src import features as FT
from src.data import box_in_crop, crop_face
from src.retrieval import cosine_topk, hubness, jaccard


def rect_image(W=400, H=300, box=(150, 100, 80, 40)):
    im = Image.new("RGB", (W, H), (255, 255, 255))
    x, y, w, h = box
    ImageDraw.Draw(im).rectangle([x, y, x + w - 1, y + h - 1], fill=(0, 0, 0))
    return im


def test_crops():
    box = (150, 100, 80, 40)
    im = rect_image(box=box)
    c = crop_face(im, box, "ctx", 1.2)
    assert c.size == (96, 96), c.size
    a = np.asarray(c.convert("L")) < 128
    ys, xs = np.where(a)
    w, h = np.ptp(xs) + 1, np.ptp(ys) + 1
    assert abs(w / h - 2.0) < 0.06, (w, h)                       # aspect ratio preserved (no stretching)
    assert abs((xs.min() + xs.max()) / 2 - 47.5) <= 1 and abs((ys.min() + ys.max()) / 2 - 47.5) <= 1  # centred
    bx = box_in_crop(box, im.size, "ctx", 1.2)
    assert np.allclose(bx, [8 / 96, 28 / 96, 80 / 96, 40 / 96], atol=1e-6), bx
    lb = np.asarray(crop_face(im, box, "letterbox", 1.2))
    assert (lb[:5] == 128).all() and (lb[-5:] == 128).all()      # grey bands above/below a wide box
    full = crop_face(im, None, "full")
    assert full.size == (400, 400)
    edge = crop_face(im, (0, 0, 50, 50), "ctx", 1.2)             # box at the image corner -> grey fill outside
    assert np.asarray(edge)[0, 0].tolist() == [128, 128, 128]


def test_descriptors():
    rng = np.random.default_rng(0)
    imgs = [Image.fromarray(rng.integers(0, 255, (96, 96, 3), dtype=np.uint8)) for _ in range(3)]
    for f in [lambda x: FT.pixels(x, 32), FT.hog, FT.edge_pyramid, FT.gabor]:
        X = f(imgs)
        assert np.allclose(np.linalg.norm(X, axis=1), 1, atol=1e-5)
    # pixels = normalised cross-correlation: invariant to affine intensity changes
    g = np.asarray(imgs[0].convert("L"), dtype=np.float32)
    im2 = Image.fromarray(np.clip(0.5 * g + 60, 0, 255).astype(np.uint8)).convert("RGB")
    X = FT.pixels([imgs[0], im2], 32)
    assert float(X[0] @ X[1]) > 0.999
    # edge orientation: vertical stripes -> horizontal gradients -> orientation bin 0 dominates
    yy, xx = np.mgrid[0:128, 0:128]
    stripes = Image.fromarray((127 + 120 * np.sin(2 * np.pi * xx / 16)).astype(np.uint8)).convert("RGB")
    h = FT.edge_pyramid([stripes], levels=(1,))[0]
    assert h.argmax() in (0, 7), h
    # per-cell normalisation: every cell has equal norm
    cells = rng.normal(size=(2, 16, 5)) * rng.uniform(0.1, 10, size=(2, 16, 1))
    Z = FT.cellnorm(cells).reshape(2, 16, 5)
    assert np.allclose(np.linalg.norm(Z, axis=2), 0.25, atol=1e-6)


def test_retrieval():
    rng = np.random.default_rng(1)
    G = FT.l2n(rng.normal(size=(200, 16)))
    Q = FT.l2n(rng.normal(size=(7, 16)))
    idx, s = cosine_topk(Q, G, 5)
    ref = np.argsort(-(Q @ G.T), 1)[:, :5]
    assert (idx == ref).all() and np.all(np.diff(s, axis=1) <= 0)
    assert np.allclose(1 - s, ((Q[:, None] - G[idx]) ** 2).sum(-1) / 2, atol=1e-6)  # cosine <-> L2 for unit vectors
    assert jaccard([1, 2, 3], [3, 4]) == 0.25
    assert hubness([[1, 2], [2, 3]]) == {"unique": 3, "total": 4, "max_count": 2, "frac_unique": 0.75}


def test_retinaface():
    from src.retinaface import detect, load_retinaface, priors
    from src.utils import DATA_DIR, SHARED_CACHE
    assert priors(640, 640).shape[0] == 2 * (80 * 80 + 40 * 40 + 20 * 20)
    w = SHARED_CACHE / "torch" / "retinaface" / "mobilenet0.25_Final.pth"
    img = DATA_DIR / "london" / "neutral_front" / "neutral_front" / "001_03.jpg"
    if not (w.exists() and img.exists()):
        print("  (RetinaFace image test skipped: weights or London image missing)")
        return
    m = load_retinaface("mobilenet", "cpu", w.parent)
    d = detect(m, Image.open(img).convert("RGB"))
    assert len(d) == 1 and d[0]["score"] > 0.99
    (lx, ly), (rx, ry) = d[0]["landmarks5"][:2]
    # London template points 0/1 (manually placed pupils): (565, 632), (778, 624)
    assert abs(lx - 565) < 20 and abs(ly - 632) < 20 and abs(rx - 778) < 20 and abs(ry - 624) < 20, d[0]["landmarks5"]


if __name__ == "__main__":
    t0 = time.time()
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print(f"{name} OK")
    print(f"all tests passed in {time.time() - t0:.1f}s")
