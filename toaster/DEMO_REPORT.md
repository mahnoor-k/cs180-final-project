# Demo Sprint Report: You Look Like a Toaster

Sprint: 2026-11-30. Numbers updated the same day after human verification of the object landmarks.

**Launch** (from `toaster/`): `python app/server.py`. It opens http://127.0.0.1:7860; the annotation tool is at
`/annotate`.

**Status of the evidence:**
- Object landmarks are **human-verified**. All 167 proposed objects were checked or corrected in `/annotate`. The
  130 objects the assistant rejected during proposal were not reviewed by a person.
- **No human preference ratings** have been collected. Statements marked *(observation)* are the assistant's visual
  judgements.
- Numbers come from `results/demo/`. The pre-verification run (assistant-proposed landmarks) is archived in
  `results/demo/pre_verification/` and `figures/demo/pre_verification/`.

## What was built

| Deliverable | Where |
|---|---|
| Local web app: upload, webcam photo, live webcam mode, "try an example"; large top match plus 4 alternatives; full object photos with the face outlined; advanced panel (method, weighting, amusement, diversity, hub correction, landmark overlays, sources) | `app/server.py`, `app/static/index.html` |
| Automatic human landmarks (MediaPipe Face Landmarker, 478 points → eye centres, mouth corners, inner-lip midpoints, eye openness, face oval). Largest face used; friendly message when no face is found; no identity recognition | `src/human_landmarks.py` |
| Geometry descriptor, three domain normalisations, four weightings, masked distance with a minimum-coverage rule | `src/geometry.py` |
| Frozen calibration: human statistics from 174 frontal photos of 87 London participants *disjoint* from the queries | `scripts/calibrate_humans.py`, `data_manifest/human_geometry_stats.json` |
| Retrieval engine: exact NN, amusement rerank, category diversity, CSLS-style hub correction; resemblance and amusement returned separately | `src/engine.py` |
| Curated entertainment gallery | `scripts/curate_gallery.py`, `data_manifest/annotation_queue.csv` |
| Annotation tool: click in order, drag to correct, undo / mark missing / skip / back / reject, verify-and-next, progress bar | `app/static/annotate.html` (+ API in `server.py`) |
| Evaluation and figures | `scripts/eval_demo.py`, `figures/demo/{compare_*,pairs_*,examples_showcase}.jpg`, `figures/demo/app/*.png` |
| Tests | `tests/test_demo.py`, `tests/test_smoke.py` |

## Algorithm (app defaults)

1. **Landmarks.** MediaPipe returns the largest face; we keep eye centres, mouth corners, the upper and lower
   inner-lip midpoints, eye openness and the face-oval box. Object faces have the same six points, annotated by hand.
2. **Features.** Everything is measured in an eye-aligned frame: origin between the eyes, x along the eye line, unit
   length = interocular distance. Translation, scale and in-plane rotation therefore cancel. The nine features are:

   | Feature | Definition |
   |---|---|
   | mouth width | corner-to-corner distance |
   | mouth openness | vertical gap / mouth width |
   | mouth curvature | height of the mouth corners above the mouth centre / mouth width (smile > 0) |
   | eye-to-mouth distance | vertical distance from the eye line to the mouth centre |
   | mouth offset | horizontal offset of the mouth centre (asymmetry) |
   | mouth tilt | angle of the mouth line relative to the eye line |
   | eye openness | lid gap / eye width |
   | eye spacing / face width | needs the face box |
   | face height / width | needs the face box |

   Objects have no eye-openness annotation, so that feature is masked out.
3. **Domain standardisation.** Each feature becomes (value − domain mean) / sqrt(domain std² + (0.25 · object
   std)²).
   - Human statistics are frozen, from the disjoint reference participants.
   - Object statistics come from the gallery.
   - A face therefore matches an object when both deviate from their own domain's average in the same way.
4. **Weighted distance (mouth weighting).** Mouth width, openness and curvature count ×2; eye–mouth distance and
   mouth tilt ×1; everything else ×0.5. Distance = weighted mean squared difference over the features both faces
   have. Objects covering less than 60% of the weighted features are excluded.
5. **Hub correction (CSLS-style, Conneau et al. 2018).** Subtract 0.5 × the object's mean distance to its 10 nearest
   faces in the human reference set. This penalises objects that are close to everyone.
6. **Exact top-5 search.** The amusement preference (only reranks the 25 best geometric matches) and category
   diversity are **off by default**; both are sliders under "Advanced".

## Gallery

The curated gallery is deliberately optimised for **entertainment**, not representativeness. The full 4,512-image
research gallery is untouched.

1. **Automatic proposal.** CLIP zero-shot over 13 everyday-object prompts vs 12 exclusion prompts (human faces,
   statues, caricatures, masks, food art, fruit, rocks, trees, animals, toys, memes, emoji). Not hard to spot; ≤ 2
   faces; ≤ 35 per object type; top 240 → `annotation_queue.csv`.
