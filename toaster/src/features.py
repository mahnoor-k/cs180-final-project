"""Frozen feature extractors. Every extractor maps a list of square PIL crops to an (N, D) float32 array of
L2-normalised descriptors, so retrieval is cosine similarity (= 1 - d^2/2 for unit vectors).

Spatial descriptors are normalised per cell, then globally, so each cell contributes equally.
Classical descriptors work on grayscale; deep descriptors on RGB (or grayscale replicated to 3 channels).
"""

import os

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image

from .utils import SHARED_CACHE

os.environ.setdefault("HF_HOME", str(SHARED_CACHE / "hf"))
os.environ.setdefault("TORCH_HOME", str(SHARED_CACHE / "torch"))

GRID = 4  # spatial pooling grid (4 x 4 cells) for all "spatial" descriptors


def l2n(x, axis=-1, eps=1e-8):
    return x / (np.linalg.norm(x, axis=axis, keepdims=True) + eps)


def gray(img, n):
    return np.asarray(img.convert("L").resize((n, n), Image.BOX), dtype=np.float32) / 255.0


def grid_pool(fmap, g=GRID):
    """fmap (B, C, H, W) torch -> (B, g*g, C) adaptive average pooled cells."""
    return F.adaptive_avg_pool2d(fmap, g).flatten(2).transpose(1, 2)


def cellnorm(cells):
    """(B, cells, C) -> (B, cells*C), per-cell then global L2 normalisation."""
    return l2n(l2n(cells, -1).reshape(cells.shape[0], -1))


# ---------------------------------------------------------------- classical
def pixels(imgs, n=32):
    X = np.stack([gray(im, n).ravel() for im in imgs])
    X = X - X.mean(1, keepdims=True)  # zero mean, unit norm -> cosine = normalised cross-correlation
    return l2n(X)


def _grad(g):
    gy, gx = np.gradient(g)
    return np.hypot(gx, gy), np.mod(np.arctan2(gy, gx), np.pi)  # unsigned orientation in [0, pi)


def hog(imgs, n=128, cell=16):
    from skimage.feature import hog as skhog
    X = np.stack([skhog(gray(im, n), orientations=9, pixels_per_cell=(cell, cell), cells_per_block=(2, 2),
                        block_norm="L2-Hys", feature_vector=True) for im in imgs])
    return l2n(X)


def edge_pyramid(imgs, n=128, bins=8, levels=(1, 2, 4)):
    """Magnitude-weighted orientation histograms on a spatial pyramid; levels=(1,) is the global descriptor."""
    out = []
    for im in imgs:
        mag, ori = _grad(gray(im, n))
        b = np.minimum((ori / np.pi * bins).astype(int), bins - 1)
        feats = []
        for L in levels:
            c = n // L
            h = np.zeros((L, L, bins), np.float32)
            for i in range(L):
                for j in range(L):
                    sl = (slice(i * c, (i + 1) * c), slice(j * c, (j + 1) * c))
                    h[i, j] = np.bincount(b[sl].ravel(), weights=mag[sl].ravel(), minlength=bins)
            feats.append(l2n(l2n(h.reshape(-1, bins)).ravel()))  # each level weighted equally
        out.append(np.concatenate(feats))
    return l2n(np.stack(out))


def gabor(imgs, n=128, wavelengths=(4, 8, 16, 32), n_orient=8, device="cpu", g=GRID):
    """Multiscale Gabor energy pooled on a g x g grid: (scales*orient*g*g), per-scale normalised."""
    ks = []
    for lam in wavelengths:
        sigma = 0.56 * lam
        r = int(np.ceil(3 * sigma))
        yy, xx = np.mgrid[-r:r + 1, -r:r + 1].astype(np.float32)
        for k in range(n_orient):
            th = np.pi * k / n_orient
            xr = xx * np.cos(th) + yy * np.sin(th)
            env = np.exp(-(xx ** 2 + yy ** 2) / (2 * sigma ** 2))
            ks.append((lam, env * np.cos(2 * np.pi * xr / lam), env * np.sin(2 * np.pi * xr / lam)))
    x = torch.from_numpy(np.stack([gray(im, n) for im in imgs]))[:, None].to(device)
    x = x - x.mean((2, 3), keepdim=True)
    per_scale = []
    for lam in wavelengths:
        sub = [k for k in ks if k[0] == lam]
        kc = torch.from_numpy(np.stack([k[1] - k[1].mean() for k in sub])).float()[:, None].to(device)
        ksn = torch.from_numpy(np.stack([k[2] for k in sub])).float()[:, None].to(device)
        p = kc.shape[-1] // 2
        xp = F.pad(x, (p, p, p, p), mode="reflect")
        e = torch.sqrt(F.conv2d(xp, kc) ** 2 + F.conv2d(xp, ksn) ** 2)  # (B, orient, n, n)
        per_scale.append(l2n(grid_pool(e, g).reshape(len(imgs), -1).cpu().numpy()))
    return l2n(np.concatenate(per_scale, 1))


