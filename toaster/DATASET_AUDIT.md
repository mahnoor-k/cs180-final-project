# Dataset Audit: Faces in Things (gallery) and London Set (queries)

All numbers come from `scripts/audit_dataset.py` → `results/phase1/audit/` (executed 2026-11-26).
Figures are in `figures/phase1/audit_*.jpg`.

## Faces in Things

**Access.** The authors' loader downloads `https://aka.ms/faces-dataset`, which redirects to
`marhamilresearch4.blob.core.windows.net/pareidolia-public/FacesInThings.zip`: 352,687,602 bytes,
SHA-256 `c06b15e7…a32c2`. It unzips to `images/` + `metadata.csv`. The `metadata.csv` in the archive is byte-identical
to the one in the GitHub repository.

| Quantity | Value |
|---|---|
| Image files | 4,827 (all 512×512) |
| Metadata rows | 4,537 (all have an image) |
| Image files without metadata | 290 (listed in `unannotated_images.txt`; excluded) |
| Face boxes | 6,032 in total; 650 images have more than one box (one box marked `is_primary`) |
| Near-duplicate pairs (pHash Hamming ≤ 6) | 1 (identical pair 000007247/000007248) |
| Flags | Interesting 1,724; NSFW 16; Duplicate 3 |
| **Gallery after exclusions** | **4,512** (excluded: no face or missing label 5, NSFW 16, Duplicate flag 3, near-duplicate 1) |

**Resolution and quality.** Images were rescaled to 512×512 with white padding to keep the aspect ratio. 85% of
images have more than 5% white padding; the median is 25% of rows or columns. The median primary box covers 9.9% of
the image (5th–95th percentile 1.2%–41%). For a square box that is about 160 px on a side at the median and about
57 px at the 5th percentile. The contact sheets show watermarks (stock photo sites), collages, meme text and screenshots.

**Annotations that exist** (exact columns; meanings from the README):

| Column | Values (count) |
|---|---|
| Is there a face? | Yes 4,014 · Several 518 · No 1 · missing 4 |
| Hard to spot? | Easy 2,735 · Medium 942 · Hard 815 · missing 45 |
| Accident or design? | Accident 2,524 · Design 1,989 · missing 24 |
| Emotion? | Neutral 2,357 · Happy 1,216 · Surprised 317 · Scared 268 · Angry 160 · Sad 151 · Disgusted 39 · Other 22 |
| Person or creature? | Animal 1,036 · Other 759 · Human-Adult 729 · Cartoon 700 · Robot 579 · Alien 335 · Human-Old 216 · Human-Young 169 |
| Amusing? | No 3,215 · Somewhat 1,090 · **Yes 224** · missing 8 |
| Common? | Uncommon 2,021 · Common 1,967 · Somewhat 534 |
| Gender? | present in the file; **not used** in this project |
| boxes / is_primary / num_boxes | [x, y, w, h] in 512×512 coordinates |
| train / split | the authors' detection splits (train 3,217; split ids 0–3) |

**What does not exist.** There are no facial landmarks or part annotations (eyes, mouth), no human-to-object
similarity labels, and no per-annotator ratings or number of raters. Each attribute is a single categorical label.
The original image URLs point to a GitHub mirror (`3lbom/pareidolia`), not to the LAION source pages, so the original
photographers and licences cannot be recovered from the metadata.

## Gallery composition

Object categories come from **automatic** CLIP ViT-L/14 zero-shot labels on the full image, nine prompts. They are
unverified: the category sheet shows reasonable but imperfect labels, e.g. food art sometimes labelled
"household object".

| Category (auto) | n | % Design | % Hard to spot | % Amusing = Yes | % Yes or Somewhat |
|---|---|---|---|---|---|
| natural (rock, tree, cloud…) | 1,579 | 3% | 47% | 3.4% | 27% |
| food | 1,444 | 83% | 1% | 6.2% | 27% |
| household object | 499 | 58% | 2% | 3.0% | 31% |
| appliance/electronics | 334 | 17% | 4% | 6.3% | 36% |
| art/drawing/toy | 256 | 92% | 1% | 7.4% | 31% |
| building | 154 | 27% | 5% | 6.5% | 30% |
| clothing/accessory | 90 | 36% | 4% | 2.2% | 31% |
| infrastructure/outdoor | 78 | 64% | 1% | 5.1% | 38% |
| vehicle | 70 | 51% | 7% | 12.9% | 49% |

Observations from the numbers and the contact sheets (`audit_random.jpg`, `audit_categories.jpg`):
* **The gallery is not mostly "toasters".** About two thirds of it is natural textures (rocks, bark, often hard to
  see and often in profile) or food arranged into faces on purpose. Buildings, vehicles and appliances (the objects
  in the project pitch) together make up 13% (558 images).
* **Designed faces are a confound.** 44% of faces were made deliberately (food art, toys, drawings). They resemble
  cartoon faces, so they may match many queries for generic reasons. Both subsets are kept, and `Accident or design?`
  is recorded in every retrieval result.
* **Amusingness is rare and coarse.** Only 5% are rated "Yes". Rates are highest for vehicles (13%) and lowest for
  natural faces (3%). Emotion is also skewed: 52% Neutral, 27% Happy. Few faces are surprised (7%), angry (4%) or
  sad (3%).
* **Shortcut risks:**
  - White padding bars (85% of images).
  - Watermarks and text.
  - Context crops pulling in plates and tables (food).
  - Strong color/material differences from skin.
  - Collages with several faces where only one box is primary.

## Is 5,000 images enough? (not yet measured)

This needs the gallery-size experiment (SPEC §Phase 1 evaluation, Exp. 4) with human judgments. From the audit alone:
the effective gallery for frontal, "recognisable object" matches is much smaller than 4,512. Roughly 558 are
buildings, vehicles or appliances, and only part of those are easy-to-spot frontal faces.

## Queries: Face Research Lab London Set

DeBruine & Jones (2017), doi:10.6084/m9.figshare.5047666.v5, **CC BY 4.0**. The 102 adults "gave signed consent for
their images to be used in lab-based and web-based studies in their original or altered forms and to illustrate
research (e.g., in scientific journals, news media or presentations)".
* Downloaded: neutral and smiling, frontal and left three-quarter, 1350×1350. We did not download or use the
  demographics/attractiveness files.
* Query set (`data_manifest/queries.csv`, seed 0): 12 identities × {neutral, smiling} frontal + 3 identities ×
  {neutral, smiling} three-quarter = **30 queries**.
* Labels: expression labels are the posing condition. RetinaFace-R50 boxes and 5 landmarks were checked visually on
  every query (`figures/phase1/queries_landmarks.jpg`).
* **Gaps:** no surprised, frowning, squinting or open-mouth photos, and only two expressions per person. Covering
  these needs new photos of consenting participants (protocol in [SPEC.md](SPEC.md#query-capture-protocol)).

## Licensing and redistribution

* **Faces in Things.**
  - Code: MIT licence.
  - Images: web images from LAION-5B whose copyright stays with the original owners, with no per-image licence or
    attribution in the metadata.
  - Our handling: images are not committed or redistributed. Only file names, our derived columns and figures for
    course/research presentation are kept.
  - Before showing gallery images in a public demo, check with the course staff.
* **London Set.** CC BY 4.0 with research-illustration consent. Attribution is required, and is in every figure
  caption and in the manifest.
