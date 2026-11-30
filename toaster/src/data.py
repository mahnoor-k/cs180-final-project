"""Gallery (Faces in Things) and query (human face) loading + aspect-preserving face crops.

Crop conventions (all keep the true aspect ratio of the face; nothing is stretched):
  ctx        square crop centred on the face box, side = scale * max(w, h); out-of-image area filled grey
  letterbox  exactly the face box (scaled by `scale` about its centre), padded with grey to a square
  full       the whole image, letterboxed to a square
Boxes are [x, y, w, h] in pixel coordinates of the stored image.
"""

import json

import numpy as np
import pandas as pd
from PIL import Image

from .utils import FIT_DIR, MANIFEST

GREY = (128, 128, 128)


def load_gallery(only_in_gallery=True):
    """Gallery manifest (one row per image, primary face box). See scripts/audit_dataset.py."""
    df = pd.read_csv(MANIFEST / "fit_gallery.csv")
    df["box"] = df["box"].apply(json.loads)
    if only_in_gallery:
        df = df[df.in_gallery].reset_index(drop=True)
    return df


def load_queries():
    df = pd.read_csv(MANIFEST / "queries.csv")
    df["box"] = df["box"].apply(json.loads)
    df["landmarks5"] = df["landmarks5"].apply(json.loads)
    return df


def gallery_image(file):
    return Image.open(FIT_DIR / "images" / file).convert("RGB")


def _paste_square(img, x0, y0, side):
    """Crop the square [x0, x0+side) x [y0, y0+side) from img, grey outside the image."""
    side = int(round(side))
    x0, y0 = int(round(x0)), int(round(y0))
    out = Image.new("RGB", (side, side), GREY)
    W, H = img.size
    l, t, r, b = max(x0, 0), max(y0, 0), min(x0 + side, W), min(y0 + side, H)
    if r > l and b > t:
        out.paste(img.crop((l, t, r, b)), (l - x0, t - y0))
    return out


def crop_face(img, box, mode="ctx", scale=1.2):
    if mode == "full":
        W, H = img.size
        s = max(W, H)
        return _paste_square(img, (W - s) / 2, (H - s) / 2, s)
    x, y, w, h = box
    cx, cy = x + w / 2, y + h / 2
    if mode == "ctx":
        s = scale * max(w, h)
        return _paste_square(img, cx - s / 2, cy - s / 2, s)
    if mode == "letterbox":
        w2, h2 = scale * w, scale * h
        face = _paste_square(img, cx - w2 / 2, cy - h2 / 2, max(w2, h2))  # square, then grey out the margins
        s = face.size[0]
        a = np.asarray(face).copy()
        mx, my = int(round((s - w2) / 2)), int(round((s - h2) / 2))
        if mx > 0:
            a[:, :mx], a[:, s - mx:] = GREY, GREY
        if my > 0:
            a[:my], a[s - my:] = GREY, GREY
        return Image.fromarray(a)
    if mode == "full":
        W, H = img.size
        s = max(W, H)
        return _paste_square(img, (W - s) / 2, (H - s) / 2, s)
    raise ValueError(mode)


def box_in_crop(box, img_size, mode="ctx", scale=1.2):
    """Face box [x, y, w, h] expressed in the coordinates of the square crop (crop side = 1)."""
    x, y, w, h = box
    cx, cy = x + w / 2, y + h / 2
    if mode in ("ctx", "letterbox"):
        s = scale * max(w, h)
        return [(x - (cx - s / 2)) / s, (y - (cy - s / 2)) / s, w / s, h / s]
    W, H = img_size
    s = max(W, H)
    return [(x - (W - s) / 2) / s, (y - (H - s) / 2) / s, w / s, h / s]
