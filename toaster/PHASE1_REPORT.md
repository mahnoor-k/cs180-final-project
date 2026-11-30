# Phase 1 Report: You Look Like a Toaster

Status (2026-11-26). Executed:
- Literature review; dataset audit; query set.
- 64 retrieval configurations: 30 frozen descriptors plus their 30 domain-centred versions, and 4 non-feature
  baselines, over 30 queries and a 4,512-image gallery.
- Contact sheets for every query; automatic diagnostics; tone-shortcut diagnostic; a 42-object geometry-oracle
  pilot.

**No human evaluation has been run.** All qualitative statements below are the assistant's own visual judgements on
development queries, labelled *(observation)*. Numbers are copied from `results/phase1/`.

## 1. What was done

| Item | Output |
|---|---|
| Related work, checked against sources | [RELATED_WORK.md](RELATED_WORK.md) |
| Faces in Things audit: 4,537 annotated images → 4,512 in the gallery | [DATASET_AUDIT.md](DATASET_AUDIT.md), `results/phase1/audit/`, `figures/phase1/audit_*.jpg` |
| Queries: 30 London Set photos (12 people × neutral/smiling frontal + 3 × three-quarter), CC BY 4.0, consented | `data_manifest/queries.csv`, `figures/phase1/queries_landmarks.jpg` |
| Human reference set (348 photos of 87 *other* London participants), used only for domain statistics | `data_manifest/human_ref.csv` |
| Frozen descriptors: pixels, HOG, edge pyramid, Gabor, VGG (GAP/spatial/Gram), CLIP, DINOv2 (CLS/mean/spatial/block 7), Baseline H | `cache/toaster/features/` (3.0 GB) |
| Ablations: grayscale, letterbox crop, full image | same |
| Exact top-5 retrieval and diagnostics | `results/phase1/retrieval/{topk,diagnostics,method_overlap,tone_diagnostic}.csv` |
| Contact sheets, all 30 queries × 13 methods (raw and domain-centred) | `figures/phase1/sheets/`, `figures/phase1/sheets_dc/` |
| Top-1 overview grids | `figures/phase1/overview_{raw,dc}_{1,2}.jpg` |
| Geometry oracle pilot | `results/phase1/geometry/`, `figures/phase1/geometry_oracle_{1,2}.jpg` |

**Baseline H (Faces in Things doppelgängers).**
- The paper's fine-tuned animal + pareidolia RetinaFace is **not public**: the repository holds only the dataset
  loader, and issue #2 asking for the models has no reply.
- The paper never describes a retrieval procedure beyond pooling the shared features over the box. We implement
  that descriptor with the public WIDER FACE RetinaFace weights (MobileNet0.25 and ResNet50), using cosine
  similarity. This is a *partial* reproduction.
- The published result is one qualitative example (dog → wood knot), so there is no published number to match.

## 2. Quantitative diagnostics (automatic, not quality measures)

Selected methods; the full table is in `diagnostics.csv`. "+dc" = domain centring (§4).

| Method | Expression agreement @5 | Distinct items in all top-5 lists | Distinct top-1 (of 30) | Most repeats of one item | Top-5 overlap: same person, other expression | Top-5 overlap: other person, same expression |
|---|---|---|---|---|---|---|
| random | 0.41 | 0.99 | 30 | 2 | 0.00 | 0.00 |
| same expression (random) | 1.00 | 0.97 | 28 | 2 | 0.00 | 0.00 |
| pixels 32² | 0.41 | 0.31 | 13 | 18 | 0.68 | 0.19 |
| HOG | 0.47 | 0.33 | 13 | 13 | 0.45 | 0.14 |
| VGG relu4_1 4×4 | 0.43 | 0.16 | 9 | 29 | 0.73 | 0.39 |
| CLIP ViT-L/14 | 0.53 | 0.35 | 17 | 14 | 0.38 | 0.13 |
| DINOv2 CLS | 0.50 | 0.17 | 9 | 15 | 0.46 | 0.27 |
| DINOv2 patches 4×4 | 0.35 | 0.09 | 5 | 28 | 0.71 | 0.52 |
| Baseline H (R50) | 0.41 | 0.10 | 5 | 30 | 0.76 | 0.70 |
| CLIP +dc | 0.48 | 0.80 | 24 | 5 | 0.19 | 0.00 |
| DINOv2 CLS +dc | 0.48 | 0.52 | 18 | 6 | 0.23 | 0.07 |
| DINOv2 patches +dc | 0.45 | 0.39 | 16 | 11 | 0.47 | 0.10 |
| Baseline H (R50) +dc | 0.49 | 0.51 | 17 | 9 | 0.18 | 0.07 |

Expression agreement for random retrieval is 0.41, because 79% of the gallery is Neutral or Happy.

* **Hubness.** Several raw deep descriptors return almost the same objects for everyone:
  - Baseline H: one object is in the top 5 of all 30 queries, and another is top-1 for 14.
  - DINOv2 patches: 5 distinct top-1 objects in total.
  - VGG relu4_1 4×4: one object is top-1 for 13 queries.
