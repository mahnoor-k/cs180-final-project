"""Phase 1C: geometry oracle pilot.

Points: objects from data_manifest/geometry_annotations.csv (crop-normalised), humans = RetinaFace eyes and mouth
corners + annotated mouth centre (data_manifest/human_mouth_annotations.csv). All annotations are the assistant's
estimates from gridded crops and are UNVERIFIED by a human.

Eye frame: origin = midpoint of the eyes, x along left->right eye, unit length = interocular distance (IOD),
y perpendicular (down). Features (scale/translation/rotation free):
  mouth_width   |MR - ML| / IOD
  eye_mouth     y(MC)                       vertical eye-to-mouth distance
  mouth_offset  x(MC)                       horizontal asymmetry
  curvature     (y(MC) - mean y(ML, MR)) / mouth width     > 0: corners above centre (smile-like)
Distance: features standardised by their std over the annotated objects; mean squared difference over the
features present in both faces (masked); objects need eyes + mouth centre.

geometry_rel: the same features z-scored within each domain (human statistics from the frontal queries: transductive
pilot), i.e. a face's deviation from the average human is matched to an object's deviation from the average object.

Comparison (same 42-object gallery for every method): geometry vs frozen descriptors restricted to the subset.
Outputs: results/phase1/geometry/{features.csv, topk.csv, diagnostics.csv}, figures/phase1/geometry_oracle_*.jpg
Usage: python scripts/geometry_oracle.py
"""

import json
import sys
from itertools import combinations
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import numpy as np
import pandas as pd
from PIL import Image, ImageDraw

from src.data import crop_face, gallery_image, load_gallery, load_queries
from src.retrieval import jaccard
from src.utils import CACHE_DIR, DATA_DIR, FIGURES, MANIFEST, RESULTS
from src.viz import BG, INK, INK2, fit_square, font

FEATS = ["mouth_width", "eye_mouth", "mouth_offset", "curvature"]
COMPARE = ["clip+dc", "dino_cls+dc", "dino_spatial+dc", "hog", "pix32", "fit_retina_r50+dc"]


def geom(le, re, ml, mr, mc):
    le, re = np.asarray(le, float), np.asarray(re, float)
    o = (le + re) / 2
    ex = re - le
    iod = np.linalg.norm(ex)
    ex = ex / iod
    ey = np.array([-ex[1], ex[0]])  # image y points down; ey is +90 deg from ex -> "down" for upright faces

    def fr(p):
        p = np.asarray(p, float) - o
        return np.array([p @ ex, p @ ey]) / iod
    f = dict.fromkeys(FEATS, np.nan)
    if mc is not None:
        c = fr(mc)
        f["eye_mouth"], f["mouth_offset"] = c[1], c[0]
    if ml is not None and mr is not None:
        a, b = fr(ml), fr(mr)
        w = np.linalg.norm(b - a)
        f["mouth_width"] = w
        if mc is not None:
            f["curvature"] = (c[1] - (a[1] + b[1]) / 2) / w
    f["tilt_deg"] = float(np.degrees(np.arctan2(ex[1], ex[0])))
    return f


def pt(r, k):
    x, y = r[f"{k}_x"], r[f"{k}_y"]
    return None if pd.isna(x) else (x, y)


