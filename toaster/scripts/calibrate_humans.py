"""Freeze the human-domain geometry statistics used by the app and the evaluation.

Source: frontal London Set photos (neutral + smiling) of the 87 participants in data_manifest/human_ref.csv, who are
disjoint from the 30 development queries. MediaPipe landmarks -> geometry features -> per-feature mean / std.
Also writes the landmarks of the 30 development queries (for evaluation, never used for statistics).

Outputs: data_manifest/human_geometry_stats.json, results/demo/human_features_{ref,queries}.csv
Usage: python scripts/calibrate_humans.py
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import numpy as np
import pandas as pd
from PIL import Image

from src import geometry as GEO
from src.data import load_queries
from src.human_landmarks import HumanLandmarker
from src.utils import DATA_DIR, MANIFEST, PROJECT


def run(lm, rows):
    out = []
    for r in rows:
        p = lm(Image.open(DATA_DIR / r["path"]).convert("RGB"))
        if p is None:
            out.append({**r, "detected": False})
            continue
        f = GEO.features(p)
        out.append({**r, "detected": True, **{k: p[k] for k in ["le", "re", "ml", "mr", "mu", "md", "eye_open", "face_box"]},
                    **{f"f_{k}": v for k, v in f.items()}})
    return pd.DataFrame(out)


def main():
    lm = HumanLandmarker()
    out = PROJECT / "results" / "demo"
    out.mkdir(parents=True, exist_ok=True)
    ref = pd.read_csv(MANIFEST / "human_ref.csv")
    ref = ref[ref.view == "front"]
    R = run(lm, ref[["ref_id", "participant", "expression", "path"]].to_dict("records"))
    R.to_csv(out / "human_features_ref.csv", index=False)
    Q = load_queries()
    QF = run(lm, Q[["query_id", "participant", "view", "expression", "path"]].to_dict("records"))
    QF.to_csv(out / "human_features_queries.csv", index=False)
    F = R[R.detected][[f"f_{k}" for k in GEO.FEATURES]].values.astype(float)
    stats = {**GEO.domain_stats(F), "features": GEO.FEATURES, "n_images": int(R.detected.sum()),
             "n_participants": int(R[R.detected].participant.nunique()),
             "source": "London Set frontal neutral+smiling, participants disjoint from queries (human_ref.csv)",
             "landmarker": "MediaPipe Face Landmarker float16 (mediapipe 1.2.3)"}
    (MANIFEST / "human_geometry_stats.json").write_text(json.dumps(stats, indent=2))
    print(f"ref detected {R.detected.sum()}/{len(R)}, queries detected {QF.detected.sum()}/{len(QF)}")
    print(pd.DataFrame({"mean": stats["mean"], "std": stats["std"]}, index=GEO.FEATURES).round(3))
    print(QF.groupby(["view", "expression"])[[f"f_{k}" for k in ["mouth_width", "mouth_open", "curvature", "eye_open"]]].mean().round(3))


if __name__ == "__main__":
    main()
