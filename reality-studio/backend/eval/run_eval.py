"""Quantitative evaluation of the tracking pipeline (and compositing baselines) on synthetic GT sequences
or on user-annotated real recordings.

Tracking modes compared:
  perframe  - independent SAM segmentation every frame (prompted from the previous mask)
  flow      - optical-flow mask propagation only (LK similarity + DIS fallback), no foundation model
  flow+sam  - ours: propagation + guided-filter refinement + temporal smoothing + asynchronous SAM correction
              (SAM results arrive ``--sam-delay`` frames late, like in the live system)

Metrics per object/mode: mean IoU, IoU after occlusion (recovery), boundary F-score, temporal mask consistency
(IoU between consecutive predicted masks normalized by GT consistency), centroid jitter, latency per frame.

    python -m eval.run_eval --frames 150 --out eval/results
    python -m eval.run_eval --video my.mp4 --annotations ann/   (real sequence; masks named {frame:05d}_{name}.png)
"""

from __future__ import annotations

import argparse
import csv
import json
import time
from pathlib import Path

import cv2
import numpy as np

from app.vision import refine as R
from app.vision.segmenter import create_segmenter
from app.vision.tracker import MultiObjectTracker

from .synth_sequence import generate, make_desk


class DelayedSubmit:
    """Runs submitted jobs ``delay`` frames later, emulating asynchronous GPU inference deterministically."""

    def __init__(self, delay: int) -> None:
        self.delay = delay
        self.queue: list[tuple[int, callable]] = []
        self.frame = 0
        self.busy_until = -1
        self.sam_ms: list[float] = []

    def __call__(self, fn, key: str) -> None:
        if self.frame < self.busy_until:  # single GPU worker: drop while busy (like the dedupe in PriorityWorker)
            return False
        self.busy_until = self.frame + self.delay
        self.queue.append((self.frame + self.delay, fn))
        return True

    def tick(self, frame: int) -> None:
        self.frame = frame
        due = [j for j in self.queue if j[0] <= frame]
        self.queue = [j for j in self.queue if j[0] > frame]
        for _, fn in due:
            t = time.perf_counter()
            fn()
            self.sam_ms.append((time.perf_counter() - t) * 1000)


def _centroid(m: np.ndarray):
    M = cv2.moments(m, binaryImage=True)
    return None if M["m00"] == 0 else (M["m10"] / M["m00"], M["m01"] / M["m00"])


def run_mode(frames, gts, mode: str, segmenter, sam_delay: int, fps: float = 30.0, hands=None) -> list[dict]:
    sub = DelayedSubmit(sam_delay)
    tr = MultiObjectTracker(segmenter, submit_reseg=sub, reseg_interval=0.5, mode=mode)
    clock = {"t": 0.0}
    tr.clock = lambda: clock["t"]
    names = list(gts[0].keys())  # objects annotated on the first frame are initialised from a click
    ids: dict[str, int] = {}
    per = {n: {"iou": [], "bf": [], "tc": [], "gt_tc": [], "jit": [], "occ": [], "prev": None, "gprev": None,
               "cprev": None} for n in names}
    lat = []
    for i, (img, gt) in enumerate(zip(frames, gts)):
        clock["t"] = i / fps
        sub.tick(i)
        t0 = time.perf_counter()
        tr.step(i, img, hands[i] if hands else None)
        lat.append((time.perf_counter() - t0) * 1000)
        if i == 0:
            # initialise every object from a single click (interior point) through SAM, like the UI
            for n in names:
                p = R.interior_point(gt[n])
                from app.vision.segmenter import Prompt
                m, _ = segmenter.segment(img, Prompt(points=[p], labels=[1]))
                ids[n] = tr.register(i, m, n)
            continue
        objs = {o.id: o for o in tr.snapshot()}
        for n in names:
            if n not in gt:  # real recordings are only annotated on some frames
                continue
            o = objs.get(ids.get(n))
            pred = (o.visible if o.visible is not None else o.hard) if o is not None else np.zeros_like(gt[n])
            if tr.hand_mask is not None:  # what the renderer shows: amodal mask minus the hand layer
                pred = pred * (1 - tr.hand_mask)
            g = gt[n]
            d = per[n]
            occluded_gt = g.sum() < 0.8 * max(gts[0][n].sum() * 0.5, 1)
            if g.sum() > 50:
                d["iou"].append(R.iou(pred, g))
                d["bf"].append(R.boundary_f(pred, g))
                if d["gprev"] is not None and d["prev"] is not None:
                    d["tc"].append(R.iou(pred, d["prev"]))
                    d["gt_tc"].append(R.iou(g, d["gprev"]))
                c, cg = _centroid(pred), _centroid(g)
                if c and cg:
                    d["jit"].append(np.hypot(c[0] - cg[0], c[1] - cg[1]))
            d["occ"].append(occluded_gt)
            d["prev"], d["gprev"] = pred, g
    rows = []
    for n in names:
        d = per[n]
        iou = np.array(d["iou"])
        # recovery: IoU over the 30 frames following the end of the hand occlusion window (synthetic t in 0.3..0.7)
        nfr = len(frames)
        rec_lo, rec_hi = int(0.7 * nfr), min(nfr - 1, int(0.7 * nfr) + 30)
        rec_iou = float(np.mean(iou[max(0, rec_lo - 1):rec_hi - 1])) if len(iou) > rec_hi else float("nan")
        tc = np.array(d["tc"])
        gtc = np.array(d["gt_tc"])
        rows.append({
            "mode": mode, "object": n,
            "mean_iou": round(float(iou.mean()), 4) if len(iou) else float("nan"),
            "min_iou": round(float(iou.min()), 4) if len(iou) else float("nan"),
            "post_occlusion_iou": round(rec_iou, 4),
            "boundary_f": round(float(np.mean(d["bf"])), 4) if d["bf"] else float("nan"),
            "temporal_consistency": round(float(tc.mean()), 4) if len(tc) else float("nan"),
            "temporal_consistency_gt": round(float(gtc.mean()), 4) if len(gtc) else float("nan"),
            "flicker": round(float(np.mean(np.abs(tc - gtc))), 4) if len(tc) else float("nan"),
            "centroid_err_px": round(float(np.mean(d["jit"])), 2) if d["jit"] else float("nan"),
            "track_ms_mean": round(float(np.mean(lat)), 2),
            "track_ms_p95": round(float(np.percentile(lat, 95)), 2),
            "sam_ms_mean": round(float(np.mean(sub.sam_ms)), 1) if sub.sam_ms else 0.0,
            "sam_calls": len(sub.sam_ms),
        })
    return rows


