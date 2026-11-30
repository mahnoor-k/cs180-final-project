# Related Work: Cross-Domain Facial Resemblance Through Pareidolia

Checked 2026-11-26. "Verified" means the paper, repository or page was opened and the cited content was read.
Items marked *(search summary only)* were confirmed to exist with the stated venue and authors, but their full text
was not read.

## 1. Closest prior work: Seeing Faces in Things (Hamilton et al., ECCV 2024)

Mark Hamilton, Simon Stent, Vasha DuTell, Anne Harrington, Jennifer Corbett, Ruth Rosenholtz, William T. Freeman.
arXiv:2409.16143; ECCV 2024; project page https://mhamilton.net/facesinthings; repository
https://github.com/mhamilton723/FacesInThings (MIT License). **Verified** (paper HTML, project page, repository).

* **Dataset.** About 5,000 web images from LAION-5B, collected by CLIP retrieval for queries such as "pareidolia" and
  "[object] looks like a face". Images are downsampled to 512×512 with white padding. Faces are annotated with boxes
  and attributes: face present, difficulty, accident/design, emotion, person/creature type, perceived gender,
  amusing, common, flags. Our audit found 4,537 annotated images and 4,827 image files ([DATASET_AUDIT.md](DATASET_AUDIT.md)).
* **Model.** RetinaFace (MobileNet0.25 and ResNet50) fine-tuned on WIDER FACE, AnimalWeb and Faces in Things. Main
  finding: fine-tuning on animal faces roughly doubles pareidolic face detection. Section 4.2 / Fig. 7 extracts
  "multi-scale features from the animal and pareidolia fine-tuned RetinaNet shared feature layer before the
  application of the classification and regression heads" and **average-pools them over each face box** for a t-SNE.
* **Doppelgängers.** The paper text never says "doppelgänger" or describes a retrieval experiment. The project page
  says only: "We can even use the deep feature representation of our trained animal and pareidolia detector to
  compute animal-pareidolia doppelgangers". It shows **one** example (a dog's face matched to a knot in wood).
  - Not specified anywhere: query and gallery crops, the similarity function, quantitative evaluation.
  - Not released: retrieval code.
  - Not shown: human-to-object retrieval.
* **Checkpoints.** The fine-tuned detectors are not released. The repository holds only the dataset loader. GitHub
  issue #2, "Are any of you pareidolic face detection models available for download?", has no reply.
* **What we reproduce (Baseline H).** The same descriptor computed with the *public* WIDER FACE RetinaFace weights:
  biubug6/Pytorch_Retinaface, MobileNet0.25 and ResNet50, the architecture the paper fine-tunes. We take SSH outputs
  at strides 8/16/32, average-pool them over the face box, L2-normalise each level, concatenate, and compare by
  cosine similarity. Cosine similarity is our choice, because the paper gives no similarity function.
  - Deviation 1: no animal + pareidolia fine-tuning. Reproducing it would mean training on WIDER FACE + AnimalWeb +
    Faces in Things, which is out of scope for Phase 1.
  - Deviation 2: the paper's doppelgänger result is a single image, so there is no published quality level to match.

**Consequence for novelty.** Cross-domain face-to-object resemblance retrieval via pareidolia features has already
been demonstrated qualitatively (animal → object). We found no prior work that evaluates **human → object**
resemblance retrieval with human judgments, or tests whether matches are specific to the photo beyond expression.
That is the defensible gap, but it is narrow.

## 2. Pareidolia perception and representations

* **Gupta & Dobs, "Human-like face pareidolia emerges in deep neural networks optimized for face and object
  recognition", PLOS Computational Biology 21(1): e1012751, Jan 2025** (PMC11790231). *(search summary only)*
  - Method: CNNs trained for face identification, object categorisation or both (none trained on pareidolia) are
    compared to human neural responses to pareidolia images.
  - Finding: networks trained on face identification and object categorisation together show the most human-like
    pareidolia, and they rely on "eye"-like features.
  - Released models: none found that fit our task. The relevant hint is that **eye-region structure** drives
    face-likeness in networks.
* **Alais, Xu, Wardle & Taubert, "A shared mechanism for facial expression in human faces and face pareidolia",
  Proc. R. Soc. B 288: 20210966, 2021** (PMC8261219). *(search summary only)*
  - Pareidolia images get reliable expression ratings within and between observers.
  - Their ratings show the same positive serial dependence as human faces, which suggests expression is analysed by a
    shared mechanism.
  - This motivates keeping expression-related structure, but it also warns that **expression alone may explain much
    of perceived similarity**. Hence Baseline B.
