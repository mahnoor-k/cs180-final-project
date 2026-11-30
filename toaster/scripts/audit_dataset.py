"""Faces in Things audit: manifest, summary statistics, near-duplicates, automatic object categories,
contact sheets.

Data: the official archive from the authors' loader URL (https://aka.ms/faces-dataset ->
marhamilresearch4.blob.core.windows.net/pareidolia-public/FacesInThings.zip), unzipped to DATA_DIR/FacesInThings.

Outputs
  data_manifest/fit_gallery.csv                one row per annotated image: primary box, all annotations,
                                               flags, pHash, white-padding fraction, CLIP category, in_gallery
  results/phase1/audit/*.csv|json              distributions, cross-tabs, near-duplicate pairs, summary
  figures/phase1/audit_*.jpg                   contact sheets
Usage: python scripts/audit_dataset.py [--device cuda]
"""

import argparse
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import numpy as np
import pandas as pd
import torch
from PIL import Image
from scipy.fft import dctn

from src.data import crop_face
from src.features import Deep, clip_embed, l2n
from src.utils import FIGURES, FIT_DIR, MANIFEST, RESULTS, get_device, set_seed, write_run_info
from src.viz import draw_box, tile

OUT = RESULTS / "audit"
ATTR = ["Is there a face?", "Hard to spot?", "Accident or design?", "Emotion?", "Person or creature?",
        "Amusing?", "Common?"]   # 'Gender?' exists in the metadata but is not used anywhere in this project
# Automatic object-category labels (CLIP ViT-L/14 zero-shot on the full image). Unverified; for gallery
# composition statistics only.
CATEGORIES = {
    "building": "a photo of a building, house facade, window, door or wall",
    "vehicle": "a photo of a car, truck, bus, train, bicycle or other vehicle",
    "appliance/electronics": "a photo of an appliance, electrical outlet, machine, gadget or electronic device",
    "household object": "a photo of a household object, furniture, tool, container, cup or utensil",
    "clothing/accessory": "a photo of clothing, a bag, a backpack, shoes or an accessory",
    "food": "a photo of food, fruit, vegetables, a meal or a drink",
    "natural": "a photo of nature: a tree, rock, cloud, plant, wood, ground or landscape",
    "art/drawing/toy": "a drawing, cartoon, sculpture, toy, sign or decorative art object",
    "infrastructure/outdoor": "a photo of a street, sign, pipe, manhole, bridge or outdoor structure",
}


def phash(img, hash_size=8, highfreq=4):
    g = np.asarray(img.convert("L").resize((hash_size * highfreq,) * 2, Image.LANCZOS), dtype=np.float64)
    d = dctn(g, norm="ortho")[:hash_size, :hash_size]
    bits = (d > np.median(d)).ravel()
    return np.packbits(bits)  # 8 bytes


