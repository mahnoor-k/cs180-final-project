"""Build the initial human query set from the Face Research Lab London Set (DeBruine & Jones 2017,
figshare 10.6084/m9.figshare.5047666, CC BY 4.0; all individuals gave signed consent for research use and
illustration). Expression labels are the set's posing condition (neutral / smiling), not inferred.
No demographic information is read or stored.

Selection (seed 0): 12 identities photographed front-on both neutral and smiling (24 images) +
3 further identities in left three-quarter view, neutral and smiling (6 images) = 30 queries.
Faces + 5 landmarks are detected with RetinaFace-ResNet50 (WIDER FACE); a verification sheet overlays them.

Outputs: data_manifest/queries.csv (ids, provenance, box, landmarks), figures/phase1/queries_landmarks.jpg
Usage: python scripts/build_queries.py
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import numpy as np
import pandas as pd
from PIL import Image, ImageDraw

from src.data import crop_face
from src.retinaface import detect, load_retinaface
from src.utils import DATA_DIR, FIGURES, MANIFEST, SHARED_CACHE, get_device, set_seed
from src.viz import tile

LONDON = DATA_DIR / "london"
SETS = {("front", "neutral"): "neutral_front", ("front", "smiling"): "smiling_front",
        ("three_quarter_left", "neutral"): "neutral_left_3quarter", ("three_quarter_left", "smiling"): "smiling_left_3quarter"}
SOURCE = "Face Research Lab London Set (DeBruine & Jones 2017), doi:10.6084/m9.figshare.5047666.v5, CC BY 4.0"


def files(folder):
    d = LONDON / folder / folder
    return {p.name.split("_")[0]: p for p in d.glob("*.jpg")}


def main():
    set_seed(0)
    dev = get_device()
    F = {k: files(v) for k, v in SETS.items()}
    ids = sorted(set.intersection(*[set(f) for f in F.values()]))
    rng = np.random.default_rng(0)
    perm = [ids[i] for i in rng.permutation(len(ids))]
    front_ids, tq_ids = perm[:12], perm[12:15]
    model = load_retinaface("resnet50", dev, SHARED_CACHE / "torch" / "retinaface")
    rows, cells = [], []
    for view, pids in [("front", front_ids), ("three_quarter_left", tq_ids)]:
        for pid in pids:
            for expr in ["neutral", "smiling"]:
                path = F[(view, expr)][pid]
                img = Image.open(path).convert("RGB")
                dets = detect(model, img)
                assert dets, path
                d = max(dets, key=lambda z: z["box"][2] * z["box"][3])
                qid = f"lon{pid}_{view[:5]}_{expr}"
                rows.append({"query_id": qid, "participant": f"london_{pid}", "view": view, "expression": expr,
                             "expression_fit_label": {"neutral": "Neutral", "smiling": "Happy"}[expr],
                             "path": str(path.relative_to(DATA_DIR)).replace("\\", "/"), "source": SOURCE,
                             "permission": "CC BY 4.0; signed consent for research use and illustration (per dataset)",
                             "publishable": True, "img_w": img.size[0], "img_h": img.size[1],
                             "box": json.dumps([round(v, 1) for v in d["box"]]), "det_score": round(d["score"], 4),
                             "landmarks5": json.dumps([[round(a, 1) for a in p] for p in d["landmarks5"]]),
                             "landmarks_verified": "visual overlay check by the assistant (figures/phase1/queries_landmarks.jpg); pending human check"})
                crop = crop_face(img, d["box"], "ctx")
                s = crop.size[0]
                dr = ImageDraw.Draw(crop)
                x0 = d["box"][0] + d["box"][2] / 2 - s / 2
                y0 = d["box"][1] + d["box"][3] / 2 - s / 2
                for (x, y), c in zip(d["landmarks5"], ["red", "red", "yellow", "cyan", "cyan"]):
                    r = s / 80
                    dr.ellipse([x - x0 - r, y - y0 - r, x - x0 + r, y - y0 + r], fill=c, outline="black")
                cells.append((crop, [qid, f"det {d['score']:.3f}"]))
    df = pd.DataFrame(rows)
    # Human reference set for domain statistics (e.g. the human-domain mean): every London image of the
    # participants NOT in the query set (front + three-quarter, neutral + smiling). Never used as queries.
    ref = []
    for pid in perm[15:]:
        for (view, expr), fmap in F.items():
            img = Image.open(fmap[pid]).convert("RGB")
            dets = detect(model, img)
            if not dets:
                continue
            d = max(dets, key=lambda z: z["box"][2] * z["box"][3])
            ref.append({"ref_id": f"lon{pid}_{view[:5]}_{expr}", "participant": f"london_{pid}", "view": view,
                        "expression": expr, "path": str(fmap[pid].relative_to(DATA_DIR)).replace("\\", "/"),
                        "box": json.dumps([round(v, 1) for v in d["box"]])})
    MANIFEST.mkdir(parents=True, exist_ok=True)
    pd.DataFrame(ref).to_csv(MANIFEST / "human_ref.csv", index=False)
    print("human reference images:", len(ref))
    df.to_csv(MANIFEST / "queries.csv", index=False)
    FIGURES.mkdir(parents=True, exist_ok=True)
    tile(cells, 6, 240, title="Query set (London Set, CC BY 4.0): face crops with RetinaFace landmarks "
                              "(red eyes, yellow nose, cyan mouth corners)").save(FIGURES / "queries_landmarks.jpg", quality=90)
    print(df[["query_id", "det_score"]].to_string())


if __name__ == "__main__":
    main()
