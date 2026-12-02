# Evaluation

This document covers how Reality Studio is measured, the results we obtained, what is our own work versus
off-the-shelf models, and the known limitations. All numbers below come from files in `backend/eval/results/`
and can be regenerated with one command.

```bash
cd backend
.venv/bin/python -m eval.run_eval --frames 300 --modes flow,flow+sam,perframe --out eval/results
.venv/bin/python -m eval.run_eval --frames 300 --modes flow+sam --no-hands --out eval/results/nohands
```

Hardware for the reported numbers: Apple M2, PyTorch MPS, MobileSAM, tracking at 640×360. Run the same commands
on the RTX 4090 (`RS_DEVICE=cuda`, optionally `RS_SEGMENTER=sam2`) to get the GPU numbers for the report.

## 1. Benchmarks

### 1.1 Synthetic sequence with ground truth (`eval/synth_sequence.py`)

Hand-labelling hundreds of webcam frames is slow, so the main benchmark is a procedurally rendered desk scene with
pixel-exact ground-truth masks. Each frame contains:

- a textured wooden desk with vignetting and sensor noise;
- three objects with different difficulty profiles: a **cup** (low texture, gets fully occluded), an **apple**
  (round, mostly uniform colour) and a **banana** (elongated, rotates);
- translation, rotation and scale changes (the objects approach and recede from the camera);
- a slow global lighting oscillation (±15 % brightness);
- an **occlusion event** between t = 0.3 and 0.7: another object passes in front of the cup and a skin-coloured
  hand sweeps across the scene. The generator also emits approximate hand landmarks so the tracker's
  hand-aware logic (fingertips as negative SAM prompts, hand matte) can be tested.

The live system's asynchrony is emulated deterministically. `DelayedSubmit` delivers SAM results 6 frames late
and drops requests while the single GPU worker is busy, exactly like the backend's priority worker.

### 1.2 Real recordings

`run_eval --video clip.mp4 --annotations ann/` evaluates a real webcam recording. The annotations are sparse masks
named `{frame:05d}_{object}.png`; frame `00000` is required, because it initialises the tracks. Metrics are
computed on the annotated frames only.

In the app itself, **Developer mode → Ground-truth IoU** lets you click a polygon around an object on the live
frame. That polygon is scored against the tracker's mask for that frame and logged to the `annotations` CSV.

### 1.3 Live session measurements

Developer mode (`D`) samples performance continuously and exports four CSVs:

| CSV | Contents |
| --- | --- |
| `performance` | Render, camera, tracking and hand fps; WebSocket RTT; GPU render time; backend timings (track, SAM, depth); object count; mean temporal IoU; mean tracking confidence; appearance stability |
| `commands` | Per command: transcript, interpreter (Claude or local parser), Claude latency, total command-to-effect latency |
| `recoveries` | Each lost/occluded → tracking transition, with its duration |
| `annotations` | Manual polygon IoU (see above) |

## 2. Metrics

| Metric | Definition |
| --- | --- |
| **Mean IoU** | Intersection over union of the predicted and GT masks, averaged over frames where the object is visible (> 50 GT px) |
| **Min IoU** | The worst frame, which shows whether the track ever fails |
| **Post-occlusion IoU** | Mean IoU over the 30 frames after the occlusion window ends. This measures *tracking recovery after occlusion* |
| **Boundary F** | F-score of mask boundary pixels matched within 2 px (`refine.boundary_f`). Edge quality matters most for compositing |
| **Temporal consistency** | IoU between consecutive predicted masks. `temporal_consistency_gt` is the same quantity on the GT, i.e. how much the object really changed |
| **Flicker** | Mean absolute difference between predicted and GT temporal consistency. 0 means the mask changes exactly as much as the object |
| **Centroid error** | Mean pixel distance between the predicted and GT mask centroids (spatial alignment of attached effects) |
| **Track ms** | Wall-clock time of one tracker step (mean, p95), plus SAM time per call and number of calls |
| **Luma correlation / texture retention** | For recolouring: the Pearson correlation of luminance inside the mask before and after, and the ratio of luminance standard deviations. A recolour that keeps shading and texture scores ≈ 1 on both |
| **PSNR / MAE (removal)** | The removal result compared with the *true* empty desk under the same lighting. Computed inside the dilated object footprint, which includes the contact shadow |
| **Appearance stability (live)** | 1 − mean absolute per-pixel change of the *rendered* output inside tracked objects' boxes between consecutive frames (EMA). It measures frame-to-frame stability of the edited appearance |

