"""Presentation examples: neutral -> smiling pairs and their retrieved objects under the app default
(standardized geometry, mouth weights, hub correction). Chosen BY THE ASSISTANT after viewing every development
query's results on the human-verified gallery (figures/demo/pairs_std_mouth_hub.jpg); not a random sample, not a human evaluation, and not
hardcoded into the app (the app computes matches live).
Output: figures/demo/examples_showcase.jpg
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import pandas as pd
from PIL import Image, ImageDraw

from src.data import crop_face, gallery_image, load_gallery, load_queries
from src.utils import DATA_DIR, PROJECT
from src.viz import BG, INK, INK2, draw_box, fit_square, font

PICKS = [("lon022", 1, 2, "outlet 'gasp' -> handle grin"), ("lon126", 1, 1, "cap -> grinning scooter"),
         ("lon129", 1, 2, "building -> painted grin"), ("lon006", 1, 1, "wall socket -> USB-charger face")]
METHOD = "std_mouth_hub"
G = load_gallery().set_index("file")
Q = load_queries().set_index("query_id")
T = pd.read_csv(PROJECT / "results" / "demo" / "eval_topk.csv")
T = T[T.method == METHOD].set_index(["query_id", "rank"])
S, PAD = 260, 10
W = 4 * (S + PAD) + 3 * PAD
H = 70 + len(PICKS) * (S + 40 + PAD)
im = Image.new("RGB", (W, H), BG)
d = ImageDraw.Draw(im)
d.text((PAD, 12), "Same person, neutral vs smiling: the object match follows the expression", fill=INK, font=font(24))
d.text((PAD, 44), "App default (standardized geometry, mouth weights, hub correction). Assistant-selected after viewing all "
       "results. Photos: London Set, CC BY 4.0.", fill=INK2, font=font(14))
for i, (p, rn, rs, note) in enumerate(PICKS):
    y = 70 + i * (S + 40 + PAD)
    for half, (expr, r) in enumerate([("neutral", rn), ("smiling", rs)]):
        qid = f"{p}_front_{expr}"
        q = Q.loc[qid]
        x = PAD + half * (2 * (S + PAD) + 2 * PAD)
        im.paste(fit_square(crop_face(Image.open(DATA_DIR / q.path).convert("RGB"), q.box, "ctx", 1.4), S)[0], (x, y))
        f = T.loc[(qid, r)].file
        im.paste(fit_square(draw_box(gallery_image(f), G.loc[f].box, width=6), S)[0], (x + S + PAD, y))
        d.text((x, y + S + 4), f"{qid}  ->  match #{r}", fill=INK2, font=font(13))
    d.text((PAD + 2 * (S + PAD) + 2 * PAD, y + S + 20), note, fill=INK, font=font(14))
out = PROJECT / "figures" / "demo" / "examples_showcase.jpg"
im.save(out, quality=90)
print(out)
