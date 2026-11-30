# You Look Like a Toaster: Cross-Domain Facial Resemblance Through Pareidolia

Upload a selfie (or use a webcam) and get real photos of everyday objects whose accidental faces have the same
facial configuration: eye spacing, mouth width, openness and curvature. Gallery: Faces in Things (Hamilton et al.,
ECCV 2024).

* Demo sprint report: [DEMO_REPORT.md](DEMO_REPORT.md)
* Frozen-feature study (Phase 1): [PHASE1_REPORT.md](PHASE1_REPORT.md); method and evaluation plan:
  [SPEC.md](SPEC.md)
* Literature: [RELATED_WORK.md](RELATED_WORK.md); data audit: [DATASET_AUDIT.md](DATASET_AUDIT.md)

This folder is a self-contained Python project inside the team repository; the rest of the repo is AirPen (Node.js).

## Quick start (collaborators)

Needs Python 3.11 (tested 3.11.9), about 600 MB of disk and an internet connection. The demo needs no GPU and no
PyTorch.

```bash
cd toaster
python -m venv .venv
# activate it.  Windows: .venv\Scripts\activate     macOS/Linux: source .venv/bin/activate
pip install -r requirements-app.txt
python scripts/setup_data.py     # downloads + verifies the data (~490 MB, ~1-2 min), then prints a status check
python app/server.py             # opens http://127.0.0.1:7860   (annotation tool: /annotate)
python tests/test_demo.py        # optional, ~5 s
```

* Webcam mode works in Chrome, Edge or Firefox on `localhost`; allow camera access when asked.
* `python scripts/setup_data.py --check` reports what is present without downloading anything.
* The "CLIP + domain centring" comparison mode and the Phase 1 research scripts need the full environment and a
  feature cache (below). Without them the app greys out that option; everything else works.

### Full research environment (Phase 1 scripts, all tests)

```bash
# torch first.  NVIDIA GPU: pip install torch torchvision --index-url https://download.pytorch.org/whl/cu126
#               CPU / macOS: pip install torch torchvision
pip install -r requirements.txt
python tests/test_smoke.py
```

Then build the feature cache with the `extract_features.py` steps in the Phase 1 table (~35 min on a GPU). Model
weights download automatically on first use: CLIP ViT-L/14, DINOv2 ViT-B/14, VGG-19, and RetinaFace (public WIDER
FACE checkpoints).

### Where things live

| What | Location (git-ignored) | Override |
|---|---|---|
| Images: Faces in Things, London Set, private photos | `<repo>/data/toaster/` | `TOASTER_DATA` |
| Cached features, MediaPipe model | `<repo>/cache/toaster/` | `TOASTER_CACHE` |
| Model weights (Phase 1 only) | `<repo>/cache/{open_clip,hf,torch}` | |

Data sources: Faces in Things from the authors' loader URL (https://aka.ms/faces-dataset, SHA-256 checked);
Face Research Lab London Set from figshare (doi:10.6084/m9.figshare.5047666, CC BY 4.0).

On Kerry's machine, `data/toaster` and `cache/*` are directory junctions into the original project folder
(`C:\Users\kerry\cs180-style-transfer`), and its `.venv` has the full environment.

## Demo pipeline

| Step | Command | Output |
|---|---|---|
| Launch the app | `python app/server.py [--port 7860] [--no-browser]` | browser app + `/annotate` |
| Human calibration (frozen statistics from London participants disjoint from the test queries) | `python scripts/calibrate_humans.py` | `data_manifest/human_geometry_stats.json`, `results/demo/human_features_*.csv` |
| Propose gallery candidates (CLIP zero-shot + labels) | `python scripts/curate_gallery.py [--n 240]` | `data_manifest/annotation_queue.csv`, `figures/demo/curation_*.jpg` |
| Annotate / verify object landmarks | `/annotate` in the app | `data_manifest/object_landmarks.csv` |
| Method comparison (30 development queries) | `python scripts/eval_demo.py` | `results/demo/eval_*.csv`, `figures/demo/compare_*.jpg` |
| Figures | `python scripts/demo_pairs_figure.py --method std_mouth_hub`; `python scripts/demo_examples.py` | `figures/demo/pairs_*.jpg`, `examples_showcase.jpg` |

To grow the gallery, add files to `annotation_queue.csv` (or rerun `curate_gallery.py` with a larger `--n`). New
items appear in `/annotate` as "Not yet annotated", and the app reloads the gallery whenever the landmarks file
changes. The app's algorithm is described in [DEMO_REPORT.md](DEMO_REPORT.md#algorithm-app-defaults).

## Phase 1 pipeline (frozen-feature study)

| Step | Command | Time | Output |
|---|---|---|---|
| Dataset audit, manifest, contact sheets | `python scripts/audit_dataset.py` | ~3 min | `data_manifest/fit_gallery.csv`, `results/phase1/audit/`, `figures/phase1/audit_*.jpg` |
| Query set + human reference set | `python scripts/build_queries.py` | ~2 min | `data_manifest/{queries,human_ref}.csv`, `figures/phase1/queries_landmarks.jpg` |
| Features | `python scripts/extract_features.py --sets queries humanref`, then `--sets gallery --variants ctx_rgb`, then `--sets gallery --variants ctx_gray letterbox_rgb full_rgb --skip-retina` | ~35 min | `cache/toaster/features/` |
| Retrieval + diagnostics | `python scripts/run_retrieval.py` | ~1 min | `results/phase1/retrieval/` |
| Tone-shortcut diagnostic | `python scripts/tone_diagnostic.py` | ~1 min | `results/phase1/retrieval/tone_diagnostic.csv` |
| Contact sheets (every query) | `python scripts/contact_sheets.py` and `--dc` | ~3 min | `figures/phase1/sheets{,_dc}/` (git-ignored) |
| Top-1 overviews | `python scripts/overview.py --tag dc --methods clip+dc dino_cls+dc ...` | ~1 min | `figures/phase1/overview_*.jpg` |
| Geometry oracle pilot | `python scripts/geometry_oracle.py` | ~1 min | `results/phase1/geometry/`, `figures/phase1/geometry_oracle_*.jpg` |
| Curated examples | `python scripts/selected_examples.py` | ~10 s | `figures/phase1/examples_*.jpg` |

The Phase 1 oracle used the assistant's 42-object annotations (`data_manifest/geometry_annotations.csv`,
`human_mouth_annotations.csv`), kept as-is so that Phase 1 stays reproducible. The demo uses the human-verified store
`data_manifest/object_landmarks.csv`.

## Privacy and licences

* **Faces in Things images are classroom-only.** They are LAION-derived web images. They are not redistributed as
  data, but the committed figures show them, so this repository must stay private. Do not publish the demo or the
  figures.
* Query photos come only from consenting participants or openly licensed sets. Private photos go in
  `data/toaster/private_queries/` and consent records in `data_manifest/queries_private.csv`; both are git-ignored.
* London Set images are CC BY 4.0: credit DeBruine & Jones (2017) wherever they are shown.
* The app processes photos in memory and never stores them. It uses facial geometry only: no identity recognition,
  no demographic inference.