## 3. Results

### 3.1 Tracking (`eval/results/tracking.csv`, 300 frames)

| Mode | Object | Mean IoU | Min IoU | Post-occl. IoU | Boundary F | Flicker | Centroid err (px) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `perframe` (SAM every frame) | cup | 0.430 | 0.000 | 0.000 | 0.439 | 0.020 | 127.8 |
| | apple | 0.820 | 0.562 | 0.571 | 0.800 | 0.011 | 15.6 |
| | banana | 0.907 | 0.406 | **0.975** | 0.939 | 0.012 | 3.9 |
| `flow` (propagation only) | cup | 0.246 | 0.000 | 0.000 | 0.174 | 0.059 | 55.2 |
| | apple | 0.839 | 0.726 | 0.773 | 0.496 | **0.004** | 6.2 |
| | banana | 0.893 | 0.790 | 0.920 | 0.924 | **0.004** | 3.2 |
| **`flow+sam` (ours, default)** | cup | **0.692** | 0.000 | **0.911** | **0.722** | 0.091 | **13.2** |
| | apple | **0.891** | 0.473 | **0.915** | **0.842** | 0.015 | **3.5** |
| | banana | **0.913** | **0.827** | 0.911 | **0.975** | 0.009 | **1.4** |

| Mode | Track ms (mean) | Track ms (p95) | SAM calls | SAM ms/call |
| --- | --- | --- | --- | --- |
| `perframe` | 216 | 240 | — (inline) | — |
| `flow` | 13.4 | 17.4 | 0 | — |
| `flow+sam` | 29.6 | 78.4 | 24 | 217 |

```chart
{
  "data": { "values": [
    { "mode": "perframe", "object": "cup", "iou": 0.430 },
    { "mode": "perframe", "object": "apple", "iou": 0.820 },
    { "mode": "perframe", "object": "banana", "iou": 0.907 },
    { "mode": "flow", "object": "cup", "iou": 0.246 },
    { "mode": "flow", "object": "apple", "iou": 0.839 },
    { "mode": "flow", "object": "banana", "iou": 0.893 },
    { "mode": "flow+sam", "object": "cup", "iou": 0.692 },
    { "mode": "flow+sam", "object": "apple", "iou": 0.891 },
    { "mode": "flow+sam", "object": "banana", "iou": 0.913 }
  ] },
  "semantic_types": { "mode": "Category", "object": "Category", "iou": "Score" },
  "chart_spec": {
    "chartType": "Grouped Bar Chart",
    "title": "Flow + async SAM is the most accurate mode on every object",
    "subtitle": "Mean mask IoU on the 300-frame synthetic sequence",
    "encodings": { "x": "object", "y": "iou", "group": "mode" }
  }
}
```

What the results show:

- **Our pipeline is the most accurate overall and is 7× cheaper than per-frame SAM.** It gives the best mean IoU,
  boundary F and centroid error on all three objects. Each tracker step costs 30 ms, against 216 ms for running
  SAM every frame, because SAM runs only 24 times in 300 frames and never blocks the loop.
- **Running SAM on every frame does not make tracking more robust.** Each frame is segmented independently from a
  prompt derived from the previous mask. During the occlusion the prompt lands on the occluder, the track
  switches objects and never returns (cup post-occlusion IoU 0, centroid error 128 px). Per-frame SAM does produce
  the best banana mask once the banana is clearly visible (0.975).
- **Flow-only propagation is the most stable but cannot recover.** It has the lowest flicker (0.004), but drift
  accumulates and a fully occluded object is lost for good. Its boundary F on the apple is poor (0.50) because
  guided-filter refinement alone cannot correct a mask that is already offset.
- **Our flicker is higher than flow-only on the cup (0.091).** These are the deliberate jumps when a SAM
  correction is accepted after the occlusion. The renderer additionally smooths masks temporally, so these jumps
  read as a snap back onto the object rather than flicker.