* **Methods disagree almost completely.** Mean pairwise top-5 overlap between methods is 0.02; the maximum is 0.26
  (DINOv2 CLS vs DINOv2 patches).
* **No method changes much when the same person changes expression.** For every frozen descriptor, the top-5
  overlap between one person's neutral and smiling photos is far higher than between different people with the
  same expression. Results follow the photo (hair, skin, lighting), not the expression.
* **Expression agreement is close to chance for everything except CLIP** (0.53 vs 0.41), and CLIP's comes from
  semantic smiley/emoji matches *(observation)*.
* **Tone shortcut.** Spearman correlation across queries between the luminance of the face region and that of the
  retrieved objects (`tone_diagnostic.csv`; n = 30 with paired photos, so the effective n is about 15; random
  baselines −0.13 to 0.16):
  - Above 0.36: DINOv2 CLS 0.47; DINOv2 patches 0.37 (grayscale 0.51); VGG Gram 0.55 (0.69 +dc); pixels +dc 0.47;
    HOG +dc 0.44; DINOv2 block 7 +dc 0.50.
  - Near zero: CLIP, edge pyramid, Gabor.
* **Cost.** Each query takes 0.5–9 ms over 4,512 items (exact matrix product). Extracting all variants for the
  gallery took about 30 min on an RTX 4070 Laptop GPU, mostly CPU-side HOG/edge descriptors.

## 3. Qualitative findings *(observations, development queries)*

* **Raw deep features find "the most human-looking object", not a look-alike.** DINOv2, VGG and Baseline H return
  carved watermelons, sculptures, a Toby jug, statues, drawings titled "Facial Expressions" and a dog with a "human
  face" (`examples_failures.jpg`, `overview_raw_*.jpg`).
* **CLIP matches expression *concepts*.** Smiling queries get emoji and smiley plates; the match is semantic, not
  specific to the face.
* **Pixels, HOG and edges match tonal or edge layout.** They pick dark blobs on grey and textured rocks. The results
  vary more but rarely read as a face match.
* **Head pose transfers.** Three-quarter queries retrieve profile rock faces and statues under several methods.
  This is the clearest case of *geometric* resemblance among the frozen features.
* **Serious failure mode: skin tone.**
  - Several methods return dark or brown objects for darker-skinned queries. Some are caricature-like faces (a dark
    "alien" face, a cartoon face made of blackberries for CLIP +dc).
  - For a "you look like…" app this is unacceptable regardless of intent. It must be measured and mitigated before
    any demo.
  - These pairings are deliberately left out of the showcase figures; they are visible in the full contact sheets.
* **The gallery limits what is possible** ([DATASET_AUDIT.md](DATASET_AUDIT.md)).
  - About two thirds are rock/tree faces or food arranged into faces; only 13% are buildings, vehicles or
    appliances.
  - 44% are deliberately designed faces, which act as generic "face" hubs.
  - Only 5% are rated Amusing = Yes.

## 4. Domain centring

Subtracting each domain's mean descriptor before cosine similarity is a simple, known idea from cross-domain
retrieval (related to hubness reduction and CSLS, Conneau et al. 2018). It is not claimed as new here.
- The human mean comes from the disjoint 87-person reference set; the object mean from the gallery.
- **Effect:** distinct top-5 items rise from 9–35% to 39–80%, design bias falls, and identical results across
  different people disappear (overlap ≤ 0.11).
- **No effect on the main failure:** results still barely react to expression, and for some descriptors the tone
  correlation increases (pixels, HOG, DINOv2 block 7), because brightness becomes the main remaining difference.
- *(observation)* Matches look more varied and occasionally capture the expression (129-smiling → grinning pear),
  but most do not read as resemblance.

## 5. Geometry oracle pilot

Setup:
- **Gallery:** 42 object faces with clear eyes and mouth, out of 72 stratified easy-to-spot candidates.
- **Annotation:** eye centres, mouth corners and mouth centre, read off gridded crops **by the assistant**
  (unverified; `data_manifest/geometry_annotations.csv`).
- **Humans:** RetinaFace eyes and mouth corners, plus an assistant-annotated mouth centre.
- **Features:** mouth width, eye–mouth distance, mouth offset and curvature in an eye-aligned frame normalised by
  interocular distance. Masked standardised distance.

| Method (42-object gallery) | Top-5 overlap: same person, other expression | Top-5 overlap: other person, same expression | Retrieved "Happy" rate: smiling / neutral queries | Distinct top-1 |
|---|---|---|---|---|
| geometry (absolute) | 0.74 | 0.57 | 0.11 / 0.05 | 6 |
| **geometry, domain-relative** | **0.15** | **0.13** | **0.52 / 0.21** | **22** |
| CLIP +dc | 0.29 | 0.13 | 0.47 / 0.36 | 18 |
| DINOv2 CLS +dc | 0.48 | 0.25 | 0.48 / 0.36 | 10 |
| DINOv2 patches +dc | 0.51 | 0.13 | 0.55 / 0.53 | 17 |
| HOG | 0.75 | 0.52 | 0.43 / 0.43 | 6 |
| random | 0.09 | 0.07 | 0.41 / 0.44 | 21 |

