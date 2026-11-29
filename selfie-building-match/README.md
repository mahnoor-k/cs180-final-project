# Face to Facade

A small computer vision project that answers a playful question: **which building facade looks most like my selfie?** Upload a selfie and a set of facade photos; the app detects the largest face and ranks the buildings by visual resemblance.

This is a visual “vibe match,” not identity recognition or a claim that faces and buildings are semantically alike. The app compares interpretable image properties: color distribution, local edge patterns, symmetry, edge density, and aspect ratio. The selfie is processed in memory by the local app and is not saved.

## Run locally

Requires Python 3.10 or newer.

```bash
python -m venv .venv
source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt
streamlit run app.py
```

Open the local URL printed by Streamlit. Take or upload one selfie and upload a gallery of facade photos. The app shows the top matches, lets you tune the matcher weights and scrub a face-to-facade blend, explains the strongest shared cues, and creates a downloadable Architecture Twin poster.

## How the matcher works

1. OpenCV's Haar cascade finds the largest frontal face and crops it with a small margin.
2. The face and each building image are resized to the same square working size.
3. For each image, the app computes a normalized HSV color histogram, HOG descriptor, left-right symmetry score, edge density, and aspect ratio.
4. It ranks the buildings using a weighted similarity score. The weights are visible in `matcher.py` and can be tuned.

The demo is designed around the reveal: a face-to-facade morph, a “why these two?” explanation, and a poster the participant can save. The deliberately simple baseline leaves room to compare it with a pretrained embedding model and test which features align with human judgments of “looks like.”

## CV project question and evaluation

**Question:** Can low-level visual features make a face-to-facade retrieval result that people find recognizable or entertaining?

**Experiments:**

- Compare color-only, shape-only, and combined feature rankings.
- Ask participants to rate whether the top result feels like a good match; report top-1 agreement and rank correlation against human votes.
- Check sensitivity to lighting, selfie background, face crop, and facade viewpoint.
- Compare the handcrafted baseline with a pretrained image-embedding baseline if time allows.

Use a small, consented set of selfies and a documented facade gallery. Do not use this project to identify people. Keep the selfie local and delete it after the demo.

## Project structure

```text
selfie-building-match/
├── app.py             # Streamlit camera/upload flow and match gallery
├── matcher.py         # Face crop, visual descriptors, ranking
├── requirements.txt
└── docs/
    └── PROJECT_IDEAS.md
```
