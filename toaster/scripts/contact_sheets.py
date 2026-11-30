"""Phase 1B: one retrieval contact sheet per query (every query, not a selection).

Top: the query photograph and its face crop. Rows: methods (configs/phase1.yaml: sheet_methods), each with the
top-5 complete gallery photographs, the annotated face box in red, cosine similarity, annotated emotion,
amusingness, accident/design and the automatic object category.

Output: figures/phase1/sheets/<query_id>.jpg
Usage: python scripts/contact_sheets.py [--methods ...] [--queries ...]
"""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import pandas as pd
from PIL import Image, ImageDraw

from src.data import crop_face, gallery_image, load_gallery, load_queries
from src.utils import DATA_DIR, FIGURES, RESULTS, load_config
from src.viz import BG, INK, INK2, draw_box, fit_square, font

T, PAD, LABEL_W, CAP = 210, 10, 235, 52
DESC = {"random": "Random", "random_amusing": "Random (amusing=Yes)", "expr_random": "Same expression (random)",
        "expr_amusing": "Same expr. (amusing)", "pix16": "Pixels 16x16", "pix32": "Pixels 32x32 gray",
        "pix64": "Pixels 64x64", "hog": "HOG (8x8 cells)", "edge_global": "Edge orient. (global)",
        "edge_pyr": "Edge orient. pyramid", "gabor": "Gabor energy 4x4", "clip": "CLIP ViT-L/14",
        "dino_cls": "DINOv2 CLS", "dino_mean": "DINOv2 mean patch", "dino_spatial": "DINOv2 patches 4x4",
        "dino_b7_spatial": "DINOv2 block 7, 4x4", "vgg_r4_gap": "VGG relu4_1 GAP", "vgg_r5_gap": "VGG relu5_1 GAP",
        "vgg_r4_spatial": "VGG relu4_1 4x4", "vgg_r5_spatial": "VGG relu5_1 4x4", "vgg_gram": "VGG Gram relu1-3",
        "fit_retina_mnet": "FiT-style RetinaFace mnet", "fit_retina_r50": "FiT-style RetinaFace R50*"}


def sheet(q, rows, methods, G):
    f, fs, fb = font(15), font(13), font(17)
    head = 330
    W = LABEL_W + 5 * (T + PAD) + PAD
    H = head + len(methods) * (T + CAP + PAD) + 40
    im = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(im)
    qimg = Image.open(DATA_DIR / q.path).convert("RGB")
    im.paste(fit_square(draw_box(qimg.copy(), q.box, width=8), 300)[0], (PAD, PAD))
    im.paste(fit_square(crop_face(qimg, q.box, "ctx"), 300)[0], (PAD + 310, PAD))
    d.text((PAD + 630, PAD + 10), q.query_id, fill=INK, font=font(24))
    d.text((PAD + 630, PAD + 50), f"posed expression: {q.expression} | view: {q.view}", fill=INK2, font=f)
    d.text((PAD + 630, PAD + 75), "Face Research Lab London Set, CC BY 4.0", fill=INK2, font=f)
    d.text((PAD + 630, PAD + 110), "Rows: top-5 gallery photos per method (face box in red).", fill=INK2, font=f)
    d.text((PAD + 630, PAD + 132), "Caption: rank, cosine sim | annotated emotion | amusing?", fill=INK2, font=f)
    d.text((PAD + 630, PAD + 154), "accident/design | automatic CLIP category", fill=INK2, font=f)
    d.text((PAD + 630, PAD + 186), "* Baseline H uses public WIDER FACE weights, not the", fill=INK2, font=f)
    d.text((PAD + 630, PAD + 206), "  paper's animal+pareidolia fine-tuned detector (unreleased).", fill=INK2, font=f)
    for mi, m in enumerate(methods):
        y = head + mi * (T + CAP + PAD)
        base, dc = (m[:-3], True) if m.endswith("+dc") else (m, False)
        d.text((PAD, y + T // 2 - 10), DESC.get(base, base), fill=INK, font=fb)
        if dc:
            d.text((PAD, y + T // 2 + 12), "+ domain centring", fill=(200, 60, 0), font=fb)
        sub = rows[rows.method == m].sort_values("rank")
        for r in sub.itertuples():
            x = LABEL_W + (r.rank - 1) * (T + PAD)
            g = G.loc[r.file]
            im.paste(fit_square(draw_box(gallery_image(r.file), g.box, width=4), T)[0], (x, y))
            sim = "" if pd.isna(r.sim) else f" {r.sim:.3f}"
            d.text((x, y + T + 2), f"#{r.rank}{sim} | {r.emotion} | amus: {r.amusing}", fill=INK, font=fs)
            d.text((x, y + T + 19), f"{r.design} | {r.category}", fill=INK2, font=fs)
    return im


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--methods", nargs="*")
    p.add_argument("--queries", nargs="*")
    p.add_argument("--out", default="sheets")
    p.add_argument("--dc", action="store_true", help="use sheet_methods_dc and write to sheets_dc/")
    args = p.parse_args()
    cfg = load_config("configs/phase1.yaml")
    methods = args.methods or cfg["sheet_methods_dc" if args.dc else "sheet_methods"]
    if args.dc and args.out == "sheets":
        args.out = "sheets_dc"
    G = load_gallery().set_index("file", drop=False)
    Q = load_queries()
    topk = pd.read_csv(RESULTS / "retrieval" / "topk.csv")
    od = FIGURES / args.out
    od.mkdir(parents=True, exist_ok=True)
    for q in Q.itertuples():
        if args.queries and q.query_id not in args.queries:
            continue
        sheet(q, topk[topk.query_id == q.query_id], methods, G).save(od / f"{q.query_id}.jpg", quality=85)
    print("wrote", od)


if __name__ == "__main__":
    main()
