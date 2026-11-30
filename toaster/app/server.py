"""You Look Like a Toaster — local demo server.

    python app/server.py            (from toaster/; then open http://127.0.0.1:7860)

Uploaded / webcam photos are processed in memory and never written to disk.
Routes:
  /                 demo page            /annotate          object landmark annotation tool
  POST /api/match   photo -> human landmarks -> geometry descriptor -> top-5 objects
  /img/<file>       full gallery photo   /api/annot/*       annotation tool backend
"""

import io
import json
import sys
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import numpy as np
import pandas as pd
from flask import Flask, abort, jsonify, request, send_file, send_from_directory
from PIL import Image, ImageOps

from src import geometry as GEO
from src.data import crop_face
from src.engine import COLS, LANDMARKS, Engine
from src.human_landmarks import HumanLandmarker
from src.utils import FIT_DIR

STATIC = Path(__file__).resolve().parent / "static"
app = Flask(__name__, static_folder=str(STATIC))
LOCK = threading.Lock()
STATE = {}
MAX_SIDE = 1280


def engine():
    if "engine" not in STATE or STATE.get("engine_mtime") != LANDMARKS.stat().st_mtime:
        STATE["engine"] = Engine()
        STATE["engine_mtime"] = LANDMARKS.stat().st_mtime
    return STATE["engine"]


def landmarker():
    if "lm" not in STATE:
        STATE["lm"] = HumanLandmarker()
    return STATE["lm"]


def read_image():
    data = request.files["photo"].read() if "photo" in request.files else b""
    if not data:
        return None
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
    r = MAX_SIDE / max(img.size)
    return img.resize((round(img.size[0] * r), round(img.size[1] * r))) if r < 1 else img


def object_overlay(e, i):
    """Object landmarks and face box in full-image pixel coordinates (512 x 512 gallery images)."""
    box = e.meta.box[i]
    x, y, w, h = box
    s = 1.2 * max(w, h)
    x0, y0 = x + w / 2 - s / 2, y + h / 2 - s / 2
    pts = {k: [x0 + v[0] * s, y0 + v[1] * s] for k, v in e.points[i].items() if k in COLS and v is not None}
    return {"box": box, "points": pts}


def clip_available():
    from src.utils import CACHE_DIR
    f = CACHE_DIR / "features"
    return all((f / x).exists() for x in ["gallery/ids.txt", "gallery/ctx_rgb/clip.npy", "humanref/ctx_rgb/clip.npy"])


def example_ids():
    from src.data import load_queries
    from src.utils import DATA_DIR
    Q = load_queries()
    Q = Q[(Q.view == "front") & Q.path.map(lambda p: (DATA_DIR / p).exists())]
    return sorted(Q.query_id)


def deep_rank(img, p, k):
    """Comparison mode: CLIP ViT-L/14 + domain centring (Phase 1), restricted to the same gallery."""
    if "clip" not in STATE:
        from src.features import Deep
        from src.utils import CACHE_DIR, get_device
        dev = get_device()
        STATE["deep"] = Deep(dev)
        feat = CACHE_DIR / "features"
        ids = (feat / "gallery" / "ids.txt").read_text().split("\n")
        G = np.load(feat / "gallery" / "ctx_rgb" / "clip.npy")
        STATE["clip"] = {"ids": {f: j for j, f in enumerate(ids)}, "G": G, "mu_g": G.mean(0),
                         "mu_h": np.load(feat / "humanref" / "ctx_rgb" / "clip.npy").mean(0)}
    from src.features import clip_embed, l2n
    c = STATE["clip"]
    e = engine()
    x0, y0, w, h = p["face_box"]
    q = clip_embed(STATE["deep"], [crop_face(img, [x0, y0, w, h], "ctx")])[0]
    q = l2n(q - c["mu_h"])
    rows = [c["ids"][f] for f in e.meta.file]
    Gs = l2n(c["G"][rows] - c["mu_g"])
    s = Gs @ q
    order = np.argsort(-s)[:k]
    return [{"index": int(i), "file": e.meta.file[i], "resemblance_dist": float(1 - s[i]), "amusement": float(e.amuse[i]),
             "score": float(1 - s[i]), "category": e.meta.clip_category[i], "status": e.L.status[i]} for i in order]


@app.route("/")
def index():
    return send_from_directory(STATIC, "index.html")


@app.route("/annotate")
def annotate_page():
    return send_from_directory(STATIC, "annotate.html")


@app.get("/api/config")
def config():
    """Which optional features are available on this machine (the page hides the rest)."""
    return jsonify(clip=clip_available(), examples=len(example_ids()) > 0, gallery_size=len(engine()))


@app.route("/example/<qid>")
def example(qid):
    """Development query photos (London Set, CC BY 4.0, consented) for the 'Try an example' button."""
    from src.data import load_queries
    from src.utils import DATA_DIR
    if qid == "list":
        return jsonify(example_ids())
    Q = load_queries().set_index("query_id")
    if qid not in Q.index or not (DATA_DIR / Q.loc[qid].path).exists():
        abort(404)
    return send_file(DATA_DIR / Q.loc[qid].path, mimetype="image/jpeg")


@app.route("/img/<name>")
def gallery_img(name):
    p = FIT_DIR / "images" / Path(name).name
    if not p.exists():
        abort(404)
    return send_file(p, mimetype="image/jpeg", max_age=3600)