- **Every mode fails during full occlusion** (min IoU 0 on the cup). The difference between them is whether the
  track recovers afterwards.

### 3.2 Ablation: hand landmarks (`eval/results/nohands/`)

| `flow+sam` | Mean IoU (with hands) | Mean IoU (no hands) | Post-occl. (with) | Post-occl. (no) |
| --- | --- | --- | --- | --- |
| cup | **0.692** | 0.597 | **0.911** | 0.247 |
| apple | 0.891 | **0.923** | 0.915 | **0.971** |
| banana | 0.913 | 0.920 | 0.911 | 0.912 |

Hand landmarks are crucial for recovery from hand occlusion. Without them, SAM corrections during the hand sweep
include the hand, the cup track is pulled onto it, and post-occlusion IoU drops from 0.91 to 0.25. With them,
fingertips become negative prompts, hand pixels are trimmed from the propagated mask, and corrections that
overlap the hand are rejected.

The apple is slightly better *without* hand data. The approximate synthetic landmarks occasionally trim real
apple pixels when the hand passes close to it. A real MediaPipe hand matte is tighter.

### 3.3 Compositing (`eval/results/compositing.csv`)

| Test | Method | Luma corr. | Texture retention | PSNR (dB) | MAE |
| --- | --- | --- | --- | --- | --- |
| Recolour | Naive 60 % colour overlay | 0.999 | 0.40 | | |
| Recolour | **Luminance-preserving (ours)** | 0.997 | **1.04** | | |
| Removal | Fill with the mean of the surrounding ring | | | 26.8 | 0.037 |
| Removal | OpenCV Telea inpainting | | | 23.9 | 0.045 |
| Removal | Temporal background model, no calibration | | | 29.6 | 0.026 |
| Removal | **Clean plate + feathered mask (ours, calibrated)** | | | **39.9** | **0.004** |

- **Recolouring.** Both methods keep luminance *correlated*, so shading direction is preserved. The naive overlay,
  however, flattens texture to 40 % of its original contrast, which produces the familiar "painted plastic"
  look. Our recolour keeps the original L channel and replaces chroma, retaining 104 % of the contrast. Shader
  view: Developer mode → Compare → *Naive color overlay*.
- **Removal.** The calibrated clean plate is 13 dB better than any reconstruction from the current frame. That is
  why "Capture empty scene" is the recommended step before the demo.
  - Telea inpainting is the worst here: it smears the desk texture into the hole.
  - Without calibration, the app's temporal background model had seen only 7.8 % of the pixels behind this object
    in the synthetic run. The shader fills the rest with a pull-push (mip-pyramid) fill and clone-stamping from
    nearby desk. This stays above the ring baselines but is clearly worse than a plate.
  - On a real webcam, objects move and the desk gets uncovered, so the known fraction grows over the session.

### 3.4 Qualitative comparisons (live, Developer mode)

| Toggle | Baseline it shows | Our method |
| --- | --- | --- |
| Tracking mode selector | `perframe`, `flow` | `flow+sam` (default); `sam2mem` on CUDA |
| *Naive color overlay* | Flat colour blend | Luminance-preserving recolour |
| *Flat metallic tint* | Gold-tinted pixels | Normal-mapped environment reflections + specular |
| *Gradient normals only* | Image-gradient normals | Depth Anything V2 normals blended with gradients |
| *Hard mask edges* | Binary mask edges | Guided-filter soft matte + feathering |
| *Naive removal (blur fill)* | Flat blurred fill | Background model / clean plate + hole fill |
| *Split: original \| edited* | Original on the left | Edited on the right |

The view selector shows the intermediate stages: refined masks, depth, normals, background model, hand matte, and
a 2×2 grid of compositing stages. Backend debug images (raw and refined masks, optical-flow field, hand mask) appear in the same panel.

### 3.5 End-to-end scenario test

`frontend/e2e/smoke.mjs` drives the real app in headless Chromium using a fake webcam stream (a Y4M clip of a desk
with a banana, an apple and a mug). It runs a 12-command demo script through the typed-command path: gold, float, fire, twice as
large, glow, everything disappears, undo, glass, blue, cartoon, freeze, and undo everything. It
screenshots every step and fails on any fatal error. `RS_LOOKS=gold,chrome,glass,…` renders a contact sheet of
individual effects for look development. The scenario passes on the M2. Results with a live webcam, voice and
Claude still need to be recorded on the target machine.

