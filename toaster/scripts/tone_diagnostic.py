"""Tone-shortcut diagnostic: does retrieval follow overall luminance or color of the face crop?

For each method: Spearman correlation across the 30 queries between the mean luminance of the central half of
the query crop (mostly skin) and the
mean luminance of its top-5 retrieved crops (same crop rule, 'ctx'). Also the same for mean chroma
(saturation proxy). A high positive correlation means the retrieved objects are matched on overall tone, which is
irrelevant to facial resemblance and, for human faces, tracks skin tone.
Reference: the same statistic for random retrieval (expected ~0).

Output: results/phase1/retrieval/tone_diagnostic.csv
Usage: python scripts/tone_diagnostic.py
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import numpy as np
import pandas as pd
from PIL import Image
from scipy.stats import spearmanr

from src.data import crop_face, gallery_image, load_gallery, load_queries
from src.utils import DATA_DIR, RESULTS


def stats(img, center=0.5):
    """Mean luminance and chroma of the central `center` fraction of the (square) crop: the face box occupies
    the central 1/1.2 of the crop, so the central half is mostly face (skin for humans, surface for objects)."""
    a = np.asarray(img.resize((64, 64)), dtype=np.float32) / 255
    m = int(round(64 * (1 - center) / 2))
    a = a[m:64 - m, m:64 - m]
    lum = (0.299 * a[..., 0] + 0.587 * a[..., 1] + 0.114 * a[..., 2]).mean()
    chroma = (a.max(-1) - a.min(-1)).mean()
    return lum, chroma


def main():
    G = load_gallery().set_index("file", drop=False)
    Q = load_queries()
    topk = pd.read_csv(RESULTS / "retrieval" / "topk.csv")
    qs = {q.query_id: stats(crop_face(Image.open(DATA_DIR / q.path).convert("RGB"), q.box)) for q in Q.itertuples()}
    cache = {}

    def gstat(f):
        if f not in cache:
            cache[f] = stats(crop_face(gallery_image(f), G.loc[f].box))
        return cache[f]

    rows = []
    for m, sub in topk.groupby("method", sort=False):
        ql, rl, qc, rc = [], [], [], []
        for qid, s in sub.groupby("query_id"):
            st = np.array([gstat(f) for f in s.file])
            ql.append(qs[qid][0]), rl.append(st[:, 0].mean()), qc.append(qs[qid][1]), rc.append(st[:, 1].mean())
        rows.append({"method": m, "spearman_luminance": spearmanr(ql, rl)[0], "spearman_chroma": spearmanr(qc, rc)[0],
                     "mean_abs_lum_diff": float(np.mean(np.abs(np.array(ql) - np.array(rl))))})
    df = pd.DataFrame(rows)
    df.to_csv(RESULTS / "retrieval" / "tone_diagnostic.csv", index=False)
    pd.set_option("display.width", 200)
    print(df.round(3).to_string(index=False))


if __name__ == "__main__":
    main()
