# Floor-plan image extraction baseline

This is a **local experimental CV step**, separate from Floorprint's current hand-authored indoor route graph. `scripts/extract_plan.py` detects colored classroom and auditorium polygons in a rendered floor-plan image and makes an unverified guess at each numeric room label. It does not yet detect doors or corridors, estimate physical scale, connect floors, or generate navigable 3D geometry. Do not use its guesses as ground truth or wire them directly into navigation.

## Reproduce the two review examples

The input is the publicly viewable [2026 Berkeley Math Tournament guide](https://live.berkeley.mt/assets/tournament-guide.pdf). Its Dwinelle and Wheeler diagrams appear on PDF pages 5 and 6. The guide labels its diagrams for tournament use; the PDF, rendered pages, JSON, and overlays stay in ignored local `floorprint/tmp/` and `floorprint/output/` folders. Do not add those reference images to a public build without checking permission.

From the repository root, with Python, `opencv-python`, NumPy, Pillow, and Poppler's `pdftoppm` available:

```powershell
New-Item -ItemType Directory -Force floorprint/tmp | Out-Null
curl.exe -L --fail -o floorprint/tmp/reference-guide.pdf https://live.berkeley.mt/assets/tournament-guide.pdf
pdftoppm -f 5 -l 6 -r 140 -png floorprint/tmp/reference-guide.pdf floorprint/tmp/plan
python floorprint/scripts/extract_plan.py floorprint/tmp/plan-6.png --crop 300,90,430,445 --json floorprint/output/wheeler-floor2-detected.json --overlay floorprint/output/wheeler-floor2-overlay.png
python floorprint/scripts/extract_plan.py floorprint/tmp/plan-5.png --crop 80,150,690,470 --json floorprint/output/dwinelle-floor-e-detected.json --overlay floorprint/output/dwinelle-floor-e-overlay.png
```

`--crop` selects one floor in `x,y,width,height` image pixels. This is a manually chosen region of interest, not automatic page layout detection. The current color thresholds are tuned to the guide's teal classrooms and purple auditoriums. Each JSON room has a pixel-space polygon and bounding box, `number_guess`, `label_similarity`, and an empty `verified_number` for human review. The overlay outlines detections on the input image. `label_similarity` is a template score, **not** a calibrated probability.

## Observed result on these pages

| Floor | Detected room shapes | Correct numeric guesses by visual review | Note |
| --- | ---: | ---: | --- |
| Wheeler floor 2 | 6 of 6 labeled classrooms | 6 of 6 | Clean, large room labels. |
| Dwinelle floor E | 16 of 16 labeled classrooms | 11 of 16 | Smaller/slanted labels cause errors; guesses such as 225 → 226 and 251 → 282 need correction. |

These figures describe only the two inspected examples and are **not** held-out model accuracy. The detector relies on a color convention absent from many architectural drawings. A proper next step is to add OCR or a trained segmentation model, a correction UI, and an evaluation set of plans the project has permission to use. [CubiCasa5K](https://github.com/CubiCasa/CubiCasa5k) is a possible baseline dataset/model, subject to its [CC BY-NC license](https://github.com/CubiCasa/CubiCasa5k/blob/master/LICENSE) and domain differences from university plans.
