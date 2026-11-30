"""Neutral vs smiling photos of the same person and their top-2 objects under the app's default method
(standardized geometry, mouth weights, demo gallery). Every frontal development participant is shown (no selection).
Output: figures/demo/pairs_default.jpg     Usage: python scripts/demo_pairs_figure.py [--method std_mouth]
"""
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import pandas as pd
from PIL import Image, ImageDraw

from src.data import crop_face, gallery_image, load_gallery, load_queries
from src.utils import DATA_DIR, PROJECT
from src.viz import BG, INK, INK2, draw_box, fit_square, font

ap = argparse.ArgumentParser()
ap.add_argument("--method", default="std_mouth")
a = ap.parse_args()
G = load_gallery().set_index("file")
Q = load_queries().set_index("query_id")
T = pd.read_csv(PROJECT / "results" / "demo" / "eval_topk.csv")
T = T[T.method == a.method].set_index(["query_id", "rank"])
people = sorted({q.split("_")[0] for q in Q.index if "front" in q})
S, PAD = 190, 6
W = 6 * (S + PAD) + 3 * PAD
H = 50 + len(people) * (S + PAD)
im = Image.new("RGB", (W, H), BG)
d = ImageDraw.Draw(im)
for j, h in enumerate(["neutral", "#1", "#2", "smiling", "#1", "#2"]):
    d.text((PAD + j * (S + PAD) + (2 * PAD if j >= 3 else 0), 14), h, fill=INK, font=font(18))
for i, p in enumerate(people):
    y = 50 + i * (S + PAD)
    for half, expr in enumerate(["neutral", "smiling"]):
        qid = f"{p}_front_{expr}"
        x0 = PAD + half * (3 * (S + PAD) + 2 * PAD)
        q = Q.loc[qid]
        im.paste(fit_square(crop_face(Image.open(DATA_DIR / q.path).convert("RGB"), q.box, "ctx", 1.4), S)[0], (x0, y))
        for r in (1, 2):
            f = T.loc[(qid, r)].file
            im.paste(fit_square(draw_box(gallery_image(f), G.loc[f].box, width=6), S)[0], (x0 + r * (S + PAD), y))
out = PROJECT / "figures" / "demo" / f"pairs_{'default' if a.method == 'std_mouth' else a.method}.jpg"
im.save(out, quality=86)
print(out)
