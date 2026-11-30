"""Curated example pairs from the DEVELOPMENT queries, chosen by the assistant from the contact sheets.
Not a random sample and not a human evaluation: a qualitative illustration of what works and what fails.
Every query's full results are in figures/phase1/sheets*/ (all queries, not only these).

Output: figures/phase1/examples_promising.jpg, figures/phase1/examples_failures.jpg
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import pandas as pd
from PIL import Image, ImageDraw

from src.data import crop_face, gallery_image, load_gallery, load_queries
from src.utils import DATA_DIR, FIGURES, RESULTS
from src.viz import BG, INK, INK2, draw_box, fit_square, font

PROMISING = [  # (query, method, rank, note)
    ("lon129_front_smiling", "dino_cls+dc", 1, "broad toothy grin"),
    ("lon129_front_smiling", "geometry_rel", 2, "wide smile, eyes high"),
    ("lon022_front_smiling", "geometry_rel", 1, "smile curve from a door handle"),
    ("lon006_front_smiling", "geometry_rel", 1, "closed-eye smile arc"),
    ("lon128_front_neutral", "geometry_rel", 1, "neutral: eyes high, small round mouth"),
    ("lon031_three_neutral", "fit_retina_r50+dc", 1, "3/4 view -> profile rock face"),
]
FAILURES = [
    ("lon128_front_neutral", "vgg_r4_spatial", 1, "hub: top-1 for 13 of 30 queries"),
    ("lon006_front_neutral", "fit_retina_r50", 1, "hub: top-1 for 14 of 30 queries"),
    ("lon006_front_neutral", "dino_spatial", 1, "text/meme image retrieved for a face"),
    ("lon018_front_neutral", "dino_spatial+dc", 1, "neutral and smiling photo of one person ..."),
    ("lon018_front_smiling", "dino_spatial+dc", 1, "... retrieve the same object"),
    ("lon129_front_neutral", "geometry", 1, "absolute geometry: same object for all"),
]


def main():
    G = load_gallery().set_index("file", drop=False)
    Q = load_queries().set_index("query_id", drop=False)
    tk = pd.concat([pd.read_csv(RESULTS / "retrieval" / "topk.csv"), pd.read_csv(RESULTS / "geometry" / "topk.csv")])
    tk = tk.set_index(["query_id", "method", "rank"])
    for name, items, title in [("promising", PROMISING, "Promising pairs (assistant-selected from development queries; not an evaluation)"),
                               ("failures", FAILURES, "Typical failure modes (assistant-selected)")]:
        T, PAD = 260, 14
        ncol = 3
        rows = (len(items) + ncol - 1) // ncol
        W = ncol * (2 * T + 3 * PAD) + PAD
        H = 50 + rows * (T + 64 + PAD)
        im = Image.new("RGB", (W, H), BG)
        d = ImageDraw.Draw(im)
        d.text((PAD, 12), title, fill=INK, font=font(20))
        for k, (qid, m, r, note) in enumerate(items):
            rr, cc = divmod(k, ncol)
            x, y = PAD + cc * (2 * T + 3 * PAD), 50 + rr * (T + 64 + PAD)
            q = Q.loc[qid]
            f = tk.loc[(qid, m, r)].file
            if isinstance(f, pd.Series):
                f = f.iloc[0]
            im.paste(fit_square(crop_face(Image.open(DATA_DIR / q.path).convert("RGB"), q.box), T)[0], (x, y))
            im.paste(fit_square(draw_box(gallery_image(f), G.loc[f].box, width=5), T)[0], (x + T + PAD, y))
            d.text((x, y + T + 4), f"{qid}  ->  {f}", fill=INK, font=font(14))
            d.text((x, y + T + 24), f"{m} (rank {r})", fill=INK2, font=font(14))
            d.text((x, y + T + 43), note, fill=INK2, font=font(14))
        im.save(FIGURES / f"examples_{name}.jpg", quality=90)
    print("ok")


if __name__ == "__main__":
    main()