def compositing_metrics(frames, gts) -> list[dict]:
    """Recolor and removal baselines vs. ours (CPU re-implementations of the shader math for measurement)."""
    rows = []
    img, gt = frames[len(frames) // 4], gts[len(frames) // 4]
    name = list(gt)[0]
    m = gt[name].astype(np.float32)
    target = np.array([1.0, 0.2, 0.1])  # BGR blue-ish
    f = img.astype(np.float32) / 255
    # naive overlay: 60% flat color blend
    naive = f * (1 - 0.6 * m[..., None]) + target * 0.6 * m[..., None]
    # luminance-preserving (Lab: keep L, replace a/b with the target chroma)
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB).astype(np.float32)
    tl = cv2.cvtColor((target[None, None] * 255).astype(np.uint8), cv2.COLOR_BGR2LAB).astype(np.float32)[0, 0]
    lab2 = lab.copy()
    lab2[..., 1:] = lab[..., 1:] * (1 - m[..., None]) + tl[1:] * m[..., None]
    ours = cv2.cvtColor(np.clip(lab2, 0, 255).astype(np.uint8), cv2.COLOR_LAB2BGR).astype(np.float32) / 255
    sel = m > 0.5
    L0 = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32)[sel] / 255
    for label, out in (("naive_overlay", naive), ("luminance_preserving", ours)):
        L = cv2.cvtColor((np.clip(out, 0, 1) * 255).astype(np.uint8), cv2.COLOR_BGR2GRAY).astype(np.float32)[sel] / 255
        # shading preservation = correlation of luminance; texture preservation = ratio of luminance std
        corr = float(np.corrcoef(L0, L)[0, 1])
        rows.append({"test": "recolor", "method": label, "luma_correlation": round(corr, 4),
                     "texture_retention": round(float(L.std() / max(L0.std(), 1e-6)), 4)})
    return rows


def _psnr(a: np.ndarray, b: np.ndarray) -> float:
    mse = float(np.mean((a - b) ** 2))
    return 99.0 if mse < 1e-10 else 10 * np.log10(1.0 / mse)