"Happy" labels are Faces in Things' own annotations, which the geometry never sees.

* **Absolute geometry fails like the deep hubs.** Human faces vary very little on the object scale: mouth width
  0.74–0.93 IOD, against a standard deviation across objects of 0.61. So every human retrieves the objects with
  average human proportions.
* **Domain-relative ("caricature") geometry works better.** It z-scores each domain separately, so a wide mouth
  *for a human* matches a wide mouth *for an object* (the norm-based caricature principle, Brennan 1985).
  - It is the only method whose results change when the same person smiles.
  - It retrieves "Happy" objects far more often for smiling queries (0.52) than for neutral ones (0.21). That is
    the largest gap of any method.
  - *(observation)* It produces some of the more convincing pairs: a door whose handle forms a smile, smile arcs,
    containers arranged in a grin.
* **Caveats:**
  - 42 objects; 12 people.
  - Assistant-made annotations.
  - Human statistics estimated from the queries themselves (transductive).
  - Masked features favour objects with missing points.
  - No human judgement yet.

## 6. Answers to the decision questions

1. **Can existing pretrained representations produce convincing human-to-object matches?** Occasionally, mostly by
   luck of expression or pose. As-is, they mainly retrieve generic face-like hubs.
2. **Can we reproduce and improve on the closest published baseline?** Only partially: the fine-tuned checkpoint is
   unreleased and the retrieval protocol unpublished. With WIDER FACE weights, Baseline H shows the strongest hubness
   (one object for every query). Domain centring removes most of it. Whether that is an *improvement in resemblance*
   is unmeasured.
3. **Does facial geometry improve perceived resemblance?** Not measured, because there are no human judgments. The
   pilot shows domain-relative geometry is the only representation that responds to expression and gives specific
   matches; absolute geometry does not.
4. **Are matches specific to the photo or just expression?** Frozen descriptors are photo-specific in the *wrong*
   way: they follow hair, skin and lighting, not configuration. Expression-level matching is weak except in CLIP
   (semantic) and relative geometry.
5. **Are the results amusing?** Some are *(observation)*. Amusingness is mostly a property of the gallery item:
   amusing-only random retrieval would beat most methods on fun alone. Needs Experiment 2 (humor preference).
6. **Is the gallery diverse enough?** Not yet measured (Experiment 4). The audit suggests the effective "everyday
   object" gallery is small: about 558 buildings, vehicles and appliances, many of them not frontal.
7. **Principal failure modes:**
   - hub objects
   - designed/realistic faces dominating
   - insensitivity to expression
   - tone/skin-tone shortcuts, including caricature-like pairings
   - text/meme images
   - profile faces vs frontal queries
8. **Simplest defensible contribution.** A *domain-relative, part-aware* representation: compare a face's deviation
   from its own domain's norm (geometry and/or part descriptors), rather than absolute descriptors. It uses frozen
   features plus a few landmarks, is interpretable, and addresses the two measured failures (hubness and
   insensitivity to expression). Novelty is in the combination and the evaluation, not the components.
9. **Does the project warrant further development?** Yes, conditionally. The relative-geometry signal is the first
   evidence that configuration can drive matches, but it rests on 42 hand-annotated objects. Phase 2 must show that
   (a) it survives human verification and human preference tests, and (b) object landmarks can be obtained at
   gallery scale.

## 7. Recommended next experiments

1. **Human evaluation, before any new method.** Build a small 2AFC page: resemblance and humour, separately.
   Compare geometry_rel, CLIP +dc, DINOv2 CLS +dc, Baseline H +dc, same-expression-amusing and random-amusing on the
   42-object subset and on the full gallery. Use team members as raters for development, and held-out raters later.
2. **Verify and extend the object annotations.** A human checks the 42, then annotates about 200, prioritising
   buildings, vehicles and appliances. Add mouth openness (upper/lower lip) and eye size.
3. **Automatic object landmarks.** Test whether DINOv2 or DIFT part correspondences, or the RetinaFace landmark
   head, can propose eyes and mouth on the gallery; measure error against step 2.
4. **New query photos from consenting participants** covering surprised, frown, squint and open-mouth (protocol in
   [SPEC.md](SPEC.md)), with a held-out set.
5. **Skin-tone safety.**
   - Report the tone diagnostic for every candidate method.
   - Prefer tone-invariant structure features.
   - Review and remove stereotyped or caricature gallery items.
   - Never ship a method that fails this check.
6. **Gallery.** Consider adding Totally Looks Like pairs (human-judged cross-domain similarity) as an external
   evaluation, and measure coverage vs gallery size.

## 8. Reproduction

See [README.md](README.md). All steps are deterministic (seed 0). Feature extraction is about 35 min on an RTX 4070
Laptop GPU; everything else takes minutes.