* **Wardle, Taubert, Teichmann & Baker, "Rapid and dynamic processing of face pareidolia in the human brain", Nature
  Communications 11: 4518, 2020.** *(search summary only)*
  - Stimuli: 32 illusory faces, 32 matched objects without a face, 32 human faces.
  - Finding: illusory faces evoke a face-like response that becomes object-like within about 250 ms.
  - Its matched-object design is a useful control idea. The stimulus set is not openly downloadable.
* **Villani & Maiello, Applied Vision Association Christmas Meeting 2025** (poster, in press). Face detectors predict
  how strongly people perceive pareidolia. *(search summary only)*

## 3. Cross-domain face correspondence and animation

* **Song, Wu, Fu, Qian, Loy & He, "Pareidolia Face Reenactment" (Everything's Talkin'), CVPR 2021**
  (arXiv:2104.03061, project https://wywu.github.io/projects/ETT/ETT.html). *(search summary only)*
  - Animates a static illusory face with a human talking-face video. Code is at github.com/peterzs/everythingtalking
    (official status not confirmed).
  - Relevant point: the illusory face's parts (eyes, mouth) are given as **user-specified regions/contours** rather
    than detected. This supports treating object landmarks as a manual oracle in Phase 1 rather than assuming a
    reliable cross-domain landmark detector exists.
* **Amir, Gandelsman, Bagon & Dekel, "Deep ViT Features as Dense Visual Descriptors", ECCVW 2022**
  (arXiv:2112.05814). *(search summary only)* DINO-ViT patch features localise semantic parts and transfer across
  related categories. This supports our spatial DINO baselines.
* **Tang et al., "Emergent Correspondence from Image Diffusion" (DIFT), NeurIPS 2023** (arXiv:2306.03881). *(search
  summary only)* Diffusion features match points across instances, categories and domains, beating DINO and OpenCLIP
  on SPair-71k. A candidate for part-aware matching later; heavier than our Phase 1 budget.

## 4. Human-judged cross-domain similarity

* **Rosenfeld, Solbach & Tsotsos, "Totally Looks Like – How Humans Compare, Compared to Machines", CVPR Workshops
  2018** (arXiv:1803.01485). *(search summary only)*
  - Data: 6,016 image pairs from the "Totally Looks Like" website that humans matched as visually similar despite
    differing semantics. This includes many face ↔ object pairs.
  - Finding: deep CNN features "perform very poorly" at reproducing the human pairings.
  - Relevance: the closest existing human-similarity data for our task. It is a candidate held-out evaluation set or
    gallery extension, and it is direct evidence that generic semantic features are a weak baseline. One Faces in
    Things image is itself a TotallyLooksLike screenshot (castle ↔ wall socket).
* **Caricature and sketch retrieval.** Example: WebCaricature, Huo et al., BMVC 2018, arXiv:1703.03230. 252 subjects,
  12,016 images, photo ↔ caricature identification protocols, non-commercial licence. *(search summary only)*
  - Relevant as cross-depiction *identity* retrieval, where exaggerated geometry must still match. Our task differs:
    the target is resemblance, not identity, and the gallery has no human faces.

## 5. What can be reused

| Component | Source | Status |
|---|---|---|
| Gallery images + boxes + emotion/amusing/accident/difficulty labels | Faces in Things (official archive) | downloaded, audited |
| Pareidolia-feature baseline | RetinaFace WIDER FACE weights + paper's box-pooled SSH features | implemented (fine-tuned weights unavailable) |
| Human face boxes and 5 landmarks | RetinaFace-R50 (WIDER FACE) | implemented, visually checked on all 30 queries |
| Human query photos | Face Research Lab London Set (CC BY 4.0, consented) | 30 queries (neutral + smiling only) |
| Dense part features | DINOv2 (spatial), later DIFT | DINOv2 implemented |
| Human similarity data | Totally Looks Like | not downloaded (candidate) |

## 6. What remains unsolved, and is our contribution defensible?

Unsolved:
1. Human → object resemblance retrieval evaluated with human judgments.
2. Whether retrieved objects are specific to the query photo rather than its expression category.
3. Which visual factors (coarse layout, eye/mouth geometry, edges, semantics) drive cross-domain resemblance.
4. Object-face landmarks: none in Faces in Things, and no released detector.

The most defensible contribution is **empirical and diagnostic**: a controlled comparison of representations ordered
from semantic to structural, with expression-only and random baselines, query-specificity tests, and human
judgments. A part-aware descriptor would be added only if Phase 1 shows a gap it can close. A new architecture would
not be defensible on present evidence.
