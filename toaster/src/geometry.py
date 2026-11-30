"""Cross-domain facial geometry: interpretable features from a few landmarks, three descriptors and a masked,
weighted distance.

Landmarks (any domain, pixel or normalised coordinates, image left/right): le, re (eye centres), ml, mr (mouth
corners), mu, md (upper / lower mouth centre). Optional: eye_open (lid gap / eye width), face_box [x, y, w, h].

Features are measured in an eye-aligned frame (origin between the eyes, x along the eye line, unit = interocular
distance IOD), so they do not depend on position, scale or in-plane rotation:
  mouth_width    |mr - ml| / IOD
  mouth_open     vertical gap md - mu / mouth width
  curvature      (y(mouth centre) - mean y(corners)) / mouth width     > 0: corners raised (smile-like)
  eye_mouth      y(mouth centre)                                       vertical eye-to-mouth distance
  mouth_offset   x(mouth centre)                                       horizontal asymmetry
  mouth_tilt     angle of the mouth line relative to the eye line (deg / 10)
  eye_open       mean eye openness                                     (humans; objects only if annotated)
  eye_spacing    IOD / face width                                      (needs face_box; kept separately because
                                                                       IOD normalisation removes it)
  face_aspect    face height / width                                   (needs face_box)

Descriptors (statistics are frozen: human stats from the disjoint London reference participants, object stats
from the annotated gallery):
  raw          f / s_obj                         features compared directly (object std as common unit)
  centered     (f - mu_domain) / s_obj           each domain's mean removed
  standardized (f - mu_domain) / sqrt(s_domain^2 + eps^2)   domain z-scores, regularised by eps (= 0.25 s_obj)
Distance: weighted mean squared difference over features present in both faces; candidates whose weighted feature
coverage is below `min_coverage` are excluded, so sparsely annotated objects are not favoured.
"""

import numpy as np

FEATURES = ["mouth_width", "mouth_open", "curvature", "eye_mouth", "mouth_offset", "mouth_tilt", "eye_open",
            "eye_spacing", "face_aspect"]

WEIGHTS = {
    "uniform": dict.fromkeys(FEATURES, 1.0),
    "mouth": {"mouth_width": 2, "mouth_open": 2, "curvature": 2, "eye_mouth": 1, "mouth_offset": 0.5, "mouth_tilt": 1,
              "eye_open": 0.5, "eye_spacing": 0.5, "face_aspect": 0.5},
    "balanced": {"mouth_width": 1.5, "mouth_open": 1.5, "curvature": 1.5, "eye_mouth": 1.5, "mouth_offset": 0.5,
                 "mouth_tilt": 0.5, "eye_open": 1.5, "eye_spacing": 1.5, "face_aspect": 0.5},
    "expression": {"mouth_width": 1.5, "mouth_open": 3, "curvature": 3, "eye_mouth": 0.5, "mouth_offset": 0.25,
                   "mouth_tilt": 0.5, "eye_open": 2, "eye_spacing": 0.25, "face_aspect": 0.25},
}


def _p(v):
    return None if v is None or (isinstance(v, float) and np.isnan(v)) else np.asarray(v, float)


def features(pts):
    """pts: dict with le, re, ml, mr, mu, md (each [x, y] or None), optional eye_open, face_box. -> dict of floats
    (NaN where not computable)."""
    f = dict.fromkeys(FEATURES, np.nan)
    le, re = _p(pts.get("le")), _p(pts.get("re"))
    if le is None or re is None:
        return f
    o = (le + re) / 2
    ex = re - le
    iod = np.linalg.norm(ex)
    if iod < 1e-9:
        return f
    ex = ex / iod
    ey = np.array([-ex[1], ex[0]])

    def fr(p):
        q = p - o
        return np.array([q @ ex, q @ ey]) / iod
    ml, mr, mu, md = (_p(pts.get(k)) for k in ["ml", "mr", "mu", "md"])
    mc = (mu + md) / 2 if mu is not None and md is not None else _p(pts.get("mc"))  # Phase 1 rows: centre only
    if mc is not None:
        c = fr(mc)
        f["eye_mouth"], f["mouth_offset"] = c[1], c[0]
    if ml is not None and mr is not None:
        a, b = fr(ml), fr(mr)
        w = np.linalg.norm(b - a)
        f["mouth_width"] = w
        f["mouth_tilt"] = np.degrees(np.arctan2(b[1] - a[1], b[0] - a[0])) / 10
        if mc is not None and w > 1e-9:
            f["curvature"] = (c[1] - (a[1] + b[1]) / 2) / w
        if mu is not None and md is not None and w > 1e-9:
            f["mouth_open"] = max(0.0, (fr(md)[1] - fr(mu)[1])) / w
    eo = pts.get("eye_open")
    if eo is not None and np.isfinite(eo):
        f["eye_open"] = float(eo)
    fb = pts.get("face_box")
    if fb is not None and not (isinstance(fb, float) and np.isnan(fb)) and fb[2] > 0 and fb[3] > 0:
        f["eye_spacing"] = iod / fb[2]
        f["face_aspect"] = fb[3] / fb[2]
    return f


def matrix(feature_dicts):
    return np.array([[d[k] for k in FEATURES] for d in feature_dicts], dtype=float)


def domain_stats(F):
    """Per-feature mean / std over a domain (NaN-aware; all-missing features give NaN)."""
    import warnings
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        return {"mean": np.nanmean(F, 0).tolist(), "std": np.nanstd(F, 0).tolist(), "n": np.sum(~np.isnan(F), 0).tolist()}


def describe(F, method, own, obj):
    """F: (n, d) features of one domain; own: that domain's stats; obj: object-domain stats."""
    F = np.asarray(F, float)
    s_obj = np.asarray(obj["std"], float)
    s_obj = np.where(np.isfinite(s_obj) & (s_obj > 1e-9), s_obj, 1.0)
    if method == "raw":
        return F / s_obj
    mu = np.asarray(own["mean"], float)
    if method == "centered":
        return (F - mu) / s_obj
    if method == "standardized":
        s = np.asarray(own["std"], float)
        s = np.where(np.isfinite(s), s, 0.0)
        return (F - mu) / np.sqrt(s ** 2 + (0.25 * s_obj) ** 2)
    raise ValueError(method)


def distances(q, G, weights="uniform", min_coverage=0.6):
    """q: (d,) query descriptor; G: (n, d) gallery descriptors -> (n,) distances (inf if coverage too low)."""
    w = np.array([WEIGHTS[weights][k] if isinstance(weights, str) else weights[k] for k in FEATURES], float)
    m = ~np.isnan(G) & ~np.isnan(q)[None]
    wm = w[None] * m
    cov = wm.sum(1) / w[~np.isnan(q)].sum() if np.any(~np.isnan(q)) else np.zeros(len(G))
    diff = np.where(m, G - np.nan_to_num(q)[None], 0.0)
    d = (wm * diff ** 2).sum(1) / np.maximum(wm.sum(1), 1e-9)
    d[cov < min_coverage] = np.inf
    return d
