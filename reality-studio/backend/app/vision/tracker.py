"""Persistent multi-object mask tracking.

Pipeline per frame (all at tracking resolution, e.g. 640x360):

1. **Motion estimation** - pyramidal Lucas-Kanade on Shi-Tomasi corners sampled inside the (eroded) object
   mask, with a forward-backward consistency check, then a RANSAC 4-DOF similarity fit
   (``cv2.estimateAffinePartial2D``). Rigid household objects are well modelled by a similarity.
   Low-texture objects (plain mugs) fall back to the median of a dense DIS optical-flow field inside the mask.
2. **Mask propagation** - the previous soft mask is warped with the estimated transform.
3. **Edge-aware refinement** - a guided filter (current frame as guide) snaps the warped mask onto image
   edges, followed by morphology and connected-component filtering.
4. **Temporal smoothing** - exponential blend of the refined and propagated soft masks.
5. **Foundation-model correction** - asynchronously, SAM (or SAM 2 memory tracking) re-segments the object
   from a box + interior point prompt (hand fingertips are negative points). The result, computed on an
   older frame, is propagated to the present with the same LK machinery and accepted based on agreement,
   confidence and failure history. This corrects drift without blocking the real-time loop.
6. **State machine** - tracking / occluded / lost with appearance (HSV histogram) bookkeeping for recovery.
"""

from __future__ import annotations

import logging
import threading
import time
from collections import OrderedDict, deque
from dataclasses import dataclass, field
from typing import Callable

import cv2
import numpy as np

from . import refine as R
from .segmenter import Prompt, SAM2MemoryTracker, Segmenter

log = logging.getLogger("reality.tracker")

FINGERTIPS = (4, 8, 12, 16, 20)
MODES = ("flow+sam", "flow", "perframe", "sam2mem")


@dataclass
class TrackedObject:
    id: int
    label: str
    soft: np.ndarray
    hard: np.ndarray
    ref_area: float
    created_at: float
    pose: np.ndarray = field(default_factory=lambda: np.eye(3))
    conf: float = 1.0
    state: str = "tracking"
    pts: np.ndarray | None = None
    hist: np.ndarray | None = None
    dhist: np.ndarray | None = None  # discriminative object-vs-surround colour model
    ref_size: tuple[float, float] = (0.0, 0.0)
    drift_frames: int = 0
    low_frames: int = 0
    color_score: float = 0.0
    anchor: tuple[float, float] | None = None  # last confidently-tracked centroid
    vis_color: float = 1.0  # colour-model likelihood of the currently visible mask pixels (EMA)
    reloc: tuple[float, float, float, float] | None = None  # relocalisation search box for the next SAM prompt
    trimmed: float = 0.0  # fraction of the mask cut as foreign colour this frame
    trail: deque = field(default_factory=lambda: deque(maxlen=90))
    last_reseg: float = 0.0
    reseg_inflight: bool = False
    pending: tuple[int, np.ndarray, float] | None = None
    fail_count: int = 0
    lost_since: float | None = None
    raw: np.ndarray | None = None
    mean_color: tuple[float, float, float] = (0.5, 0.5, 0.5)
    depth: float | None = None
    temporal_iou: float = 1.0
    inliers: int = 0
    motion_px: float = 0.0
    frames_tracked: int = 0
    resegs_accepted: int = 0
    resegs_rejected: int = 0
    occ: np.ndarray | None = None  # occluder mask (hands + tracked objects in front), uint8
    visible: np.ndarray | None = None  # amodal mask minus tracked objects in front - what gets rendered
    front: np.ndarray | None = None  # union of tracked objects in front of this one


def _to3(A: np.ndarray) -> np.ndarray:
    M = np.eye(3)
    M[:2] = A
    return M


