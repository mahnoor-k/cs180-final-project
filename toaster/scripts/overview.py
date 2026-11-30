"""Top-1 overview grids: rows = queries (face crop), columns = methods (top-1 object face crop + full photo inset).

Gives every query and every selected method at a glance; used for the qualitative audit and for the
same-expression / different-face comparison.
Outputs: figures/phase1/overview_<tag>_<part>.jpg
Usage: python scripts/overview.py --tag dc --methods clip+dc dino_cls+dc ...
"""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import pandas as pd
from PIL import Image, ImageDraw

from src.data import crop_face, gallery_image, load_gallery, load_queries
from src.utils import DATA_DIR, FIGURES, RESULTS
from src.viz import BG, INK, INK2, draw_box, fit_square, font

T, PAD, HEAD = 170, 6, 46


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--methods", nargs="+", required=True)
    p.add_argument("--tag", required=True)
    p.add_argument("--rank", type=int, default=1)
    p.add_argument("--per", type=int, default=15)
    p.add_argument("--queries", nargs="*")
    args = p.parse_args()
    G = load_gallery().set_index("file", drop=False)
    Q = load_queries()
    if args.queries:
        Q = Q[Q.query_id.isin(args.queries)].reset_index(drop=True)
    topk = pd.read_csv(RESULTS / "retrieval" / "topk.csv")
    topk = topk[topk["rank"] == args.rank].set_index(["query_id", "method"])
    cols = ["query"] + args.methods
    f, fs = font(14), font(12)
    for part in range((len(Q) + args.per - 1) // args.per):
        sub = Q.iloc[part * args.per:(part + 1) * args.per]
        W = len(cols) * (T + PAD) + PAD
        H = HEAD + len(sub) * (T + 20 + PAD) + PAD
        im = Image.new("RGB", (W, H), BG)
        d = ImageDraw.Draw(im)
        for j, c in enumerate(cols):
            d.text((PAD + j * (T + PAD), 8), c.replace("+dc", " +dc"), fill=INK, font=f)
        d.text((PAD, 26), f"rank-{args.rank} object face crop (inset: full photo)", fill=INK2, font=fs)
        for i, q in enumerate(sub.itertuples()):
            y = HEAD + i * (T + 20 + PAD)
            qc = crop_face(Image.open(DATA_DIR / q.path).convert("RGB"), q.box)
            im.paste(fit_square(qc, T)[0], (PAD, y))
            d.text((PAD, y + T + 2), q.query_id.replace("lon", ""), fill=INK, font=fs)
            for j, m in enumerate(args.methods, start=1):
                x = PAD + j * (T + PAD)
                try:
                    r = topk.loc[(q.query_id, m)]
                except KeyError:
                    continue
                g = G.loc[r.file]
                full = gallery_image(r.file)
                im.paste(fit_square(crop_face(full, g.box), T)[0], (x, y))
                inset = fit_square(draw_box(full.copy(), g.box, width=10), 56)[0]
                im.paste(inset, (x + T - 56, y + T - 56))
                d.text((x, y + T + 2), f"{r.emotion} | {r.amusing} | {r.category[:12]}", fill=INK2, font=fs)
        out = FIGURES / f"overview_{args.tag}_{part + 1}.jpg"
        im.save(out, quality=86)
        print("wrote", out)


if __name__ == "__main__":
    main()
