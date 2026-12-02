"""Synthetic test sequences with exact ground-truth masks.

Textured objects (fruit-like ellipse, curved "banana", low-texture "mug") move over a textured desk with
rotation, scale change (approaching the camera), a skin-coloured occluder ("hand") sweeping across them,
global illumination changes and sensor noise. Used by the evaluation harness and the unit tests.

    python -m eval.synth_sequence --out eval/data/synth --frames 150
"""

from __future__ import annotations

import argparse
import json
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np


def _noise_texture(h: int, w: int, rng: np.random.Generator, scale: int = 8, octaves: int = 4) -> np.ndarray:
    out = np.zeros((h, w), np.float32)
    amp, tot = 1.0, 0.0
    for o in range(octaves):
        s = max(2, scale * (2 ** o))
        small = rng.random((max(2, h // s), max(2, w // s))).astype(np.float32)
        out += amp * cv2.resize(small, (w, h), interpolation=cv2.INTER_CUBIC)
        tot += amp
        amp *= 0.5
    return out / tot


def make_desk(h: int, w: int, rng: np.random.Generator) -> np.ndarray:
    n = _noise_texture(h, w, rng, scale=6)
    grain = (np.sin(np.linspace(0, 60, w))[None, :] * 0.5 + 0.5) * 0.15
    base = np.array([70, 105, 140], np.float32)  # warm wood, BGR
    img = base[None, None] * (0.75 + 0.5 * n[..., None]) + grain[..., None] * 60
    # a few desk details (paper, cable)
    cv2.rectangle(img, (int(w * 0.72), int(h * 0.1)), (int(w * 0.95), int(h * 0.42)), (215, 220, 225), -1)
    cv2.line(img, (0, int(h * 0.85)), (w, int(h * 0.7)), (30, 30, 30), 4)
    # vignette lighting
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    vig = 1.0 - 0.35 * (((xx - w / 2) / w) ** 2 + ((yy - h / 2) / h) ** 2) * 2
    return np.clip(img * vig[..., None], 0, 255).astype(np.uint8)


@dataclass
class SynthObject:
    name: str
    sprite: np.ndarray  # BGR
    alpha: np.ndarray  # float 0..1
    path: callable  # t -> (cx, cy, angle_deg, scale)


def _shaded(alpha: np.ndarray, color: tuple[int, int, int], tex: np.ndarray, tex_amount: float) -> np.ndarray:
    h, w = alpha.shape
    dist = cv2.distanceTransform((alpha > 0.5).astype(np.uint8), cv2.DIST_L2, 5)
    dist = dist / max(dist.max(), 1)
    shade = 0.55 + 0.45 * np.sqrt(dist)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    spec = np.exp(-(((xx - w * 0.35) / (w * 0.12)) ** 2 + ((yy - h * 0.3) / (h * 0.12)) ** 2)) * 0.5
    c = np.array(color, np.float32)[None, None]
    img = c * shade[..., None] * (1 - tex_amount + tex_amount * 1.6 * tex[..., None]) + spec[..., None] * 255
    return np.clip(img, 0, 255).astype(np.uint8)


def make_objects(h: int, w: int, n_frames: int, rng: np.random.Generator) -> list[SynthObject]:
    objs = []
    # apple: red textured disc
    s = 90
    a = np.zeros((s, s), np.float32)
    cv2.ellipse(a, (s // 2, s // 2 + 3), (40, 37), 0, 0, 360, 1.0, -1)
    cv2.rectangle(a, (s // 2 - 2, 2), (s // 2 + 2, 14), 1.0, -1)
    a = cv2.GaussianBlur(a, (3, 3), 0)
    objs.append(SynthObject("apple", _shaded(a, (40, 40, 200), _noise_texture(s, s, rng, 3), 0.45), a,
                            lambda t: (w * (0.2 + 0.55 * t), h * (0.5 - 0.12 * np.sin(np.pi * t)),
                                       25 * np.sin(2 * np.pi * t), 1.0 + 0.35 * t)))
    # banana: curved yellow arc
    bw, bh = 150, 80
    b = np.zeros((bh, bw), np.float32)
    cv2.ellipse(b, (bw // 2, -30), (68, 95), 0, 20, 160, 1.0, 22)
    b = cv2.GaussianBlur(b, (3, 3), 0)
    objs.append(SynthObject("banana", _shaded(b, (40, 210, 235), _noise_texture(bh, bw, rng, 2), 0.35), b,
                            lambda t: (w * (0.7 - 0.25 * t), h * (0.62 + 0.08 * np.cos(3 * np.pi * t)),
                                       -40 * t, 1.0 - 0.15 * t)))
    # mug: low-texture white cylinder with handle (stress test for LK)
    mw, mh = 90, 100
    m = np.zeros((mh, mw), np.float32)
    cv2.rectangle(m, (8, 8), (66, 96), 1.0, -1)
    cv2.ellipse(m, (66, 50), (18, 22), 0, -90, 90, 1.0, 8)
    m = cv2.GaussianBlur(m, (3, 3), 0)
    objs.append(SynthObject("cup", _shaded(m, (225, 225, 230), _noise_texture(mh, mw, rng, 4), 0.06), m,
                            lambda t: (w * 0.45, h * (0.3 + 0.12 * t), 0.0, 1.0)))
    return [objs[2], objs[0], objs[1]]  # cup is drawn first: the apple passes in front of it


def _place(sprite: np.ndarray, alpha: np.ndarray, cx: float, cy: float, ang: float, sc: float, h: int, w: int):
    sh, sw = alpha.shape
    M = cv2.getRotationMatrix2D((sw / 2, sh / 2), ang, sc)
    M[0, 2] += cx - sw / 2
    M[1, 2] += cy - sh / 2
    spr = cv2.warpAffine(sprite, M, (w, h), flags=cv2.INTER_LINEAR, borderValue=0)
    al = cv2.warpAffine(alpha, M, (w, h), flags=cv2.INTER_LINEAR, borderValue=0)
    return spr, al


def make_hand(h: int, w: int) -> tuple[np.ndarray, np.ndarray]:
    a = np.zeros((h, w), np.float32)
    cx, cy = w // 2, h // 2
    cv2.ellipse(a, (cx, cy), (45, 55), 0, 0, 360, 1.0, -1)
    for i, dx in enumerate((-30, -10, 10, 30)):
        cv2.ellipse(a, (cx + dx, cy - 60), (9, 35), 0, 0, 360, 1.0, -1)
    cv2.rectangle(a, (cx - 35, cy + 20), (cx + 35, h), 1.0, -1)
    cv2.line(a, (cx - 30, cy + 35), (cx - 52, cy - 18), 1.0, 16)
    a = cv2.GaussianBlur(a, (5, 5), 0)
    skin = np.zeros((h, w, 3), np.uint8)
    skin[:] = (120, 150, 205)
    # MediaPipe-style 21 landmarks: wrist, thumb(1-4), index(5-8), middle(9-12), ring(13-16), pinky(17-20)
    lm = [(cx, cy + 50), (cx - 30, cy + 35), (cx - 40, cy + 17), (cx - 46, cy), (cx - 51, cy - 16)]
    for dx in (-30, -10, 10, 30):
        lm += [(cx + dx, cy - 30), (cx + dx, cy - 52), (cx + dx, cy - 72), (cx + dx, cy - 92)]
    return skin, a, np.array(lm, np.float32)


def generate(n_frames: int = 150, w: int = 640, h: int = 360, seed: int = 0, occlude: bool = True,
             lighting: bool = True):
    """Yields (frame_bgr, {name: gt_mask_uint8}, hand_alpha, hand_landmarks_normalized)."""
    rng = np.random.default_rng(seed)
    desk = make_desk(h, w, rng)
    objs = make_objects(h, w, n_frames, rng)
    hand_rgb, hand_a, hand_lm = make_hand(h, w)
    for f in range(n_frames):
        t = f / max(n_frames - 1, 1)
        img = desk.astype(np.float32)
        gts = {}
        for o in objs:
            cx, cy, ang, sc = o.path(t)
            spr, al = _place(o.sprite, o.alpha, cx, cy, ang, sc, h, w)
            # soft contact shadow
            sh = cv2.GaussianBlur(al, (0, 0), 6)
            sh = np.roll(sh, (6, 4), axis=(0, 1))
            img *= (1 - 0.35 * sh[..., None])
            img = img * (1 - al[..., None]) + spr.astype(np.float32) * al[..., None]
            for k in gts:  # objects drawn later occlude earlier ones: GT = visible pixels
                gts[k] = (gts[k] * (al < 0.5)).astype(np.uint8)
            gts[o.name] = (al > 0.5).astype(np.uint8)
        hand_alpha = np.zeros((h, w), np.float32)
        hands: list[list[list[float]]] = []
        if occlude and 0.3 < t < 0.7:
            # hand sweeps from the bottom right across the apple / banana
            u = (t - 0.3) / 0.4
            M = np.float32([[1, 0, w * (0.5 - 0.35 * u) - w / 2 + 40], [0, 1, h * (0.75 - 0.2 * np.sin(np.pi * u)) - h / 2 + 60]])
            hand_alpha = cv2.warpAffine(hand_a, M, (w, h), borderValue=0)
            hrgb = cv2.warpAffine(hand_rgb, M, (w, h), borderValue=0).astype(np.float32)
            img = img * (1 - hand_alpha[..., None]) + hrgb * hand_alpha[..., None]
            lm = hand_lm + M[:, 2]
            hands = [[[float(x / w), float(y / h), 0.0] for x, y in lm]]
            for k in gts:
                gts[k] = (gts[k] * (hand_alpha < 0.5)).astype(np.uint8)
        if lighting:
            img *= 0.85 + 0.15 * np.cos(2 * np.pi * t * 1.5)
        img += rng.normal(0, 3.0, img.shape)
        yield np.clip(img, 0, 255).astype(np.uint8), gts, hand_alpha, hands


def write_sequence(out: Path, n_frames: int = 150, **kw) -> None:
    out.mkdir(parents=True, exist_ok=True)
    (out / "frames").mkdir(exist_ok=True)
    (out / "masks").mkdir(exist_ok=True)
    names: list[str] = []
    writer = None
    for i, (img, gts, _, _) in enumerate(generate(n_frames, **kw)):
        cv2.imwrite(str(out / "frames" / f"{i:05d}.jpg"), img, [cv2.IMWRITE_JPEG_QUALITY, 92])
        for k, m in gts.items():
            cv2.imwrite(str(out / "masks" / f"{i:05d}_{k}.png"), m * 255)
        names = list(gts)
        if writer is None:
            writer = cv2.VideoWriter(str(out / "sequence.mp4"), cv2.VideoWriter_fourcc(*"mp4v"), 30,
                                     (img.shape[1], img.shape[0]))
        writer.write(img)
    if writer:
        writer.release()
    (out / "meta.json").write_text(json.dumps({"frames": n_frames, "objects": names}))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="eval/data/synth")
    ap.add_argument("--frames", type=int, default=150)
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()
    write_sequence(Path(a.out), a.frames, seed=a.seed)
    print("wrote", a.out)
