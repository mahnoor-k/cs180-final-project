# toaster/ — project instructions

"You Look Like a Toaster": human selfie → real object photos whose accidental faces resemble it (Faces in Things
gallery). Python 3.11. This folder is self-contained; the rest of the repository (AirPen, Node.js) belongs to
teammates. Do not modify files outside `toaster/` except the root `.gitignore` / README section, and only when asked.

## Working rules
- Research course project: keep it simple, interpretable and reproducible. No new training pipelines.
- Keep measured results, assistant observations and human judgments clearly separate. Never fabricate results or
  ratings. No human evaluation has been run yet (as of 2026-11-30).
- Object landmarks in `data_manifest/object_landmarks.csv` are the gallery's ground truth: 167 objects were verified
  by a person in `/annotate` (2026-11-30). Do not overwrite verified rows programmatically. New candidates are added
  via `data_manifest/annotation_queue.csv` and annotated in the tool.
- Run `python tests/test_smoke.py` and `python tests/test_demo.py` after code changes; extend them for new code paths.
- Record new dependencies in `toaster/requirements-app.txt` (demo app; keep it PyTorch-free) or
  `toaster/requirements.txt` (research). Collaborators set up with `scripts/setup_data.py`; keep it working.

## Data, privacy, licences
- Faces in Things images are LAION-derived web images: **classroom-only**. Never redistribute them or put them in a
  public repo or site. This repository is private.
- `data/`, `cache/` and `outputs/` at the repo root are git-ignored (on this machine they are junctions into
  `C:\Users\kerry\cs180-style-transfer`). Never commit images, features or model weights.
- Private query photos and consent records live in `data/toaster/private_queries/` and
  `data_manifest/queries_private.csv` (both ignored). Never infer identity or demographics.
- London Set photos are CC BY 4.0: credit DeBruine & Jones (2017) wherever shown.

## Layout
`src/` library (paths in `src/utils.py`; never hard-code absolute paths), `scripts/` entry points, `app/` demo server
and pages, `configs/`, `data_manifest/` (committed metadata, no images), `results/`, `figures/`, `tests/`.
Reports: `PHASE1_REPORT.md` (frozen-feature study), `DEMO_REPORT.md` (demo sprint), `SPEC.md`, `RELATED_WORK.md`,
`DATASET_AUDIT.md`.