### 3.6 Unit tests

`backend/tests/` (pytest, 7 tests) cover:

- guided-filter and refinement invariants;
- flow propagation accuracy: IoU > 0.85 on the synthetic sequence until the first occlusion;
- tool schemas: all 20 tools from the spec, each with a well-formed JSON schema.

## 4. What is ours vs. off-the-shelf

| Off-the-shelf | Ours |
| --- | --- |
| MobileSAM / SAM 2 (Ultralytics) for promptable segmentation | **Tracking pipeline:** LK features with forward-backward check and a RANSAC similarity fit; DIS dense-flow fallback for textureless objects; guided-filter edge snapping; temporal smoothing; foreign-object trimming using other tracks and the hand matte |
| Depth Anything V2 (transformers) | **Asynchronous correction:** SAM results computed on old frames are propagated to the present and accepted on agreement, confidence and failure history; a priority worker with deduplication |
| YOLO11-seg (open-vocabulary detection optional) | **Recovery:** a tracking/occluded/lost state machine; relocalisation by discriminative HSV histogram back-projection |
| MediaPipe Hand Landmarker | **Selection:** click and pointing-ray selection with dwell or pinch; ring-snap fallback; background-likeness rejection; name grounding against detections |
| Claude tool use | **Scene graph:** 20 validated tools; per-object effect stacks; undo/redo; local parser fallback |
| Web Speech API / faster-whisper | **WebGL2 compositor:** luminance-preserving recolour; depth+gradient normals with procedural environment maps for metals; refractive glass with Fresnel; procedural fire with heat haze and light spill; glow and electric arcs; levitation and resize with a clean background and synthetic contact shadows; freeze; stylisation; a temporal background model with pull-push and clone-stamp hole filling; hand-matte occlusion ordering |
| | **Evaluation:** a synthetic GT benchmark, metrics, baselines, an ablation, live GT annotation, CSV export |

## 5. Limitations

- **Depends on lighting and motion speed.** When the tracking frame rate drops (≈ 5 fps on a CPU-starved laptop),
  fast motion makes the mask lag behind the object. Effects that cut the object out (resize, levitation) can then
  briefly leave a sliver of the original object or show desk inside the mask. The 4090 keeps tracking near camera
  rate.
- **Full occlusion.** No mode tracks through a full occlusion. `flow+sam` recovers afterwards; `flow` alone does not.
  Long occlusions by an object of similar colour can cause a wrong re-lock, which the user can fix by clicking the
  object again.
- **Removal, levitation, resize and glass need what is behind the object.** They are convincing with a calibrated
  clean plate and a fixed camera. Without one, hole filling is plausible on textured desks but visible on
  structured backgrounds. Moving the camera invalidates the plate.
- **Shadows.** Original contact shadows are removed only if they fall inside the dilated mask or the clean plate
  covers them. Synthetic shadows are 2D, built from mask shape and estimated height.
- **Materials are illusions.** Metal and glass use monocular relative depth and image gradients for normals, plus a
  procedural environment. They are not physically accurate reflections or refractions, and thin or specular
  objects produce noisy normals.
- **Gesture selection** requires MediaPipe to detect the hand. Pointing rays are approximate, so the dwell or
  pinch confirmation and the click fallback exist for that reason.
- **Generative edits** (`generate_object_edit`) are applied to the object as a 2D similarity warp. Large 3D
  rotations, strong viewpoint changes and occlusions break the illusion until a regeneration. It is off unless
  `RS_GENEDIT_MODEL` is set and has not been benchmarked on the 4090 yet.
- **Not yet validated on the target hardware:** CUDA, SAM 2 memory tracking, live Claude tool calling, Whisper
  transcription, generative editing, and real webcam and microphone sessions. The numbers above are from an M2 and
  a synthetic benchmark.
- **The synthetic benchmark is a proxy.** Its objects are mostly rigid and textured procedurally. Real-world numbers
  should be collected with `--video/--annotations` and the in-app GT annotation tool.
