"""Tests for the demo sprint code: geometry descriptor, masked distance, engine, human landmarks, server API.
Run: python tests/test_demo.py   (~15 s; image-based tests are skipped if data/weights are missing)
"""
import io
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import numpy as np

from src import geometry as GEO

FACE = {"le": [30, 40], "re": [70, 40], "ml": [35, 80], "mr": [65, 80], "mu": [50, 82], "md": [50, 90],
        "eye_open": 0.3, "face_box": [10, 10, 80, 100]}


def transform(p, s=2.0, theta=0.3, t=(5, -7)):
    R = np.array([[np.cos(theta), -np.sin(theta)], [np.sin(theta), np.cos(theta)]])
    out = dict(p)
    for k in ["le", "re", "ml", "mr", "mu", "md"]:
        out[k] = (s * R @ np.array(p[k], float) + t).tolist()
    return out


def test_geometry_invariance_and_signs():
    f = GEO.features(FACE)
    g = GEO.features({**transform(FACE), "face_box": FACE["face_box"]})
    for k in ["mouth_width", "mouth_open", "curvature", "eye_mouth", "mouth_offset", "mouth_tilt"]:
        assert abs(f[k] - g[k]) < 1e-9, (k, f[k], g[k])                     # similarity-invariant
    assert abs(f["mouth_width"] - 30 / 40) < 1e-9 and abs(f["eye_mouth"] - 46 / 40) < 1e-9
    assert f["curvature"] > 0                                                  # corners above the mouth centre
    frown = GEO.features({**FACE, "mu": [50, 74], "md": [50, 76]})
    assert frown["curvature"] < 0
    closed = GEO.features({**FACE, "mu": None, "md": None, "mc": [50, 86]})
    assert np.isnan(closed["mouth_open"]) and abs(closed["curvature"] - f["curvature"]) < 1e-9
    assert all(np.isnan(v) for v in GEO.features({"le": None}).values())


def test_distance_masking_and_coverage():
    q = np.array([0.0, 1.0, np.nan, 0, 0, 0, 0, 0, 0])
    G = np.array([[0.0, 1.0, 5.0, 0, 0, 0, 0, 0, 0],          # identical where q is defined -> 0
                  [1.0, np.nan, np.nan, np.nan, np.nan, np.nan, np.nan, np.nan, np.nan]])  # 1 of 8 features
    d = GEO.distances(q, G, "uniform", min_coverage=0.6)
    assert d[0] == 0 and np.isinf(d[1])
    stats = {"mean": [1.0] * 9, "std": [2.0] * 9}
    Z = GEO.describe(np.ones((1, 9)) * 3, "standardized", stats, stats)
    assert np.allclose(Z, 2 / np.sqrt(4 + 0.25))


def test_engine():
    from src.engine import Engine
    e = Engine()
    assert len(e) > 50
    f = GEO.features(FACE)
    r = e.rank(f, method="standardized", weights="mouth", k=5)
    assert len(r) == 5 and len({x["file"] for x in r}) == 5
    assert all(np.isfinite(x["resemblance_dist"]) for x in r)
    r2 = e.rank(f, method="standardized", weights="mouth", k=5, amuse_weight=10)
    top_pool = {x["file"] for x in e.rank(f, method="standardized", weights="mouth", k=25)}
    assert {x["file"] for x in r2} <= top_pool                                 # amusement only reranks the pool


def test_human_landmarks_and_api():
    from PIL import Image
    from src.utils import DATA_DIR
    p = DATA_DIR / "london" / "neutral_front" / "neutral_front" / "001_03.jpg"
    if not p.exists():
        print("  (skipped: London image missing)")
        return
    from src.human_landmarks import HumanLandmarker
    pts = HumanLandmarker()(Image.open(p).convert("RGB"))
    # London template points 0/1 (manually placed pupils): (565, 632), (778, 624)
    assert abs(pts["le"][0] - 565) < 20 and abs(pts["re"][0] - 778) < 20 and abs(pts["le"][1] - 632) < 20
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app"))
    import server
    c = server.app.test_client()
    r = c.post("/api/match", data={"photo": (open(p, "rb"), "a.jpg")}, content_type="multipart/form-data").get_json()
    assert r["ok"] and len(r["matches"]) == 5 and "le" in r["face"]
    blank = io.BytesIO()
    Image.new("RGB", (300, 300), (200, 200, 200)).save(blank, "JPEG")
    blank.seek(0)
    r = c.post("/api/match", data={"photo": (blank, "b.jpg")}, content_type="multipart/form-data").get_json()
    assert r["ok"] is False and "No face" in r["message"]
    assert c.get("/annotate").status_code == 200 and c.get("/").status_code == 200
    cfg = c.get("/api/config").get_json()
    assert set(cfg) == {"clip", "examples", "gallery_size"} and cfg["gallery_size"] == len(server.engine())
    if not cfg["clip"]:  # graceful failure without the Phase 1 feature cache
        r = c.post("/api/match?method=clip_dc", data={"photo": (open(p, "rb"), "a.jpg")},
                   content_type="multipart/form-data").get_json()
        assert r["ok"] is False and "feature cache" in r["message"]


if __name__ == "__main__":
    t0 = time.time()
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print(f"{name} OK")
    print(f"all demo tests passed in {time.time() - t0:.1f}s")