class MultiObjectTracker:
    def __init__(
        self,
        segmenter: Segmenter,
        submit_reseg: Callable[[Callable[[], None], str], None] | None = None,
        reseg_interval: float = 0.6,
        mode: str = "flow+sam",
        memory_tracker: SAM2MemoryTracker | None = None,
    ) -> None:
        self.segmenter = segmenter
        self.submit_reseg = submit_reseg
        self.reseg_interval = reseg_interval
        self.mode = mode
        self.memory = memory_tracker
        self.objects: dict[int, TrackedObject] = {}
        self.frames: OrderedDict[int, tuple[np.ndarray, np.ndarray]] = OrderedDict()
        self.max_frames = 45
        self.prev_gray: np.ndarray | None = None
        self.cur_id: int = -1
        self.cur_bgr: np.ndarray | None = None
        self.hands_px: list[np.ndarray] = []
        self._next_id = 1
        self._lock = threading.RLock()
        self._dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_ULTRAFAST)
        self._dense: np.ndarray | None = None
        self.depth_map: np.ndarray | None = None
        self.want_flow_viz = False
        self.flow_viz: np.ndarray | None = None
        self.hand_mask: np.ndarray | None = None
        self._bp: dict[int, np.ndarray] = {}
        self._hsv: np.ndarray | None = None
        self.clock: Callable[[], float] = time.time

    # ------------------------------------------------------------------ registration
    def new_id(self) -> int:
        with self._lock:
            i = self._next_id
            self._next_id += 1
            return i

    def register(self, frame_id: int, mask: np.ndarray, label: str = "object", obj_id: int | None = None) -> int | None:
        """Add an object from a mask computed on ``frame_id`` (propagated to the current frame)."""
        with self._lock:
            mask = mask.astype(np.float32)
            if frame_id != self.cur_id and frame_id in self.frames and self.cur_id in self.frames:
                mask, _ = self._jump(mask, frame_id, self.cur_id)
            hard = R.keep_main_components(R.morph_clean((mask > 0.5).astype(np.uint8)))
            if hard.sum() < 30:
                return None
            soft = np.where(hard > 0, np.maximum(mask, 0.6), mask * 0.5).astype(np.float32)
            oid = obj_id if obj_id is not None else self.new_id()
            obj = TrackedObject(id=oid, label=label, soft=soft, hard=hard, ref_area=float(hard.sum()),
                                created_at=self.clock())
            bb0 = R.mask_bbox(hard)
            if bb0:
                obj.ref_size = (float(bb0[2] - bb0[0] + 1), float(bb0[3] - bb0[1] + 1))
            obj.last_reseg = self.clock()
            if self.cur_bgr is not None:
                obj.hist = R.color_hist(self.cur_bgr, hard)
                obj.dhist = R.discriminative_hist(cv2.cvtColor(self.cur_bgr, cv2.COLOR_BGR2HSV), hard)
                self._update_stats(obj, self.cur_bgr)
                self._seed_features(obj, self.prev_gray if self.prev_gray is not None else
                                    cv2.cvtColor(self.cur_bgr, cv2.COLOR_BGR2GRAY))
            self.objects[oid] = obj
            if self.memory is not None and self.cur_bgr is not None:
                bb = R.mask_bbox(hard)
                if bb:
                    try:
                        self.memory.add(self.cur_bgr, oid, bb)
                    except Exception as e:  # pragma: no cover
                        log.warning("sam2 memory add failed: %s", e)
            return oid

    def remove(self, oid: int) -> None:
        with self._lock:
            self.objects.pop(oid, None)

    def clear(self) -> None:
        with self._lock:
            self.objects.clear()

    # ------------------------------------------------------------------ motion
    def _seed_features(self, obj: TrackedObject, gray: np.ndarray) -> None:
        er = cv2.erode(obj.hard, np.ones((5, 5), np.uint8))
        if er.sum() < 20:
            er = obj.hard
        if obj.occ is not None:
            vis = er & (1 - obj.occ)
            if vis.sum() > 20:
                er = vis
        area = max(float(obj.hard.sum()), 1.0)
        md = int(np.clip(np.sqrt(area) / 12, 3, 10))
        pts = cv2.goodFeaturesToTrack(gray, maxCorners=120, qualityLevel=0.005, minDistance=md, mask=er,
                                      blockSize=5)
        obj.pts = pts.astype(np.float32) if pts is not None else None

    @staticmethod
    def _lk_similarity(g0: np.ndarray, g1: np.ndarray, p0: np.ndarray,
                       reject: np.ndarray | None = None) -> tuple[np.ndarray | None, np.ndarray, int]:
        lk = dict(winSize=(21, 21), maxLevel=3, criteria=(cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 20, 0.03))
        p1, st, _ = cv2.calcOpticalFlowPyrLK(g0, g1, p0, None, **lk)
        if p1 is None:
            return None, np.zeros((0, 1, 2), np.float32), 0
        p0r, st2, _ = cv2.calcOpticalFlowPyrLK(g1, g0, p1, None, **lk)
        fb = np.linalg.norm((p0 - p0r).reshape(-1, 2), axis=1)
        good = (st.ravel() == 1) & (st2.ravel() == 1) & (fb < 1.0)
        if reject is not None:
            # drop points that landed on the user's hand or on pixels that do not look like the object
            hh, ww = reject.shape
            q = np.round(p1.reshape(-1, 2)).astype(np.int32)
            inside = (q[:, 0] >= 0) & (q[:, 0] < ww) & (q[:, 1] >= 0) & (q[:, 1] < hh)
            bad = np.ones(len(q), bool)
            bad[inside] = reject[q[inside, 1], q[inside, 0]] > 0
            if (good & ~bad).sum() >= 8:
                good &= ~bad
        a, b = p0[good], p1[good]
        if len(a) < 6:
            return None, b, int(len(a))
        A, inl = cv2.estimateAffinePartial2D(a, b, method=cv2.RANSAC, ransacReprojThreshold=2.0,
                                             maxIters=500, confidence=0.99)
        if A is None:
            return None, b, 0
        n_in = int(inl.sum()) if inl is not None else 0
        s = float(np.sqrt(abs(np.linalg.det(A[:, :2]))))
        if n_in < 5 or not (0.75 < s < 1.33):
            return None, b, n_in
        return A, b[inl.ravel() == 1], n_in

    def _dense_flow(self, g0: np.ndarray, g1: np.ndarray) -> np.ndarray:
        """Backward dense flow (current -> previous) at half resolution, upsampled to full res."""
        if self._dense is None:
            h, w = g1.shape
            a = cv2.resize(g1, (w // 2, h // 2), interpolation=cv2.INTER_AREA)
            b = cv2.resize(g0, (w // 2, h // 2), interpolation=cv2.INTER_AREA)
            f = self._dis.calc(a, b, None)
            self._dense = cv2.resize(f, (w, h), interpolation=cv2.INTER_LINEAR) * 2.0
        return self._dense

    def _jump(self, mask: np.ndarray, fa: int, fb: int) -> tuple[np.ndarray, int]:
        """Propagate a mask from frame ``fa`` to frame ``fb`` (both in the ring) with a single LK similarity."""
        ga, gb = self.frames[fa][1], self.frames[fb][1]
        hard = (mask > 0.5).astype(np.uint8)
        er = cv2.erode(hard, np.ones((5, 5), np.uint8))
        pts = cv2.goodFeaturesToTrack(ga, maxCorners=120, qualityLevel=0.005, minDistance=4,
                                      mask=er if er.sum() > 20 else hard)
        if pts is None:
            return mask, 0
        A, _, n = self._lk_similarity(ga, gb, pts.astype(np.float32))
        if A is None:
            return mask, n
        h, w = mask.shape
        return cv2.warpAffine(mask, A, (w, h), flags=cv2.INTER_LINEAR, borderValue=0), n

    # ------------------------------------------------------------------ per frame
    def step(self, frame_id: int, bgr: np.ndarray, hands: list[list[list[float]]] | None = None) -> dict:
        t0 = time.perf_counter()
        gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
        h, w = gray.shape
        timings: dict[str, float] = {}
        with self._lock:
            self._dense = None
            prev = self.prev_gray
            self.frames[frame_id] = (bgr, gray)
            while len(self.frames) > self.max_frames:
                self.frames.popitem(last=False)
            self.cur_id, self.cur_bgr = frame_id, bgr
            self.hands_px = [np.array(hd, np.float32)[:, :2] * [w, h] for hd in (hands or []) if len(hd) >= 21]
            self.hand_mask = R.hand_mask_from_landmarks(self.hands_px, (h, w))
            self._hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
            gray01 = gray.astype(np.float32) / 255.0

            self._bp = {o.id: R.backproject(self._hsv, o.hist) for o in self.objects.values()
                        if o.hist is not None}
            if self.mode == "perframe":
                self._step_perframe(bgr)
            elif prev is not None and prev.shape == gray.shape:
                t1 = time.perf_counter()
                for obj in list(self.objects.values()):
                    obj.occ = self._occluders(obj)
                for obj in list(self.objects.values()):
                    self._propagate(obj, prev, gray, gray01)
                timings["propagate_ms"] = (time.perf_counter() - t1) * 1000
            # apply asynchronous SAM corrections that finished since the last frame
            for obj in list(self.objects.values()):
                if obj.pending is not None:
                    self._apply_correction(obj, gray01)
            for obj in self.objects.values():
                fm = self._front_mask(obj)
                obj.front = fm
                obj.visible = obj.hard if fm is None else (obj.hard & (1 - fm))
            for obj in self.objects.values():
                self._update_stats(obj, bgr)
            if self.want_flow_viz and prev is not None and prev.shape == gray.shape:
                self.flow_viz = _flow_to_bgr(self._dense_flow(prev, gray))
            self.prev_gray = gray
            self._schedule_resegmentation()
            timings["track_ms"] = (time.perf_counter() - t0) * 1000
            return timings

    def _propagate(self, obj: TrackedObject, g0: np.ndarray, g1: np.ndarray, gray01: np.ndarray) -> None:
        h, w = g1.shape
        if obj.pts is None or len(obj.pts) < 12 or obj.frames_tracked % 8 == 0:
            self._seed_features(obj, g0)
        A, good_pts, n_in = (None, None, 0)
        if obj.pts is not None and len(obj.pts) >= 6:
            A, good_pts, n_in = self._lk_similarity(g0, g1, obj.pts, self._reject_map(obj))
        obj.inliers = n_in
        if A is None:
            # low-texture fallback: median dense flow inside the mask (translation only)
            flow = self._dense_flow(g0, g1)
            sel = (obj.hard > 0) if obj.occ is None else ((obj.hard > 0) & (obj.occ == 0))
            if sel.sum() > 10:
                d = -np.median(flow[sel], axis=0)  # backward flow -> forward displacement
                A = np.array([[1, 0, d[0]], [0, 1, d[1]]], np.float64)
            else:
                A = np.array([[1, 0, 0], [0, 1, 0]], np.float64)
            motion_conf = 0.45
            obj.pts = None
        else:
            motion_conf = float(np.clip(n_in / 25.0, 0.3, 1.0))
            obj.pts = good_pts.reshape(-1, 1, 2).astype(np.float32)
        obj.motion_px = float(np.hypot(A[0, 2], A[1, 2]))
        prev_hard = obj.hard
        warped = cv2.warpAffine(obj.soft, A, (w, h), flags=cv2.INTER_LINEAR, borderValue=0)
        obj.raw = warped
        if self.mode == "flow" or warped.max() < 0.5:
            soft = warped
            hard = (warped > 0.5).astype(np.uint8)
        else:
            ref, hard = R.refine_mask(gray01, warped, prior=warped)
            soft = 0.7 * ref + 0.3 * warped
            wa = float((warped > 0.5).sum())
            if hard.sum() > 1.25 * wa + 50 or hard.sum() < 0.6 * wa:
                # refinement snapped to a background edge: keep the geometric propagation this frame
                soft, hard = warped, (warped > 0.5).astype(np.uint8)
            if obj.occ is not None:
                # amodal tracking: behind hands / objects in front keep the propagated shape instead of
                # snapping to the occluder's edges
                hm = obj.occ > 0
                soft = np.where(hm, warped, soft)
                hard = np.where(hm, (warped > 0.5).astype(np.uint8), hard)
        if self.mode != "flow":
            soft, hard = self._trim_foreign(obj, soft, hard)
        warped_prev_hard = cv2.warpAffine(prev_hard, A, (w, h), flags=cv2.INTER_NEAREST, borderValue=0)
        obj.temporal_iou = R.iou(warped_prev_hard, hard)
        obj.soft, obj.hard = soft.astype(np.float32), hard
        obj.pose = _to3(A) @ obj.pose
        obj.frames_tracked += 1
        self._update_state(obj, motion_conf)

    def _trim_foreign(self, obj: TrackedObject, soft: np.ndarray, hard: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """Cut large mask regions whose colours the object never had (e.g. an undetected hand carrying it, or
        desk uncovered after the object slid away). Uses the object-vs-surroundings colour model, so the
        object's own shading is kept and only sizeable foreign blobs are removed."""
        area = float(hard.sum())
        if obj.dhist is None or area < 80:
            return soft, hard
        bp = cv2.calcBackProject([self._hsv], [0, 1], obj.dhist * 255.0, [0, 180, 0, 256], 1)
        bp = cv2.blur(bp.astype(np.float32) / 255.0, (7, 7))
        foreign = ((hard > 0) & (bp < 0.04)).astype(np.uint8)
        if obj.occ is not None:
            foreign &= (1 - obj.occ)  # known occluders are handled amodally
        if foreign.sum() < 0.08 * area:
            obj.trimmed = 0.0
            return soft, hard
        n, lab, stats, _ = cv2.connectedComponentsWithStats(foreign, connectivity=8)
        big = [i for i in range(1, n) if stats[i, cv2.CC_STAT_AREA] > 0.06 * area]
        if not big:
            obj.trimmed = 0.0
            return soft, hard
        cut = np.isin(lab, big)
        keep = (hard > 0) & ~cut
        if keep.sum() < 0.35 * area:
            return soft, hard  # mostly "foreign": more likely a lighting change than an intruder; leave it to SAM
        keep = R.keep_main_components(keep.astype(np.uint8))
        obj.trimmed = float(cut.sum()) / area
        return soft * keep, keep

    def _reject_map(self, obj: TrackedObject) -> np.ndarray | None:
        rej = None
        bp = self._bp.get(obj.id)
        if bp is not None:
            rej = (bp < 8).astype(np.uint8)
        if obj.occ is not None:
            rej = obj.occ if rej is None else (rej | obj.occ)
        return rej

    def _front_mask(self, obj: TrackedObject) -> np.ndarray | None:
        """Union of tracked objects that are in front of ``obj``. Depth order between two overlapping objects is
        decided by which colour model better explains the pixels in their overlap (the visible one wins)."""
        bpa = self._bp.get(obj.id)
        if bpa is None:
            return None
        out = None
        for other in self.objects.values():
            if other.id == obj.id:
                continue
            ov = (other.hard & obj.hard) > 0
            n = int(ov.sum())
            if n < 20:
                continue
            bpb = self._bp.get(other.id)
            if bpb is None:
                continue
            if float(bpb[ov].mean()) > float(bpa[ov].mean()) + 4.0:
                out = other.hard.copy() if out is None else (out | other.hard)
        return out

    def _occluders(self, obj: TrackedObject) -> np.ndarray | None:
        occ = None
        if self.hand_mask is not None:
            occ = cv2.dilate(self.hand_mask, np.ones((7, 7), np.uint8))
        fm = self._front_mask(obj)
        if fm is not None:
            fm = cv2.dilate(fm, np.ones((5, 5), np.uint8))
            occ = fm if occ is None else (occ | fm)
        return occ

    def _update_state(self, obj: TrackedObject, motion_conf: float) -> None:
        area = float(obj.hard.sum())
        vis = area if obj.occ is None else float((obj.hard & (1 - obj.occ)).sum())
        ratio = area / max(obj.ref_area, 1.0)
        vratio = vis / max(obj.ref_area, 1.0)
        area_conf = float(np.clip(min(ratio, 1.0 / max(ratio, 1e-3)) * 1.4, 0.0, 1.0))
        obj.conf = 0.6 * obj.conf + 0.4 * (motion_conf * area_conf)
        now = self.clock()
        occ_px = 0.0 if obj.occ is None else float((obj.hard & obj.occ).sum())
        hand_occluded = occ_px > 0.15 * max(area, 1.0) or vratio < 0.5 * ratio
        # a mask that suddenly grew is drifting into the background; a shrinking one behind a hand is just occluded
        obj.low_frames = obj.low_frames + 1 if obj.conf < 0.35 else 0
        if obj.dhist is not None and self._hsv is not None:
            sel = obj.hard > 0 if obj.occ is None else (obj.hard > 0) & (obj.occ == 0)
            if sel.sum() > 20:
                bp = cv2.calcBackProject([self._hsv], [0, 1], obj.dhist * 255.0, [0, 180, 0, 256], 1)
                obj.vis_color = 0.7 * obj.vis_color + 0.3 * float(bp[sel].mean()) / 255.0
        wrong_look = obj.vis_color < 0.3
        # an occluder may also have carried the object away: after ~0.5 s of low confidence, search anyway
        drifting = ratio > 1.8 or wrong_look or obj.low_frames > 15 or (not hand_occluded and (ratio < 0.3 or obj.conf < 0.35))
        obj.drift_frames = obj.drift_frames + 1 if drifting else 0
        if obj.drift_frames >= 3 and obj.dhist is not None and self._hsv is not None:
            self._relocalize(obj)
        if area < 15:
            obj.state = "lost"
            obj.lost_since = obj.lost_since or now
        elif vratio < 0.35:
            obj.state = "occluded"
        else:
            obj.state = "tracking"
            obj.lost_since = None
            if obj.conf > 0.6 and 0.7 < ratio < 1.4 and vratio > 0.9 * ratio:
                obj.ref_area = 0.95 * obj.ref_area + 0.05 * area

    def _step_perframe(self, bgr: np.ndarray) -> None:
        """Baseline: independent SAM segmentation every frame, prompted from the previous mask."""
        objs = list(self.objects.values())
        prompts = [self._prompt_for(o) for o in objs]
        valid = [(o, p) for o, p in zip(objs, prompts) if p is not None]
        if not valid:
            return
        results = self.segmenter.segment_multi(bgr, [p for _, p in valid])
        for (o, _), (m, s) in zip(valid, results):
            prev = o.hard
            hard = (m > 0.5).astype(np.uint8)
            o.raw = m
            o.temporal_iou = R.iou(prev, hard)
            o.soft, o.hard = m.astype(np.float32), hard
            o.frames_tracked += 1
            self._update_state(o, float(np.clip(s, 0.3, 1.0)))

    # ------------------------------------------------------------------ SAM correction
    def _relocalize(self, obj: TrackedObject) -> None:
        excl = None
        for other in self.objects.values():
            if other.id != obj.id and other.state == "tracking":
                excl = other.hard if excl is None else (excl | other.hard)
        if self.hand_mask is not None:
            excl = self.hand_mask if excl is None else (excl | self.hand_mask)
        bw, bh = obj.ref_size if obj.ref_size[0] > 0 else (np.sqrt(obj.ref_area),) * 2
        near = obj.anchor or (obj.trail[-1][:2] if obj.trail else None)
        r = R.relocalize(self._hsv, obj.dhist, obj.ref_area, (bw, bh), excl, near)
        if r is None:
            return
        obj.reloc = r[1]
        obj.last_reseg = 0.0  # make a SAM re-segmentation due immediately

    def _prompt_for(self, obj: TrackedObject) -> Prompt | None:
        if obj.reloc is not None:
            box = obj.reloc
            obj.reloc = None
            cx, cy = 0.5 * (box[0] + box[2]), 0.5 * (box[1] + box[3])
            return Prompt(box=box, points=[(cx, cy)], labels=[1])
        src = obj.hard if obj.hard.sum() > 15 else None
        if src is None:
            return None
        bb = R.mask_bbox(src)
        vis = src if obj.occ is None else src * (1 - obj.occ)
        ip = R.interior_point(vis if vis.sum() > 15 else src)
        if bb is None or ip is None:
            return None
        h, w = src.shape
        x0, y0, x1, y1 = bb
        mx, my = 0.08 * (x1 - x0) + 4, 0.08 * (y1 - y0) + 4
        box = (max(0, x0 - mx), max(0, y0 - my), min(w - 1, x1 + mx), min(h - 1, y1 + my))
        pts, lbs = [ip], [1]
        for hand in self.hands_px:
            for i in FINGERTIPS:
                fx, fy = hand[i]
                if box[0] <= fx <= box[2] and box[1] <= fy <= box[3]:
                    pts.append((float(fx), float(fy)))
                    lbs.append(0)
        # other tracked objects visible inside the box are negatives too
        for other in self.objects.values():
            ov = other.visible if other.visible is not None else other.hard
            if other.id == obj.id or ov.sum() < 30:
                continue
            op = R.interior_point(ov)
            if op and box[0] <= op[0] <= box[2] and box[1] <= op[1] <= box[3] and not vis[op[1], op[0]]:
                pts.append(op)
                lbs.append(0)
        return Prompt(box=box, points=pts, labels=lbs)

    def _schedule_resegmentation(self) -> None:
        if self.submit_reseg is None or self.mode in ("flow", "perframe"):
            return
        now = self.clock()
        if self.mode == "sam2mem" and self.memory is not None:
            if self.objects and now - min(o.last_reseg for o in self.objects.values()) > self.reseg_interval:
                fid, bgr = self.cur_id, self.cur_bgr
                for o in self.objects.values():
                    o.last_reseg = now

                def job_mem() -> None:
                    res = self.memory.track(bgr)
                    with self._lock:
                        for oid, (m, s) in res.items():
                            if oid in self.objects:
                                self.objects[oid].pending = (fid, m, s)

                if not self.submit_reseg(job_mem, "reseg"):
                    for o in self.objects.values():
                        o.last_reseg = now - self.reseg_interval
            return
        due = [o for o in self.objects.values() if not o.reseg_inflight and
               (now - o.last_reseg > self.reseg_interval or (o.conf < 0.45 and now - o.last_reseg > 0.15))
               and (o.state != "lost" or o.reloc is not None)]
        if not due:
            return
        due.sort(key=lambda o: o.last_reseg)
        # one image encoding serves several prompts, so piggy-back objects that are due soon anyway
        extra = [o for o in self.objects.values() if o not in due and not o.reseg_inflight and o.state != "lost"
                 and now - o.last_reseg > 0.4 * self.reseg_interval]
        batch = (due + sorted(extra, key=lambda o: o.last_reseg))[:4]
        prompts = [self._prompt_for(o) for o in batch]
        batch = [(o, p) for o, p in zip(batch, prompts) if p is not None]
        if not batch:
            return
        fid, bgr = self.cur_id, self.cur_bgr
        prev_times = {o.id: o.last_reseg for o, _ in batch}
        for o, _ in batch:
            o.reseg_inflight = True
            o.last_reseg = now

        def job() -> None:
            try:
                res = self.segmenter.segment_multi(bgr, [p for _, p in batch])
                with self._lock:
                    for (o, _), (m, s) in zip(batch, res):
                        o.pending = (fid, m, s)
            finally:
                for o, _ in batch:
                    o.reseg_inflight = False

        if not self.submit_reseg(job, "reseg"):  # worker busy: retry on a later frame
            for o, _ in batch:
                o.reseg_inflight = False
                o.last_reseg = prev_times[o.id]

    def _apply_correction(self, obj: TrackedObject, gray01: np.ndarray) -> None:
        fid, m, score = obj.pending
        obj.pending = None
        if fid not in self.frames:
            return
        if fid != self.cur_id:
            m, _ = self._jump(m, fid, self.cur_id)
        hard = (m > 0.5).astype(np.uint8)
        hm = obj.occ
        if hm is not None:
            # SAM only sees the visible part; keep the occluded (amodal) part from the tracker
            hard = hard * (1 - hm)
            m = m * (1 - hm) + obj.soft * hm
            hard = hard | (obj.hard & hm)
        hard = R.keep_main_components(R.morph_clean(hard), prior=obj.soft)
        area = float(hard.sum())
        if area < 15 or score < 0.2:
            obj.resegs_rejected += 1
            obj.fail_count += 1
            return
        agree = R.iou(hard, obj.hard) if hm is None else R.iou(hard * (1 - hm), obj.hard * (1 - hm))
        too_big = area > 3.0 * obj.ref_area and agree < 0.5
        plausible = 0.4 < area / max(obj.ref_area, 1.0) < 1.8
        if obj.dhist is not None and self._hsv is not None:
            # colour agreement with the appearance model guards against SAM grabbing the desk
            bp = cv2.calcBackProject([self._hsv], [0, 1], obj.dhist * 255.0, [0, 180, 0, 256], 1)
            obj.color_score = float(bp[hard > 0].mean()) / 255.0
            plausible = plausible and obj.color_score > 0.3
        color_ok = obj.dhist is None or obj.color_score > 0.25
        accept = (agree > 0.5 and not too_big and color_ok) or (not too_big and plausible and
                                                   (obj.conf < 0.45 or obj.fail_count >= 2 or obj.drift_frames >= 3))
        if not accept:
            obj.resegs_rejected += 1
            obj.fail_count += 1
            return
        obj.fail_count = 0
        obj.drift_frames = 0
        obj.low_frames = 0
        obj.resegs_accepted += 1
        soft = np.clip(m, 0, 1).astype(np.float32) * hard + m.astype(np.float32) * (1 - hard) * 0.5
        obj.soft = (0.75 * soft + 0.25 * obj.soft).astype(np.float32)
        obj.hard = (obj.soft > 0.5).astype(np.uint8)
        obj.conf = max(obj.conf, 0.5 + 0.5 * float(np.clip(score, 0, 1)) * agree)
        if self.cur_bgr is not None and agree > 0.6:
            h = R.color_hist(self.cur_bgr, obj.hard)
            if h is not None:
                obj.hist = h if obj.hist is None else 0.8 * obj.hist + 0.2 * h
            dh = R.discriminative_hist(self._hsv, obj.hard) if self._hsv is not None else None
            if dh is not None and obj.dhist is not None:
                obj.dhist = 0.85 * obj.dhist + 0.15 * dh
        g = (gray01 * 255).astype(np.uint8)
        self._seed_features(obj, g)
        self._update_state(obj, 1.0)

    # ------------------------------------------------------------------ outputs
    def _update_stats(self, obj: TrackedObject, bgr: np.ndarray) -> None:
        vis = obj.visible if obj.visible is not None else obj.hard
        if obj.occ is not None:
            vis = vis & (1 - obj.occ)
        if vis.sum() < 5:
            return
        m = cv2.mean(bgr, mask=vis)
        obj.mean_color = (m[2] / 255.0, m[1] / 255.0, m[0] / 255.0)
        M = cv2.moments(obj.hard, binaryImage=True)
        if M["m00"] > 0:
            obj.trail.append((M["m10"] / M["m00"], M["m01"] / M["m00"], self.clock()))
            if obj.state == "tracking" and obj.vis_color > 0.6 and obj.conf > 0.6:
                obj.anchor = (M["m10"] / M["m00"], M["m01"] / M["m00"])
        if self.depth_map is not None:
            d = self.depth_map
            if d.shape != obj.hard.shape:
                d = cv2.resize(d, (obj.hard.shape[1], obj.hard.shape[0]), interpolation=cv2.INTER_LINEAR)
            vals = d[obj.hard > 0]
            if len(vals):
                obj.depth = float(np.median(vals)) / 255.0

    def snapshot(self) -> list[TrackedObject]:
        with self._lock:
            return list(self.objects.values())


def _flow_to_bgr(flow: np.ndarray) -> np.ndarray:
    mag, ang = cv2.cartToPolar(flow[..., 0], flow[..., 1])
    hsv = np.zeros((*flow.shape[:2], 3), np.uint8)
    hsv[..., 0] = (ang * 90 / np.pi).astype(np.uint8)
    hsv[..., 1] = 255
    hsv[..., 2] = np.clip(mag * 16, 0, 255).astype(np.uint8)
    return cv2.cvtColor(hsv, cv2.COLOR_HSV2BGR)
