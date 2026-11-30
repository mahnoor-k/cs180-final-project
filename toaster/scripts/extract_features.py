"""Extract and cache all frozen descriptors for the gallery and the queries.

Variants (crop mode x color):
  ctx_rgb       main setting, all descriptors
  ctx_gray      deep descriptors on grayscale (CLIP, DINO)      -- color ablation
  letterbox_rgb CLIP, DINO, HOG, pixels                         -- context ablation
  full_rgb      CLIP, DINO, HOG, pixels                         -- face crop vs full image
Plus Baseline H (RetinaFace SSH features pooled over the face box, full image input; MobileNet0.25 and
ResNet50 WIDER FACE checkpoints).

Cache: CACHE_DIR/features/<set>/<variant>/<descriptor>.npy (float32 unless noted), ids.txt per set.
Usage: python scripts/extract_features.py [--sets gallery queries] [--device cuda]
"""

import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import numpy as np
import pandas as pd
import torch
from PIL import Image

from src import features as FT
from src.data import crop_face, load_gallery, load_queries
from src.retinaface import box_pooled_features, load_retinaface
from src.utils import CACHE_DIR, DATA_DIR, FIT_DIR, MANIFEST, SHARED_CACHE, get_device, set_seed, write_run_info

VARIANTS = {
    "ctx_rgb": ("ctx", False, ["pix16", "pix32", "pix64", "hog", "edge_global", "edge_pyr", "gabor", "clip", "dino", "vgg"]),
    "ctx_gray": ("ctx", True, ["clip", "dino"]),
    "letterbox_rgb": ("letterbox", False, ["pix32", "hog", "clip", "dino"]),
    "full_rgb": ("full", False, ["pix32", "hog", "clip", "dino"]),
}


def items(set_name):
    if set_name == "gallery":
        g = load_gallery()
        return list(g.file), [FIT_DIR / "images" / f for f in g.file], list(g.box)
    if set_name == "humanref":
        r = pd.read_csv(MANIFEST / "human_ref.csv")
        return list(r.ref_id), [DATA_DIR / p for p in r.path], [json.loads(b) for b in r.box]
    q = load_queries()
    return list(q.query_id), [DATA_DIR / p for p in q.path], list(q.box)


def run_variant(deep, paths, boxes, mode, grayscale, descs, dev, batch=64):
    out = {}
    for s in range(0, len(paths), batch):
        crops = [crop_face(Image.open(p).convert("RGB"), b, mode) for p, b in zip(paths[s:s + batch], boxes[s:s + batch])]
        res = {}
        for d in descs:
            if d.startswith("pix"):
                res[d] = FT.pixels(crops, int(d[3:]))
            elif d == "hog":
                res[d] = FT.hog(crops)
            elif d == "edge_global":
                res[d] = FT.edge_pyramid(crops, levels=(1,))
            elif d == "edge_pyr":
                res[d] = FT.edge_pyramid(crops, levels=(1, 2, 4))
            elif d == "gabor":
                res[d] = FT.gabor(crops, device=dev)
            elif d == "clip":
                res["clip"] = FT.clip_embed(deep, crops, grayscale)
            elif d == "dino":
                res.update(FT.dino_feats(deep, crops, grayscale))
            elif d == "vgg":
                res.update(FT.vgg_feats(deep, crops, grayscale))
        for k, v in res.items():
            out.setdefault(k, []).append(v.astype(np.float16 if k.startswith("vgg_gram") else np.float32))
    return {k: np.concatenate(v) for k, v in out.items()}


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--sets", nargs="*", default=["queries", "gallery"])
    p.add_argument("--variants", nargs="*", default=list(VARIANTS))
    p.add_argument("--device", default="auto")
    p.add_argument("--skip-retina", action="store_true", help="do not (re)compute Baseline H")
    args = p.parse_args()
    set_seed(0)
    dev = get_device(args.device)
    root = CACHE_DIR / "features"
    write_run_info(root, {"name": "extract_features", "variants": {k: [v[0], v[1], v[2]] for k, v in VARIANTS.items()},
                          "grid": FT.GRID, "models": {"clip": "open_clip ViT-L-14-quickgelu openai",
                                                      "dino": "timm vit_base_patch14_dinov2.lvd142m @224 (16x16 patches)",
                                                      "vgg": "torchvision vgg19 IMAGENET1K_V1",
                                                      "retinaface": "biubug6 WIDER FACE mobilenet0.25_Final / Resnet50_Final"}})
    deep = FT.Deep(dev)
    log = {}
    for set_name in args.sets:
        ids, paths, boxes = items(set_name)
        sd = root / set_name
        sd.mkdir(parents=True, exist_ok=True)
        (sd / "ids.txt").write_text("\n".join(ids))
        for v in args.variants:
            mode, grayscale, descs = VARIANTS[v]
            t0 = time.time()
            feats = run_variant(deep, paths, boxes, mode, grayscale, descs, dev)
            (sd / v).mkdir(exist_ok=True)
            for k, X in feats.items():
                np.save(sd / v / f"{k}.npy", X)
            log[f"{set_name}/{v}"] = {"seconds": round(time.time() - t0, 1), "dims": {k: int(X.shape[1]) for k, X in feats.items()}}
            print(set_name, v, log[f"{set_name}/{v}"]["seconds"], "s", flush=True)
        # Baseline H: RetinaFace SSH features pooled over the face box (full image input, max side 640)
        for net in ([] if args.skip_retina else ["mobilenet", "resnet50"]):
            t0 = time.time()
            m = load_retinaface(net, dev, SHARED_CACHE / "torch" / "retinaface")
            X = np.stack([box_pooled_features(m, Image.open(p).convert("RGB"), b).numpy() for p, b in zip(paths, boxes)])
            X = FT.l2n(X)
            (sd / "full_rgb").mkdir(exist_ok=True)
            np.save(sd / "full_rgb" / f"fit_retina_{net}.npy", X.astype(np.float32))
            log[f"{set_name}/fit_retina_{net}"] = {"seconds": round(time.time() - t0, 1), "dims": int(X.shape[1])}
            del m
            torch.cuda.empty_cache()
            print(set_name, net, log[f"{set_name}/fit_retina_{net}"]["seconds"], "s", flush=True)
    prev = json.loads((root / "extract_log.json").read_text()) if (root / "extract_log.json").exists() else {}
    (root / "extract_log.json").write_text(json.dumps({**prev, **log}, indent=2))


if __name__ == "__main__":
    main()
