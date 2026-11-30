"""Curate a demo gallery of recognisable, accidentally face-like everyday objects.

The curated gallery is deliberately optimised for ENTERTAINMENT (recognisable manufactured objects with conspicuous
faces), not for representativeness. The full 4,512-image gallery is untouched and remains the research gallery.

Ranking (automatic proposal; a human reviews the contact sheets / annotation tool):
  1. CLIP ViT-L/14 (cached full-image embeddings) zero-shot over object-type prompts (kept) and exclusion prompts:
     realistic human faces, statues, caricatures/drawings of people, masks, plated food art, fruit, rocks, trees,
     animals, toys, memes/text, emoji. p_object = total probability of the object-type prompts.
  2. Filters: p_object >= 0.5, 'Hard to spot?' != Hard, at most 2 face boxes, primary box >= 1.5% of the image.
  3. Score = p_object + 0.3 [Accident] + 0.25 amusing (Yes 1 / Somewhat 0.5) + 0.1 [Easy]; at most 35 per object
     type; top N.
Outputs: data_manifest/annotation_queue.csv (ordered), results/demo/curation_candidates.csv,
         figures/demo/curation_*.jpg (review sheets)
Usage: python scripts/curate_gallery.py [--n 240]
"""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import numpy as np
import pandas as pd
import torch

from src.data import gallery_image, load_gallery
from src.features import Deep, l2n
from src.utils import CACHE_DIR, MANIFEST, PROJECT, get_device
from src.viz import draw_box, tile

OBJECTS = {
    "house/building": "a photo of a house or building facade with windows and a door",
    "car/vehicle": "a photo of the front of a car, truck, bus or other vehicle",
    "washing machine/appliance": "a photo of a washing machine, oven, toaster, kettle or kitchen appliance",
    "outlet/switch": "a photo of an electrical outlet, power socket or light switch",
    "bag/backpack": "a photo of a bag, backpack, purse or suitcase",
    "furniture": "a photo of furniture: a chair, cabinet, drawer, dresser or sofa",
    "tool/hardware": "a photo of a tool, lock, hinge, bolt or piece of hardware",
    "sign/street": "a photo of a sign, fire hydrant, manhole cover, mailbox or parking meter",
    "electronics": "a photo of an electronic device: a speaker, radio, camera, router or gadget",
    "plumbing": "a photo of a sink, faucet, drain, pipe or toilet",
    "container/packaging": "a photo of a box, package, bottle, jar, can or bucket",
    "clothing/shoes": "a photo of a shoe, hat, jacket or piece of clothing",
    "door/window": "a photo of a door, gate, window shutter or garage door",
}
EXCLUDE = {
    "human face": "a photo of a real human face or portrait of a person",
    "statue": "a photo of a statue, bust or stone carving of a person",
    "caricature": "a cartoon, caricature, painting or drawing of a person",
    "mask": "a photo of a mask or costume",
    "food art": "food arranged on a plate to look like a face",
    "fruit/vegetable": "a photo of a fruit or vegetable",
    "rock": "a photo of a rock formation, cliff or mountain",
    "tree": "a photo of a tree trunk, bark or wood",
    "animal": "a photo of an animal",
    "toy": "a photo of a toy, doll, plush or figurine",
    "meme/text": "a screenshot, meme or image with a lot of text",
    "emoji": "an emoji or smiley face icon",
}
AMUSE = {"Yes": 1.0, "Somewhat": 0.5}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=240)
    ap.add_argument("--per_type", type=int, default=35)
    args = ap.parse_args()
    G = load_gallery()
    feat = CACHE_DIR / "features" / "gallery"
    ids = (feat / "ids.txt").read_text().split("\n")
    assert ids == list(G.file)
    E = np.load(feat / "full_rgb" / "clip.npy")
    deep = Deep(get_device())
    import open_clip
    tok = open_clip.get_tokenizer("ViT-L-14-quickgelu")
    prompts = list(OBJECTS.values()) + list(EXCLUDE.values())
    with torch.no_grad():
        T = l2n(deep.clip().encode_text(tok(prompts).to(deep.device)).float().cpu().numpy())
    P = torch.softmax(torch.from_numpy(E @ T.T) * 100, 1).numpy()
    no = len(OBJECTS)
    G["p_object"] = P[:, :no].sum(1)
    G["object_type"] = [list(OBJECTS)[i] for i in P[:, :no].argmax(1)]
    G["top_exclusion"] = [list(EXCLUDE)[i] for i in P[:, no:].argmax(1)]
    G["p_top_exclusion"] = P[:, no:].max(1)
    G["box_area"] = [b[2] * b[3] / (512 * 512) for b in G.box]
    keep = (G.p_object >= 0.5) & (G["Hard to spot?"] != "Hard") & (G.n_boxes <= 2) & (G.box_area >= 0.015)
    C = G[keep].copy()
    C["curation_score"] = (C.p_object + 0.3 * (C["Accident or design?"] == "Accident") + 0.25 * C["Amusing?"].map(AMUSE).fillna(0)
                           + 0.1 * (C["Hard to spot?"] == "Easy"))
    C = C.sort_values("curation_score", ascending=False)
    C = C.groupby("object_type", group_keys=False).head(args.per_type).sort_values("curation_score", ascending=False).head(args.n)
    out = PROJECT / "results" / "demo"
    out.mkdir(parents=True, exist_ok=True)
    cols = ["file", "object_type", "p_object", "top_exclusion", "p_top_exclusion", "curation_score", "Accident or design?",
            "Hard to spot?", "Amusing?", "Emotion?", "clip_category"]
    C[cols].to_csv(out / "curation_candidates.csv", index=False)
    C[["file", "object_type", "curation_score"]].to_csv(MANIFEST / "annotation_queue.csv", index=False)
    fig = PROJECT / "figures" / "demo"
    fig.mkdir(parents=True, exist_ok=True)
    for k in range(0, len(C), 48):
        cells = [(draw_box(gallery_image(r.file), r.box, width=5), [f"{k + i}: {r.object_type}", f"{r['Amusing?']} | {r['Accident or design?']}"])
                 for i, (_, r) in enumerate(C.iloc[k:k + 48].iterrows())]
        tile(cells, 8, 200, title=f"Curated demo candidates {k}-{k + len(cells) - 1} (automatic proposal; review before use)").save(
            fig / f"curation_{k // 48 + 1:02d}.jpg", quality=85)
    print(f"{keep.sum()} pass filters; {len(C)} queued")
    print(C.object_type.value_counts().to_string())
    print("amusing:", C["Amusing?"].value_counts().to_dict(), "accident:", (C["Accident or design?"] == "Accident").mean().round(2))


if __name__ == "__main__":
    main()