def white_pad_fraction(img):
    a = np.asarray(img.convert("L"))
    rows = (a >= 250).all(1).mean()
    cols = (a >= 250).all(0).mean()
    return float(max(rows, cols))


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--device", default="auto")
    args = p.parse_args()
    set_seed(0)
    dev = get_device(args.device)
    OUT.mkdir(parents=True, exist_ok=True)
    FIGURES.mkdir(parents=True, exist_ok=True)
    MANIFEST.mkdir(parents=True, exist_ok=True)
    write_run_info(OUT, {"name": "audit_dataset", "seed": 0, "categories": CATEGORIES})

    zip_path = FIT_DIR.parent / "FacesInThings.zip"
    zip_sha = hashlib.sha256(zip_path.read_bytes()).hexdigest() if zip_path.exists() else None
    meta = pd.read_csv(FIT_DIR / "metadata.csv")
    on_disk = sorted(p.name for p in (FIT_DIR / "images").glob("*.jpg"))
    unannotated = sorted(set(on_disk) - set(meta.file))
    missing = sorted(set(meta.file) - set(on_disk))

    rows = []
    for r in meta.itertuples(index=False):
        boxes = json.loads(r.boxes)
        prim = json.loads(r.is_primary.lower()) if isinstance(r.is_primary, str) else []
        k = prim.index(True) if True in prim else 0
        img = Image.open(FIT_DIR / "images" / r.file)
        W, H = img.size
        b = boxes[k] if boxes else None
        rows.append({"file": r.file, "url": r.url, "box": json.dumps(b), "n_boxes": len(boxes),
                     "primary_index": k, "img_w": W, "img_h": H,
                     "box_area_frac": (b[2] * b[3] / (W * H)) if b else np.nan,
                     "box_aspect_w_over_h": (b[2] / b[3]) if b else np.nan,
                     "fit_flags": r.Flags if isinstance(r.Flags, str) else "", "fit_train": r.train, "fit_split": r.split,
                     "phash": phash(img).tobytes().hex(), "white_pad_frac": white_pad_fraction(img)})
    df = pd.DataFrame(rows)
    # attribute columns: copy directly (namedtuple field names are mangled for columns with spaces/?)
    for a in ATTR:
        df[a] = meta[a].values

    # near-duplicates (pHash Hamming <= 6) over all annotated images, exact pairwise
    H = np.array([int(h, 16) for h in df.phash], dtype=np.uint64)
    D = np.bitwise_count(H[:, None] ^ H[None, :]).astype(np.uint8)  # (N, N) Hamming distances, 1 byte each
    iu = np.triu_indices(len(df), 1)
    close = D[iu] <= 6
    pairs = pd.DataFrame({"a": df.file.values[iu[0][close]], "b": df.file.values[iu[1][close]],
                          "hamming": D[iu][close]})
    pairs.to_csv(OUT / "near_duplicates.csv", index=False)
    dup_secondary = set(pairs.b)  # keep the first of each pair

    # automatic categories (CLIP zero-shot on full images)
    deep = Deep(dev)
    model = deep.clip()
    import open_clip
    tok = open_clip.get_tokenizer("ViT-L-14-quickgelu")
    with torch.no_grad():
        T = l2n(model.encode_text(tok(list(CATEGORIES.values())).to(dev)).float().cpu().numpy())
    E = []
    for s in range(0, len(df), 64):
        E.append(clip_embed(deep, [crop_face(Image.open(FIT_DIR / "images" / f).convert("RGB"), None, "full")
                                   for f in df.file[s:s + 64]]))
    E = np.concatenate(E)
    P = torch.softmax(torch.from_numpy(E @ T.T) * 100, 1).numpy()
    names = list(CATEGORIES)
    df["clip_category"] = [names[i] for i in P.argmax(1)]
    df["clip_category_p"] = P.max(1)

    df["near_dup_of_earlier"] = df.file.isin(dup_secondary)
    df["in_gallery"] = (df["Is there a face?"].isin(["Yes", "Several"]) & df.box.ne("null")
                        & ~df.fit_flags.str.contains("NSFW") & ~df.fit_flags.str.contains("Duplicate") & ~df.near_dup_of_earlier)
    df.to_csv(MANIFEST / "fit_gallery.csv", index=False)

    # ---------------- summaries
    summ = {"archive_sha256": zip_sha, "images_on_disk": len(on_disk), "metadata_rows": len(meta),
            "images_without_metadata": len(unannotated), "metadata_rows_without_image": len(missing),
            "total_face_boxes": int(df.n_boxes.sum()), "images_multi_box": int((df.n_boxes > 1).sum()),
            "image_size_counts": (df.img_w.astype(str) + "x" + df.img_h.astype(str)).value_counts().to_dict(),
            "near_duplicate_pairs": int(len(pairs)), "flag_counts": df.fit_flags.value_counts().to_dict(),
            "in_gallery": int(df.in_gallery.sum()),
            "excluded": {"no_face_or_missing": int((~df["Is there a face?"].isin(["Yes", "Several"])).sum()),
                         "nsfw": int(df.fit_flags.str.contains("NSFW").sum()),
                         "duplicate_flag": int(df.fit_flags.str.contains("Duplicate").sum()),
                         "near_duplicate": int(df.near_dup_of_earlier.sum())},
            "box_area_frac_quantiles": df.box_area_frac.quantile([0.05, 0.25, 0.5, 0.75, 0.95]).round(4).to_dict(),
            "white_pad_frac_quantiles": df.white_pad_frac.quantile([0.25, 0.5, 0.75, 0.95]).round(3).to_dict(),
            "frac_images_with_white_padding_gt_5pct": float((df.white_pad_frac > 0.05).mean())}
    for a in ATTR + ["clip_category"]:
        summ[f"dist::{a}"] = df[a].fillna("NA").value_counts().to_dict()
    (OUT / "summary.json").write_text(json.dumps(summ, indent=2, default=int))
    (OUT / "unannotated_images.txt").write_text("\n".join(unannotated))
    g = df[df.in_gallery]
    for a in ["Emotion?", "Amusing?", "Accident or design?", "Hard to spot?"]:
        pd.crosstab(g["clip_category"], g[a], margins=True).to_csv(OUT / f"category_x_{a.strip('?').replace(' ', '_').lower()}.csv")
    pd.crosstab(g["Emotion?"], g["Amusing?"], margins=True).to_csv(OUT / "emotion_x_amusing.csv")

    # ---------------- contact sheets
    rng = np.random.default_rng(0)

    def cell(r, crop=False):
        im = Image.open(FIT_DIR / "images" / r.file).convert("RGB")
        b = json.loads(r.box)
        im = crop_face(im, b, "ctx") if crop else draw_box(im, b, width=4)
        return im, [f"{r['Emotion?']} | amusing: {r['Amusing?']}",
                    f"{r['Accident or design?']}, {r['Hard to spot?']} | {r.clip_category}"]

    def sheet(sub, name, title, n=48, ncol=8, crop=False):
        sub = sub.iloc[rng.permutation(len(sub))[:n]]
        tile([cell(r, crop) for _, r in sub.iterrows()], ncol, 220, title=title).save(FIGURES / name, quality=88)

    sheet(g, "audit_random.jpg", f"Faces in Things: 48 random gallery images (of {len(g)}), primary face box in red")
    sheet(g[g["Amusing?"] == "Yes"], "audit_amusing_yes.jpg", "Annotated 'Amusing? = Yes' (random 48)")
    sheet(g[(g["Hard to spot?"] == "Easy") & (g["Accident or design?"] == "Accident") & (g["Common?"] != "Common")],
          "audit_strong_accidental.jpg", "Strong accidental faces: Easy to spot, Accident, not 'Common' (random 48)")
    sheet(g[g["Hard to spot?"] == "Hard"], "audit_weak_hard.jpg", "Weak faces: 'Hard to spot' (random 48)")
    sheet(g, "audit_face_crops.jpg", "Face crops used for retrieval (square context crop, 1.2 x box)", crop=True)
    cells = []
    for c in names:
        sub = g[g.clip_category == c]
        for _, r in sub.iloc[rng.permutation(len(sub))[:6]].iterrows():
            im, caps = cell(r)
            cells.append((im, [f"{c} ({len(sub)})", caps[0]]))
    tile(cells, 6, 200, title="Automatic CLIP object categories (6 random per category, count in brackets)").save(
        FIGURES / "audit_categories.jpg", quality=88)
    emo = []
    for e in ["Neutral", "Happy", "Surprised", "Scared", "Angry", "Sad"]:
        sub = g[g["Emotion?"] == e]
        for _, r in sub.iloc[rng.permutation(len(sub))[:6]].iterrows():
            im, caps = cell(r, crop=True)
            emo.append((im, [f"{e} ({len(sub)})", caps[0].split("|")[1]]))
    tile(emo, 6, 200, title="Annotated emotion (face crops, 6 random per class)").save(FIGURES / "audit_emotions.jpg", quality=88)
    print(json.dumps({k: v for k, v in summ.items() if not k.startswith("dist::")}, indent=1, default=int))
    for a in ATTR + ["clip_category"]:
        print(a, summ[f"dist::{a}"])


if __name__ == "__main__":
    main()
