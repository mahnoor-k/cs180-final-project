"""Sprint evaluation on the DEMO gallery (identical candidate set for every method).

Queries: the 30 London development photos (MediaPipe landmarks; results/demo/human_features_queries.csv).
Human statistics: frozen, from disjoint London participants (data_manifest/human_geometry_stats.json).
Methods: geometry raw / centered / standardized (uniform weights), standardized with mouth / balanced / expression
weights, and CLIP ViT-L/14 + domain centring (Phase 1 baseline) restricted to the same objects.

Automatic diagnostics (not human judgments): distinct top-1, most repeats in top-5, top-5 overlap for the same person
with another expression vs different people with the same expression, FiT 'Happy' rate and mean object curvature /
openness of retrieved objects for smiling vs neutral queries, category entropy of top-1.
Outputs: results/demo/{eval_topk.csv, eval_diagnostics.csv}, figures/demo/compare_{1,2,3}.jpg
"""

import sys
from itertools import combinations
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import numpy as np
import pandas as pd
from PIL import Image, ImageDraw

from src import geometry as GEO
from src.data import crop_face, gallery_image, load_queries
from src.engine import Engine
from src.features import l2n
from src.retrieval import jaccard
from src.utils import CACHE_DIR, DATA_DIR, PROJECT
from src.viz import BG, INK, INK2, draw_box, fit_square, font

OUT = PROJECT / "results" / "demo"
FIG = PROJECT / "figures" / "demo"
METHODS = [("std_mouth_hub", "standardized", "mouth", 0.5), ("std_hub", "standardized", "uniform", 0.5), ("raw", "raw", "uniform"), ("centered", "centered", "uniform"), ("standardized", "standardized", "uniform"),
           ("std_mouth", "standardized", "mouth"), ("std_balanced", "standardized", "balanced"),
           ("std_expression", "standardized", "expression")]


def entropy(x):
    p = pd.Series(x).value_counts(normalize=True).values
    return float(-(p * np.log2(p)).sum())


def main():
    e = Engine()
    Q = load_queries()
    H = pd.read_csv(OUT / "human_features_queries.csv").set_index("query_id").loc[Q.query_id]
    ranks = {}
    for name, m, w, *hub in METHODS:
        R = []
        for qid in Q.query_id:
            f = {k: H.loc[qid, f"f_{k}"] for k in GEO.FEATURES}
            R.append([r["index"] for r in e.rank(f, method=m, weights=w, k=5, hub=hub[0] if hub else 0.0)])
        ranks[name] = np.array(R)
    # CLIP + domain centring on the same objects
    feat = CACHE_DIR / "features"
    ids = {f: j for j, f in enumerate((feat / "gallery" / "ids.txt").read_text().split("\n"))}
    Gc = np.load(feat / "gallery" / "ctx_rgb" / "clip.npy")
    Qc = np.load(feat / "queries" / "ctx_rgb" / "clip.npy")
    mu_h = np.load(feat / "humanref" / "ctx_rgb" / "clip.npy").mean(0)
    Gs = l2n(Gc[[ids[f] for f in e.meta.file]] - Gc.mean(0))
    S = l2n(Qc - mu_h) @ Gs.T
    ranks["clip_dc"] = np.argsort(-S, 1)[:, :5]

    rows = []
    for m, R in ranks.items():
        for qi, qid in enumerate(Q.query_id):
            for r in range(5):
                rows.append({"method": m, "query_id": qid, "rank": r + 1, "file": e.meta.file[R[qi, r]],
                             "category": e.meta.clip_category[R[qi, r]]})
    pd.DataFrame(rows).to_csv(OUT / "eval_topk.csv", index=False)

    front = [i for i in range(len(Q)) if Q.view[i] == "front"]
    sp = [(a, b) for a, b in combinations(front, 2) if Q.participant[a] == Q.participant[b]]
    se = [(a, b) for a, b in combinations(front, 2) if Q.participant[a] != Q.participant[b] and Q.expression[a] == Q.expression[b]]
    smile = Q.expression.eq("smiling").values
    emo = e.meta["Emotion?"].fillna("NA").to_numpy(dtype=object)
    curv = e.F_obj[:, GEO.FEATURES.index("curvature")]
    openm = e.F_obj[:, GEO.FEATURES.index("mouth_open")]
    diag = []
    for m, R in ranks.items():
        u, c = np.unique(R.ravel(), return_counts=True)
        diag.append({"method": m, "distinct_top1": len(set(R[:, 0])), "distinct_top5_frac": len(u) / R.size,
                     "max_repeats_top5": int(c.max()),
                     "overlap_same_person_other_expr": np.mean([jaccard(R[a], R[b]) for a, b in sp]),
                     "overlap_other_person_same_expr": np.mean([jaccard(R[a], R[b]) for a, b in se]),
                     "happy_rate_smiling": float((emo[R[smile]] == "Happy").mean()),
                     "happy_rate_neutral": float((emo[R[~smile]] == "Happy").mean()),
                     "obj_curvature_smiling": float(np.nanmean(curv[R[smile]])),
                     "obj_curvature_neutral": float(np.nanmean(curv[R[~smile]])),
                     "obj_mouth_open_smiling": float(np.nanmean(openm[R[smile]])),
                     "obj_mouth_open_neutral": float(np.nanmean(openm[R[~smile]])),
                     "top1_category_entropy": entropy(e.meta.clip_category.values[R[:, 0]])})
    D = pd.DataFrame(diag)
    D.to_csv(OUT / "eval_diagnostics.csv", index=False)
    pd.set_option("display.width", 250)
    print(f"gallery: {len(e)} objects")
    print(D.round(3).to_string(index=False))

    # comparison sheets: query | top-1 raw | centered | standardized | clip_dc | standardized #2-#5
    cols = [("raw", 0), ("centered", 0), ("standardized", 0), ("clip_dc", 0), ("standardized", 1), ("standardized", 2),
            ("standardized", 3), ("standardized", 4)]
    T, PAD = 170, 6
    for part in range(3):
        qs = list(range(part * 10, min(30, part * 10 + 10)))
        W, Hh = (len(cols) + 1) * (T + PAD) + PAD, 46 + len(qs) * (T + 20 + PAD)
        im = Image.new("RGB", (W, Hh), BG)
        d = ImageDraw.Draw(im)
        heads = ["query", "raw #1", "centered #1", "standardized #1", "CLIP+dc #1", "std. #2", "std. #3", "std. #4", "std. #5"]
        for j, h in enumerate(heads):
            d.text((PAD + j * (T + PAD), 12), h, fill=INK, font=font(15))
        for i, qi in enumerate(qs):
            y = 46 + i * (T + 20 + PAD)
            q = Q.iloc[qi]
            im.paste(fit_square(crop_face(Image.open(DATA_DIR / q.path).convert("RGB"), q.box, "ctx", 1.4), T)[0], (PAD, y))
            d.text((PAD, y + T + 2), q.query_id[3:], fill=INK2, font=font(12))
            for j, (m, r) in enumerate(cols, start=1):
                k = ranks[m][qi, r]
                f = e.meta.file[k]
                im.paste(fit_square(draw_box(gallery_image(f), e.meta.box[k], width=6), T)[0], (PAD + j * (T + PAD), y))
                d.text((PAD + j * (T + PAD), y + T + 2), e.meta.clip_category[k][:22], fill=INK2, font=font(12))
        im.save(FIG / f"compare_{part + 1}.jpg", quality=86)


if __name__ == "__main__":
    main()