def main():
    out = RESULTS / "geometry"
    out.mkdir(parents=True, exist_ok=True)
    A = pd.read_csv(MANIFEST / "geometry_annotations.csv")
    A = A[(A.frontal == 1) & A.le_x.notna() & A.mc_x.notna()].reset_index(drop=True)
    Q = load_queries()
    M = pd.read_csv(MANIFEST / "human_mouth_annotations.csv").set_index("query_id")
    objf = pd.DataFrame([{"file": r.file, **geom(pt(r, "le"), pt(r, "re"), pt(r, "ml"), pt(r, "mr"), pt(r, "mc"))}
                         for _, r in A.iterrows()])
    humf = pd.DataFrame([{"query_id": q.query_id, **geom(q.landmarks5[0], q.landmarks5[1], q.landmarks5[3],
                                                         q.landmarks5[4], (M.loc[q.query_id].mc_x, M.loc[q.query_id].mc_y))}
                         for q in Q.itertuples()])
    pd.concat([objf.assign(kind="object"), humf.assign(kind="human")]).to_csv(out / "features.csv", index=False)
    sd = objf[FEATS].std()
    Xo, Xh = (objf[FEATS] / sd).values, (humf[FEATS] / sd).values

    def gdist(h, o):
        m = ~np.isnan(h) & ~np.isnan(o)
        return np.mean((h[m] - o[m]) ** 2) if m.sum() >= 2 else np.inf

    D = np.array([[gdist(h, o) for o in Xo] for h in Xh])
    # Domain-relative ("caricature") geometry: z-score each domain separately, so a human's deviation from the
    # average human face is matched to an object's deviation from the average object face (Brennan 1985).
    # PILOT CAVEAT: human mean/std come from the 24 frontal queries themselves (transductive; no landmark-annotated
    # disjoint human set yet).
    fq = humf[Q.view.eq("front").values]
    Zh = ((humf[FEATS] - fq[FEATS].mean()) / fq[FEATS].std()).values
    Zo = ((objf[FEATS] - objf[FEATS].mean()) / sd).values
    Drel = np.array([[gdist(h, o) for o in Zo] for h in Zh])
    G = load_gallery()
    gidx = G.reset_index().set_index("file").loc[objf.file, "index"].values
    sims = np.load(CACHE_DIR / "retrieval" / "sims.npz")
    ranks = {"geometry": np.argsort(D, 1, kind="stable"), "geometry_rel": np.argsort(Drel, 1, kind="stable")}
    for m in COMPARE:
        ranks[m] = np.argsort(-sims[m][:, gidx], 1, kind="stable")
    rng = np.random.default_rng(0)
    ranks["random"] = np.stack([rng.permutation(len(objf)) for _ in range(len(Q))])
    rows = []
    for m, R in ranks.items():
        for qi, q in enumerate(Q.itertuples()):
            for r in range(5):
                rows.append({"method": m, "query_id": q.query_id, "rank": r + 1, "file": objf.file[R[qi, r]]})
    topk = pd.DataFrame(rows)
    topk.to_csv(out / "topk.csv", index=False)

    # diagnostics: specificity and expression-related geometry on the subset
    emo = G.set_index("file").loc[objf.file, "Emotion?"].fillna("NA").to_numpy(dtype=object)
    front = [i for i, q in enumerate(Q.itertuples()) if q.view == "front"]
    same_p = [(a, b) for a, b in combinations(front, 2) if Q.participant[a] == Q.participant[b]]
    same_e = [(a, b) for a, b in combinations(front, 2) if Q.participant[a] != Q.participant[b] and Q.expression[a] == Q.expression[b]]
    diag = []
    for m, R in ranks.items():
        top = R[:, :5]
        smile = Q.expression.eq("smiling").values
        cur = objf.curvature.values
        diag.append({"method": m,
                     "jaccard5_same_person_diff_expr": np.mean([jaccard(top[a], top[b]) for a, b in same_p]),
                     "jaccard5_diff_person_same_expr": np.mean([jaccard(top[a], top[b]) for a, b in same_e]),
                     "top5_happy_rate_smiling_q": float((emo[top[smile]] == "Happy").mean()),
                     "top5_happy_rate_neutral_q": float((emo[top[~smile]] == "Happy").mean()),
                     "top5_mean_obj_curvature_smiling_q": float(np.nanmean(cur[top[smile]])),
                     "top5_mean_obj_curvature_neutral_q": float(np.nanmean(cur[top[~smile]])),
                     "unique_top1": int(len(set(R[:, 0])))})
    diag = pd.DataFrame(diag)
    diag.to_csv(out / "diagnostics.csv", index=False)
    hs = humf.assign(expression=Q.expression.values, view=Q.view.values)
    (out / "human_feature_summary.json").write_text(
        hs.groupby(["view", "expression"])[FEATS].mean().round(3).to_json(orient="index", indent=2))
    pd.set_option("display.width", 220)
    print(hs.groupby(["view", "expression"])[FEATS].mean().round(3))
    print(objf[FEATS].describe().round(3))
    print(diag.round(3).to_string(index=False))

    # figure: front queries (neutral/smiling pairs), geometry top-3 vs best frozen top-1s
    cols = ["query", "geometry #1", "geom. rel. #1", "geom. rel. #2", "geom. rel. #3", "clip+dc #1", "dino_cls+dc #1"]
    T, PAD = 150, 6
    gfile = {f: g for f, g in zip(G.file, G.box)}
    for part, qs in enumerate([front[:12], front[12:]]):
        W, H = len(cols) * (T + PAD) + PAD, 40 + len(qs) * (T + 22 + PAD)
        im = Image.new("RGB", (W, H), BG)
        d = ImageDraw.Draw(im)
        for j, c in enumerate(cols):
            d.text((PAD + j * (T + PAD), 10), c, fill=INK, font=font(14))
        for i, qi in enumerate(qs):
            q = Q.iloc[qi]
            y = 40 + i * (T + 22 + PAD)
            im.paste(fit_square(crop_face(Image.open(DATA_DIR / q.path).convert("RGB"), q.box), T)[0], (PAD, y))
            d.text((PAD, y + T + 2), f"{q.query_id[3:]} c={humf.curvature[qi]:+.2f}", fill=INK2, font=font(11))
            picks = [("geometry", 0), ("geometry_rel", 0), ("geometry_rel", 1), ("geometry_rel", 2), ("clip+dc", 0), ("dino_cls+dc", 0)]
            for j, (m, r) in enumerate(picks, start=1):
                k = ranks[m][qi, r]
                f = objf.file[k]
                im.paste(fit_square(crop_face(gallery_image(f), gfile[f]), T)[0], (PAD + j * (T + PAD), y))
                d.text((PAD + j * (T + PAD), y + T + 2), f"c={objf.curvature[k]:+.2f} w={objf.mouth_width[k]:.1f} em={objf.eye_mouth[k]:.1f}",
                       fill=INK2, font=font(11))
        im.save(FIGURES / f"geometry_oracle_{part + 1}.jpg", quality=88)


if __name__ == "__main__":
    main()