def removal_metrics(frames, gts, empty, k: int) -> list[dict]:
    """Object removal against the true empty desk at frame ``k`` (``empty`` = desk under the same lighting).

    naive_mean_fill    hard mask filled with the mean colour of a ring around the object
    opencv_inpaint     cv2.inpaint (Telea) on the dilated mask
    temporal_bg        what the app does without calibration: running average of previously seen desk pixels,
                       remaining holes inpainted, feathered composite
    clean_plate        what the app does after "Capture empty scene": calibrated plate, feathered composite
    Scored inside the dilated object footprint (which includes most of its contact shadow), excluding other objects.
    """
    img, gt = frames[k], gts[k]
    name = list(gt)[0]
    hard = gt[name].astype(np.uint8)
    region = cv2.dilate(hard, np.ones((17, 17), np.uint8)) > 0
    for o, m in gt.items():
        if o != name:
            region &= m == 0
    f = img.astype(np.float32) / 255
    truth = empty.astype(np.float32) / 255
    dil = cv2.dilate(hard, np.ones((11, 11), np.uint8))
    alpha = cv2.GaussianBlur(dil.astype(np.float32), (0, 0), 3)[..., None]

    ring = (cv2.dilate(hard, np.ones((25, 25), np.uint8)) > 0) & (dil == 0)
    naive = f.copy()
    naive[hard > 0] = f[ring].mean(0)

    telea = cv2.inpaint(img, dil, 7, cv2.INPAINT_TELEA).astype(np.float32) / 255

    acc = np.zeros_like(f)
    wsum = np.zeros(f.shape[:2], np.float32)
    for j in range(k + 1):
        cover = np.zeros(f.shape[:2], np.uint8)
        for m in gts[j].values():
            cover |= m.astype(np.uint8)
        seen = (cv2.dilate(cover, np.ones((9, 9), np.uint8)) == 0).astype(np.float32)
        r = 0.1 * seen
        acc = acc * (1 - r[..., None]) + frames[j].astype(np.float32) / 255 * r[..., None]
        wsum = wsum * (1 - r) + r
    known = wsum > 0.05
    bg = np.where(known[..., None], acc / np.maximum(wsum, 1e-6)[..., None], 0)
    bg8 = (np.clip(bg, 0, 1) * 255).astype(np.uint8)
    bg = cv2.inpaint(bg8, (~known).astype(np.uint8), 7, cv2.INPAINT_TELEA).astype(np.float32) / 255
    temporal = f * (1 - alpha) + bg * alpha

    plate = f * (1 - alpha) + truth * alpha

    rows = []
    for label, out in (("naive_mean_fill", naive), ("opencv_inpaint", telea), ("temporal_bg", temporal),
                       ("clean_plate", plate)):
        rows.append({"test": "removal", "method": label, "psnr_db": round(_psnr(out[region], truth[region]), 2),
                     "mae": round(float(np.abs(out[region] - truth[region]).mean()), 4),
                     "known_bg_frac": round(float(known[hard > 0].mean()), 3) if label == "temporal_bg" else ""})
    return rows


def load_annotated_video(video: str, ann_dir: str, max_frames: int, width: int = 640):
    """Frames of a real recording plus sparse GT masks named ``{frame:05d}_{object}.png`` (frame 0 required)."""
    cap = cv2.VideoCapture(video)
    ann = Path(ann_dir)
    frames, gts = [], []
    while len(frames) < max_frames:
        ok, fr = cap.read()
        if not ok:
            break
        h = round(fr.shape[0] * width / fr.shape[1])
        fr = cv2.resize(fr, (width, h), interpolation=cv2.INTER_AREA)
        g = {}
        for mp in ann.glob(f"{len(frames):05d}_*.png"):
            m = cv2.imread(str(mp), cv2.IMREAD_GRAYSCALE)
            g[mp.stem.split("_", 1)[1]] = (cv2.resize(m, (width, h), interpolation=cv2.INTER_NEAREST) > 127).astype(np.uint8)
        frames.append(fr)
        gts.append(g)
    if not frames or not gts[0]:
        raise SystemExit("need a readable video and annotations for frame 00000")
    return frames, gts


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--frames", type=int, default=120)
    ap.add_argument("--modes", default="flow,flow+sam,perframe")
    ap.add_argument("--sam-delay", type=int, default=6, help="frames of SAM latency to emulate")
    ap.add_argument("--out", default="eval/results")
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--no-hands", action="store_true", help="do not give the tracker hand landmarks")
    ap.add_argument("--video", help="real recording to evaluate instead of the synthetic sequence")
    ap.add_argument("--annotations", help="directory of GT masks {frame:05d}_{object}.png for --video")
    a = ap.parse_args()
    if a.video:
        frames, gts = load_annotated_video(a.video, a.annotations or ".", a.frames)
        hands = None
    else:
        seq = list(generate(a.frames, seed=a.seed))
        frames = [s[0] for s in seq]
        gts = [s[1] for s in seq]
        hands = [s[3] for s in seq]
    seg = create_segmenter()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    rows = []
    for mode in a.modes.split(","):
        t = time.perf_counter()
        r = run_mode(frames, gts, mode, seg, a.sam_delay, hands=None if a.no_hands else hands)
        print(f"{mode:10s} done in {time.perf_counter() - t:.1f}s")
        rows += r
    with open(out / "tracking.csv", "w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)
    comp = compositing_metrics(frames, gts)
    if not a.video:
        k = len(frames) // 4
        t = k / max(len(frames) - 1, 1)
        empty = make_desk(*frames[0].shape[:2], np.random.default_rng(a.seed)).astype(np.float32)
        empty *= 0.85 + 0.15 * np.cos(2 * np.pi * t * 1.5)  # same lighting as the generator at frame k
        comp += removal_metrics(frames, gts, np.clip(empty, 0, 255).astype(np.uint8), k)
    keys = list(dict.fromkeys(k for r in comp for k in r))
    with open(out / "compositing.csv", "w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=keys, restval="")
        w.writeheader()
        w.writerows(comp)
    for r in rows:
        print(json.dumps(r))
    for r in comp:
        print(json.dumps(r))
    print("wrote", out / "tracking.csv", out / "compositing.csv")


if __name__ == "__main__":
    main()
