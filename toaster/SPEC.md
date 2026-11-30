# SPEC: You Look Like a Toaster — Phase 1

Goal: given a photo of a human face, retrieve real photos of objects that resemble that face, in a way that is
specific to the photo and funny. Pipeline: image → features → exact nearest neighbours. Phase 1 tests whether frozen
features already work, and which visual information drives the resemblance. No training, no generation, no app.

## Data

* **Gallery:** Faces in Things (Hamilton et al. 2024), 4,512 images after audit exclusions
  (`data_manifest/fit_gallery.csv`, [DATASET_AUDIT.md](DATASET_AUDIT.md)). One item per image (the primary face box).
  No category filtering in Phase 1; subsets are analysed post hoc with the recorded labels.
* **Queries:** 30 London Set photos (`data_manifest/queries.csv`). This is a *development* set. A final held-out set
  must use different participants and must not be looked at while tuning.

### Query capture protocol

For consenting participants (team and friends), for later phases:
* Written consent stating: research use, class presentation, and whether publication is allowed. Store it in
  `data_manifest/queries_private.csv` (git-ignored) together with provenance.
* Frontal, eye level, about 1 m away, even light, plain background, phone main camera, no filters.
* Per person: neutral, closed-mouth smile, open-mouth smile, surprised (raised brows, open mouth), frown, squint,
  pout, plus one 3/4 view.
* At least 6 people, so that each expression has several different face geometries.
* No demographic data is collected or inferred.

## Preprocessing (fixed)

* **Face box:** humans: RetinaFace-R50 (WIDER FACE). Objects: the annotated primary box.
* **Crop `ctx` (main):** a square centred on the box with side 1.2 × max(w, h); grey outside the image. This
  preserves the aspect ratio: a wide face stays wide and is never stretched. Ablations: `letterbox` (only the box,
  grey padding), `full` (whole image).
* **Resolution:** deep features at 224 px; HOG/edge/Gabor at 128 px grayscale; pixels at 16/32/64 px grayscale.
* **Color:** RGB by default; ablation: grayscale for CLIP and DINO.

## Representations (Phase 1A)

Ordered from semantic to structural:

| Name | Descriptor |
|---|---|
| clip | OpenAI CLIP ViT-L/14 image embedding (open_clip `ViT-L-14-quickgelu`, `openai`) |
| dino_cls / dino_mean | DINOv2 ViT-B/14 (`vit_base_patch14_dinov2.lvd142m`, 224 px): CLS token / mean patch token |
| dino_spatial / dino_b7_spatial | last-layer / block-7 patch tokens, 4×4 average-pooled grid, per-cell L2 |
| vgg_r{4,5}_gap / _spatial | VGG-19 (ImageNet) relu4_1 / relu5_1, global average or 4×4 grid |
| vgg_gram | Gram matrices of relu1_1–relu3_1 (exploratory; relu4/5 too large to cache) |
| fit_retina_{mnet,r50} | Baseline H: RetinaFace SSH features (strides 8/16/32) averaged over the face box on the full image, per-level L2 |
| gabor | 4 wavelengths × 8 orientations, energy, 4×4 grid |
| edge_pyr / edge_global | gradient-magnitude-weighted orientation histograms (8 bins), pyramid 1+2×2+4×4 / global |
| hog | HOG, 9 orientations, 16-px cells, 2×2 blocks, L2-Hys on 128 px |
| pix16/32/64 | grayscale pixels, zero mean, unit norm (normalised cross-correlation) |

Non-feature baselines:
* **random**; **random_amusing** (only items rated Amusing = Yes).
* **expr_random** / **expr_amusing**: items with the same annotated emotion as the query's posed expression,
  random / ranked by amusingness.

Similarity: cosine on unit-norm descriptors, exact search over all items. To combine descriptors, divide each
distance by its median query–gallery distance first.

## Diagnostics (automatic; not quality measures)

* Expression agreement @1/@5.
* Amusing rate @5.
* Design rate @5.
* Hubness: unique items across all top-5 lists, maximum repeats.
* Category entropy of top-1 matches.
* Specificity: top-5 Jaccard overlap for (same person, different expression), (different people, same expression)
  and (different people, different expression).
* Query time.

## Phase 1C: geometry oracle (pilot)

Annotation:
* About 40 object faces: easy-to-spot, single box, frontal-looking, spread across categories.
* 7 points, each marked missing if absent: left eye, right eye, mouth left corner, mouth right corner, upper and
  lower mouth midpoints, face centre.
* Human queries: the same points. The eyes and mouth corners come from RetinaFace, and the upper/lower mouth points
  are annotated by hand.

Features, all scale- and translation-free because they are normalised by the interocular distance (IOD) in the eye
frame:
* mouth width / IOD
* eye-to-mouth distance / IOD
* mouth horizontal offset / IOD (asymmetry)
* mouth openness / mouth width
* mouth curvature: corner height above the mouth centre / mouth width
* eye-line tilt

Distance: a masked, standardised Euclidean distance over the features available in both faces.
Comparison: on the annotated subset only, the same queries ranked by geometry and by each frozen descriptor.

## Evaluation plan (human judgments; Phase 1 only designs it)

1. Pairwise resemblance (2AFC + tie/neither), method names hidden, left/right randomised.
2. Pairwise amusement, the same pairs, asked separately.
3. Specificity: N same-expression human photos and their top-1 objects (distinct items; if two queries share a
   top-1 object, the next unused item is taken). Raters match objects to photos; chance is 1/N.
4. Gallery size: random subsets of 250 / 500 / 1,000 / 2,500 / all (5 subsets each), judged by preference against
   the full-gallery result.
5. Ablations as in the brief.

Development feedback and final held-out evaluation use different queries and different raters.