2. **Assistant screening.** The assistant screened 225 new candidates plus the 72 Phase 1 candidates (297 rows) and
   rejected 130: weak or ambiguous faces, no mouth, people visible, unsuitable content, memes or text.
3. **Human verification.** A person verified and corrected all 167 remaining objects in `/annotate`.
4. **Demo gallery rule.** Only *accidental* faces (Faces in Things label). In testing, designed faces became hubs.
5. **Result: 144 objects:**

   | Category (auto) | Objects |
   |---|---|
   | appliance/electronics | 67 |
   | household | 35 |
   | building | 23 |
   | clothing/bags | 11 |
   | outdoor | 5 |
   | vehicle | 3 |

   Vehicles are scarce in the source dataset.

**Candidate for removal:** `000009234.jpg`, a watermarked "SALAD PLATE" food photo. It was verified, but it is a
food-art image with text, and it is now one query's top match. Reject it in `/annotate` if it is unwanted.

## Method comparison (30 development queries, verified landmarks, same 144 objects for every method)

| Method | Distinct top-1 (of 30) | Distinct top-5 items | Overlap: same person, other expression ↓ | Overlap: other people, same expression ↓ | "Happy" objects for smiling / neutral queries | Object mouth curvature, smiling / neutral |
|---|---|---|---|---|---|---|
| Geometry, raw | 7 | 12% | 0.59 | 0.57 | 0.21 / 0.16 | 0.023 / 0.008 |
| Geometry, centered | 6 | 16% | 0.46 | 0.35 | 0.24 / 0.16 | 0.043 / 0.016 |
| Geometry, standardized | 18 | 41% | 0.16 | 0.07 | 0.21 / 0.09 | 0.065 / 0.017 |
| Standardized, mouth weights | 18 | 37% | 0.16 | 0.12 | 0.23 / 0.07 | 0.067 / 0.009 |
| **Standardized, mouth weights, hub correction (app default)** | **21** | **43%** | **0.15** | **0.06** | **0.27 / 0.09** | **0.069 / 0.013** |
| CLIP + domain centring (Phase 1 baseline) | 20 | 46% | 0.37 | 0.04 | 0.27 / 0.15 | 0.113 / 0.056 |

The balanced and expression-sensitive weightings are in `results/demo/eval_diagnostics.csv`.

Reading:
- **Raw and centered geometry collapse onto a few objects.** One object is top-1 for 11 of 30 queries under raw
  geometry.
- **Domain standardisation is what makes matches specific.**
- **Mouth weighting plus hub correction gives the strongest response to smiling.**
  - "Happy" objects: 27% for smiling vs 9% for neutral queries.
  - Mouth curvature of retrieved objects: about 5× higher for smiling queries.
  - Variety: the 12 smiling frontal queries get 11 distinct top-1 objects, none more than twice (raw geometry: 5
    distinct, one object 5 times).
- **CLIP + dc is about as diverse but follows the photo.** Its same-person overlap is 0.37 vs 0.15.
- Verification changed the numbers only modestly; the ordering of methods is unchanged
  (`results/demo/pre_verification/`).

*(observations, `figures/demo/pairs_std_mouth_hub.jpg`, every frontal query)*
- Smiling photos retrieve grins: a scooter, a hinged handle, a painted street grin, a wood knot, a USB charger.
- Neutral photos retrieve flat or "O" faces: outlets, sockets, a building with round-window eyes, a cap.
- Showcase pairs (`examples_showcase.jpg`, assistant-selected after viewing all results):
  - outlet "gasp" → handle grin
  - cap → grinning scooter
  - building → painted grin
  - wall socket → USB-charger face
- The matches carry expression more than individual face shape. The gallery has few big-grin objects.
- Tone is not an input. The geometry uses landmark positions only, so the Phase 1 skin-tone shortcut cannot arise
  from appearance. Landmark detection itself can still fail differently across faces; this was not measured.

## Limitations

* **No human preference evaluation.** The diagnostics above are not perceived-resemblance or humour measurements.
* **Development queries only.** The 30 London photos (neutral/smiling, studio lighting) were used to choose the
  defaults. Surprised, frown, squint and open-mouth expressions are untested.
* **Webcam/live mode** was implemented but not tested with a real camera. Upload and example modes were tested end
  to end in headless Chrome.
* **Licensing.** Gallery images are classroom-only (LAION-derived web images). The repository is private.

## Next steps

1. **Expand the gallery:** more of the 470 filtered candidates (`curate_gallery.py --n`), especially buildings and
   vehicles; re-check the assistant-rejected objects.
2. **Make results funnier:** amusement-weighted reranking, caricature-style exaggeration of the standardised
   features, diversity, feature weights.
3. **Test with consenting teammates' photos** (more expressions) and run a blinded 2AFC test for resemblance and
   humour separately.