@app.route("/crop/<name>")
def gallery_crop(name):
    """Standard face crop of a gallery image (for the annotation tool)."""
    G = STATE.setdefault("gal", None)
    if G is None:
        from src.data import load_gallery
        G = STATE["gal"] = load_gallery(only_in_gallery=False).set_index("file")
    name = Path(name).name
    if name not in G.index:
        abort(404)
    img = Image.open(FIT_DIR / "images" / name).convert("RGB")
    buf = io.BytesIO()
    crop_face(img, G.loc[name].box, "ctx").resize((640, 640), Image.LANCZOS).save(buf, "JPEG", quality=92)
    buf.seek(0)
    return send_file(buf, mimetype="image/jpeg")


@app.post("/api/match")
def match():
    t0 = time.time()
    img = read_image()
    if img is None:
        return jsonify(ok=False, message="No photo received."), 400
    opts = request.args
    method = opts.get("method", "standardized")
    weights = opts.get("weights", "mouth")
    amuse = float(opts.get("amuse", 0.0))
    diversity = float(opts.get("diversity", 0.0))
    hub = float(opts.get("hub", 0.5))
    with LOCK:
        p = landmarker()(img)
        if p is None:
            return jsonify(ok=False, message="No face found. Try a well-lit, roughly frontal photo with the whole face visible.")
        e = engine()
        feats = GEO.features(p)
        if method == "clip_dc":
            if not clip_available():
                return jsonify(ok=False, message="CLIP comparison mode needs the Phase 1 feature cache "
                                                 "(python scripts/extract_features.py). Use a geometry method instead.")
            res = deep_rank(img, p, 5)
        else:
            res = e.rank(feats, method=method, weights=weights, k=5, amuse_weight=amuse, diversity=diversity, hub=hub)
        out = []
        for r in res:
            m = e.meta.iloc[r["index"]]
            out.append({**r, **object_overlay(e, r["index"]), "url": f"/img/{r['file']}",
                        "source_url": m.url, "emotion": m["Emotion?"], "amusing": m["Amusing?"]})
    face = {k: p[k] for k in ["le", "re", "ml", "mr", "mu", "md", "face_box"]}
    return jsonify(ok=True, matches=out, face=face, width=img.size[0], height=img.size[1], n_faces=p["n_faces"],
                   features={k: (None if np.isnan(v) else round(float(v), 3)) for k, v in feats.items()},
                   gallery_size=len(e), ms=round(1000 * (time.time() - t0)))


# ----------------------------------------------------------------- annotation tool backend
ANNOT_QUEUE = Path(__file__).resolve().parents[1] / "data_manifest" / "annotation_queue.csv"


def annot_table():
    L = pd.read_csv(LANDMARKS)
    if ANNOT_QUEUE.exists():
        q = pd.read_csv(ANNOT_QUEUE)
        new = q[~q.file.isin(L.file)]
        if len(new):
            L = pd.concat([L, pd.DataFrame({"file": new.file, "status": "todo"})], ignore_index=True)
    return L


@app.get("/api/annot/list")
def annot_list():
    L = annot_table()
    q = pd.read_csv(ANNOT_QUEUE) if ANNOT_QUEUE.exists() else pd.DataFrame({"file": L.file})
    order = {f: i for i, f in enumerate(q.file)}
    L["order"] = L.file.map(order).fillna(len(order) + L.index.to_series())
    L = L.sort_values("order")
    items = []
    for _, r in L.iterrows():
        pts = {k: [r[f"{k}_x"], r[f"{k}_y"]] for k in COLS if f"{k}_x" in r and pd.notna(r.get(f"{k}_x"))}
        items.append({"file": r.file, "status": r.status, "points": pts,
                      "notes": r.notes if isinstance(r.get("notes"), str) else ""})
    counts = L.status.value_counts().to_dict()
    return jsonify(items=items, counts=counts)


@app.post("/api/annot/save")
def annot_save():
    d = request.get_json()
    with LOCK:
        L = annot_table()
        i = L.index[L.file == d["file"]]
        i = i[0] if len(i) else len(L)
        for k in COLS:
            v = d.get("points", {}).get(k)
            L.loc[i, f"{k}_x"] = None if v is None else round(float(v[0]), 4)
            L.loc[i, f"{k}_y"] = None if v is None else round(float(v[1]), 4)
        L.loc[i, "file"] = d["file"]
        L.loc[i, "status"] = d["status"]
        L.loc[i, "notes"] = d.get("notes", "")
        if d["status"] in ("verified", "rejected"):
            L.loc[i, "annotator"] = "human (annotation tool)"
        L.loc[i, "source"] = "annotation_tool"
        L.to_csv(LANDMARKS, index=False)
    return jsonify(ok=True)


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=7860)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--no-browser", action="store_true")
    a = ap.parse_args()
    missing = [f for f in engine().meta.file[:20] if not (FIT_DIR / "images" / f).exists()]
    if missing:
        sys.exit("Gallery images not found. Run first:  python scripts/setup_data.py")
    landmarker()  # warm up (downloads the MediaPipe model on first use)
    url = f"http://{a.host}:{a.port}"
    print(f"You Look Like a Toaster -> {url}   (annotation tool: {url}/annotate)")
    if not a.no_browser:
        import webbrowser
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    app.run(host=a.host, port=a.port, threaded=True)
