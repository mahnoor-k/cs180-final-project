import numpy as np

from app.vision import refine as R
from app.vision.segmenter import Segmenter
from app.vision.tracker import MultiObjectTracker
from eval.synth_sequence import generate


class NoSegmenter(Segmenter):
    """Forces the tracker to rely on optical-flow propagation alone."""

    def segment_multi(self, bgr, prompts):
        raise RuntimeError("not used")


def test_flow_propagation_follows_moving_objects():
    seq = list(generate(n_frames=40, occlude=False, lighting=False))
    tr = MultiObjectTracker(NoSegmenter(), submit_reseg=None, mode="flow")
    clock = {"t": 0.0}
    tr.clock = lambda: clock["t"]
    ids = {}
    ious = {}
    area0 = {}
    for i, (img, gts, _, _) in enumerate(seq):
        clock["t"] = i / 30
        tr.step(i, img)
        if i == 0:
            ids = {n: tr.register(i, g.astype(np.float32), n) for n, g in gts.items()}
            area0 = {n: g.sum() for n, g in gts.items()}
            continue
        objs = {o.id: o for o in tr.snapshot()}
        for n, g in gts.items():
            # flow alone cannot recover from full occlusion (SAM re-segmentation handles that), so only
            # score each object until it first becomes occluded
            if g.sum() < 0.9 * area0[n]:
                area0[n] = np.inf
            if np.isfinite(area0[n]):
                ious.setdefault(n, []).append(R.iou(objs[ids[n]].hard, g))
    assert ids and all(v is not None for v in ids.values())
    for n, v in ious.items():
        assert np.mean(v) > 0.85, (n, np.mean(v))