# ---------------------------------------------------------------- deep
class Deep:
    """Lazy holder for CLIP ViT-L/14 (OpenAI), DINOv2 ViT-B/14 and VGG-19 (ImageNet)."""

    def __init__(self, device):
        self.device = device
        self._m = {}

    def clip(self):
        if "clip" not in self._m:
            import open_clip
            m = open_clip.create_model("ViT-L-14-quickgelu", pretrained="openai", cache_dir=str(SHARED_CACHE / "open_clip"))
            self._m["clip"] = m.eval().to(self.device).requires_grad_(False)
        return self._m["clip"]

    def dino(self):
        if "dino" not in self._m:
            import timm
            m = timm.create_model("vit_base_patch14_dinov2.lvd142m", pretrained=True, img_size=224)
            self._m["dino"] = m.eval().to(self.device).requires_grad_(False)
        return self._m["dino"]

    def vgg(self):
        if "vgg" not in self._m:
            import torchvision
            m = torchvision.models.vgg19(weights=torchvision.models.VGG19_Weights.IMAGENET1K_V1).features
            self._m["vgg"] = m.eval().to(self.device).requires_grad_(False)
        return self._m["vgg"]


CLIP_MEAN, CLIP_STD = (0.48145466, 0.4578275, 0.40821073), (0.26862954, 0.26130258, 0.27577711)
IMNET_MEAN, IMNET_STD = (0.485, 0.456, 0.406), (0.229, 0.224, 0.225)


def to_batch(imgs, size, mean, std, device, grayscale=False):
    a = []
    for im in imgs:
        im = im.convert("L").convert("RGB") if grayscale else im
        a.append(np.asarray(im.resize((size, size), Image.BICUBIC), dtype=np.float32) / 255.0)
    x = torch.from_numpy(np.stack(a)).permute(0, 3, 1, 2).to(device)
    return (x - torch.tensor(mean, device=device)[:, None, None]) / torch.tensor(std, device=device)[:, None, None]


@torch.no_grad()
def clip_embed(deep, imgs, grayscale=False):
    x = to_batch(imgs, 224, CLIP_MEAN, CLIP_STD, deep.device, grayscale)
    return l2n(deep.clip().encode_image(x).float().cpu().numpy())


@torch.no_grad()
def dino_feats(deep, imgs, grayscale=False, mid_block=7):
    """Returns dict of DINOv2 ViT-B/14 descriptors at 224 px (16 x 16 patches)."""
    m = deep.dino()
    x = to_batch(imgs, 224, IMNET_MEAN, IMNET_STD, deep.device, grayscale)
    store = {}
    h = m.blocks[mid_block].register_forward_hook(lambda mod, i, o: store.__setitem__("mid", o))
    tok = m.forward_features(x)  # (B, 1 + 256, 768) after final norm (no register tokens in this model)
    h.remove()
    B = x.shape[0]
    cls, pt = tok[:, 0], tok[:, 1:]
    side = int(round(pt.shape[1] ** 0.5))
    fmap = pt.transpose(1, 2).reshape(B, -1, side, side)
    mid = store["mid"][:, 1:].transpose(1, 2).reshape(B, -1, side, side)
    return {"dino_cls": l2n(cls.float().cpu().numpy()),
            "dino_mean": l2n(pt.mean(1).float().cpu().numpy()),
            "dino_spatial": cellnorm(grid_pool(fmap).float().cpu().numpy()),
            f"dino_b{mid_block}_spatial": cellnorm(grid_pool(mid).float().cpu().numpy())}


VGG_RELU = {"relu1_1": 1, "relu2_1": 6, "relu3_1": 11, "relu4_1": 20, "relu5_1": 29}


@torch.no_grad()
def vgg_feats(deep, imgs, grayscale=False):
    m = deep.vgg()
    x = to_batch(imgs, 224, IMNET_MEAN, IMNET_STD, deep.device, grayscale)
    acts = {}
    inv = {v: k for k, v in VGG_RELU.items()}
    for i, layer in enumerate(m):
        x = layer(x)
        if i in inv:
            acts[inv[i]] = x
        if i >= 29:
            break
    out = {"vgg_r4_gap": l2n(acts["relu4_1"].mean((2, 3)).cpu().numpy()),
           "vgg_r5_gap": l2n(acts["relu5_1"].mean((2, 3)).cpu().numpy()),
           "vgg_r4_spatial": cellnorm(grid_pool(acts["relu4_1"]).cpu().numpy()),
           "vgg_r5_spatial": cellnorm(grid_pool(acts["relu5_1"]).cpu().numpy())}
    grams = []
    for name in ["relu1_1", "relu2_1", "relu3_1"]:  # relu4/5 Grams omitted: 131k+ dims each per image
        f = acts[name].flatten(2)
        G = f @ f.transpose(1, 2) / f.shape[2]
        iu = torch.triu_indices(G.shape[1], G.shape[1])
        grams.append(l2n(G[:, iu[0], iu[1]].cpu().numpy()))
    out["vgg_gram_r1-3"] = l2n(np.concatenate(grams, 1))
    return out
