"""Retrieval engine shared by the app, the evaluation and the tests.

Gallery ("demo": curated everyday objects; "all": every annotated object) = objects in
data_manifest/object_landmarks.csv whose status is 'verified' or 'proposed' (never
'rejected'). Coordinates are normalised to the standard 'ctx' face crop (src/data.py); the object's face box in the
same coordinates is used for eye_spacing / face_aspect.

Score (lower is better) = geometric distance (median-normalised over the gallery)
                          - amuse_weight * amusement, applied only within the `rerank_pool` best geometric matches.
Optional category diversity: after the best match, a candidate whose automatic category is already shown is pushed
back by `diversity` (in normalised-distance units).
Resemblance and amusement terms are returned separately.
"""

import json

import numpy as np
import pandas as pd

from . import geometry as GEO
from .data import box_in_crop, load_gallery
from .utils import MANIFEST

LANDMARKS = MANIFEST / "object_landmarks.csv"
COLS = ["le", "re", "ml", "mr", "mu", "md", "mc"]
AMUSE = {"Yes": 1.0, "Somewhat": 0.5, "No": 0.0}


def load_object_landmarks(include_rejected=False):
    df = pd.read_csv(LANDMARKS)
    if not include_rejected:
        df = df[df.status != "rejected"]
    return df.reset_index(drop=True)


def object_points(row, box_crop):
    pts = {}
    for k in COLS:
        x, y = row.get(f"{k}_x"), row.get(f"{k}_y")
        pts[k] = None if pd.isna(x) or pd.isna(y) else [float(x), float(y)]
    eo = row.get("eye_open")
    pts["eye_open"] = None if eo is None or pd.isna(eo) else float(eo)
    pts["face_box"] = box_crop
    return pts


DEMO_EXCLUDED_CATEGORIES = {"food", "art/drawing/toy"}   # plated food art and drawings: research gallery only


def demo_mask(L, G):
    """Demo gallery = ACCIDENTAL faces only (FiT 'Accident or design?' label), from the curated queue
    (scripts/curate_gallery.py) or from the Phase 1 annotations when not food/drawings. Designed faces (food art,
    drawings, painted faces) look like cartoons and became hubs in testing."""
    queued = set(pd.read_csv(MANIFEST / "annotation_queue.csv").file) if (MANIFEST / "annotation_queue.csv").exists() else set()
    cat = G.loc[L.file, "clip_category"].values
    accident = G.loc[L.file, "Accident or design?"].values == "Accident"
    return (L.file.isin(queued).values | ~np.isin(cat, list(DEMO_EXCLUDED_CATEGORIES))) & accident


class Engine:
    def __init__(self, statuses=("verified", "proposed"), gallery="demo"):
        G = load_gallery().set_index("file", drop=False)
        L = load_object_landmarks()
        L = L[L.status.isin(statuses)]
        if gallery == "demo":
            L = L[demo_mask(L, G)]
        L = L[L.le_x.notna() & L.re_x.notna()].reset_index(drop=True)
        self.meta = G.loc[L.file].reset_index(drop=True)
        self.L = L
        boxes = [box_in_crop(b, (512, 512)) for b in self.meta.box]
        self.points = [object_points(r, b) for (_, r), b in zip(L.iterrows(), boxes)]
        self.F_obj = GEO.matrix([GEO.features(p) for p in self.points])
        self.obj_stats = GEO.domain_stats(self.F_obj)
        self.hum_stats = json.loads((MANIFEST / "human_geometry_stats.json").read_text())
        self.amuse = self.meta["Amusing?"].map(AMUSE).fillna(0).values
        ref = MANIFEST.parent / "results" / "demo" / "human_features_ref.csv"
        self.F_ref = None
        if ref.exists():
            R = pd.read_csv(ref)
            self.F_ref = R[R.detected][[f"f_{k}" for k in GEO.FEATURES]].values.astype(float)
        self._hub = {}

    def hub_radius(self, method, weights, k=10):
        """CSLS-style hubness term (Conneau et al. 2018): mean distance from each object to its k nearest faces in the
        disjoint human reference set. Objects close to everyone get a large penalty when hub correction is on."""
        key = (method, weights)
        if key not in self._hub:
            Gd = self.gallery_desc(method)
            Hd = GEO.describe(self.F_ref, method, self.hum_stats, self.obj_stats)
            D = np.stack([GEO.distances(h, Gd, weights, min_coverage=0.0) for h in Hd])  # (n_ref, n_obj)
            self._hub[key] = np.sort(D, 0)[:k].mean(0)
        return self._hub[key]

    def __len__(self):
        return len(self.L)

    def gallery_desc(self, method):
        return GEO.describe(self.F_obj, method, self.obj_stats, self.obj_stats)

    def query_desc(self, feats, method):
        return GEO.describe(GEO.matrix([feats]), method, self.hum_stats, self.obj_stats)[0]

    def rank(self, feats, method="standardized", weights="uniform", k=5, amuse_weight=0.0, rerank_pool=25,
             diversity=0.0, min_coverage=0.6, hub=0.0):
        d = GEO.distances(self.query_desc(feats, method), self.gallery_desc(method), weights, min_coverage)
        if hub and self.F_ref is not None:
            d = d - hub * self.hub_radius(method, weights)   # CSLS: 2 d - r_x  ~  d - 0.5 r_x
            d = d - np.nanmin(d[np.isfinite(d)]) + 1e-6
        fin = np.isfinite(d)
        dn = d / (np.median(d[fin]) if fin.any() else 1.0)
        order = np.argsort(dn, kind="stable")
        pool = order[: max(rerank_pool, k)]
        pool = pool[np.isfinite(dn[pool])]
        score = dn.copy()
        score[pool] = dn[pool] - amuse_weight * self.amuse[pool]
        cand = list(pool[np.argsort(score[pool], kind="stable")])
        picked = [cand.pop(0)] if cand else []
        cats = {self.meta.clip_category[picked[0]]} if picked else set()
        while cand and len(picked) < k:
            pen = [score[c] + (diversity if self.meta.clip_category[c] in cats else 0.0) for c in cand]
            j = int(np.argmin(pen))
            c = cand.pop(j)
            picked.append(c)
            cats.add(self.meta.clip_category[c])
        return [{"index": int(i), "file": self.meta.file[i], "resemblance_dist": float(dn[i]),
                 "amusement": float(self.amuse[i]), "score": float(score[i]),
                 "category": self.meta.clip_category[i], "status": self.L.status[i]} for i in picked]
