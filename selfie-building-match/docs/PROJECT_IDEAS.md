# Demo-first computer vision project ideas

For this project, the main question is: **will the audience enjoy watching the result appear?** Model training is optional. A pretrained model, classic CV, or a mix is fine if the demo has a clear visual payoff and the CV is easy to explain.

## 1. Architecture Twin — selfie to building match

**Live demo:** take a selfie, get a dramatic reveal of the building that shares its visual vibe, then scrub a face/facade morph and see the features that drove the match. Finish with a shareable “Your architecture twin” poster.

**Why it works on stage:** the input is personal, the result is surprising, and the reveal can be funny. The current prototype already handles local selfie capture and ranks a user-provided building gallery. The next high-value work is making the reveal memorable: large matched images, a short transition, a clear match explanation, and a prepared gallery so the demo never depends on finding images live.

**CV underneath:** face detection; compare color, symmetry, texture, and edge patterns. Treat it as a playful visual analogy, not identity recognition. A pretrained image embedding can be an optional comparison.

**Scope:** good one-person course project. Collect a small, licensed facade gallery and get a few people to vote on the funniest or most convincing matches.

## 2. Turn one photo into a tiny 3D world

**Live demo:** upload a photo, separate it into depth layers, then drag the mouse to move a virtual camera and reveal parallax. Add a “miniature diorama” mode with a rendered depth map.

**Why it works on stage:** the audience sees a flat image gain depth immediately. It works with the presenter’s own photo and makes for a strong before/after.

**CV underneath:** pretrained monocular depth estimation plus image segmentation and layer compositing; no model training required.

**Scope:** medium. Limit the first version to a few layers and short-range camera motion so missing pixels at the edges do not dominate.

## 3. Point at a place, see its past and present

**Live demo:** aim a camera at a landmark or street corner, find an old photo from a prepared collection, align the two views, and reveal the change with a swipe or dissolve.

**Why it works on stage:** familiar places transform in front of the audience; the historical story gives the visual result context.

**CV underneath:** local feature matching, homography estimation, and image blending. A small, curated set of locations avoids needing a huge dataset.

**Scope:** medium, depending on finding and licensing historical photos. Keep the demo to a few known locations.

## 4. A hand becomes a live visual instrument

**Live demo:** move hands in front of the webcam to sculpt a colorful particle field, draw glowing trails, or control a live music visualizer. A pinch can grab and reshape the effect.

**Why it works on stage:** it is interactive, immediate, and fun to let someone in the audience try. It needs no prepared image input.

**CV underneath:** hand landmarks or segmentation, gesture recognition, smoothing, and real-time graphics. This is feasible with a pretrained hand tracker; focus effort on making the visual response feel excellent.

**Scope:** small-to-medium. Avoid building another drawing canvas; make the output an expressive visual effect.

## 5. Make a photo into a movie poster with live cutouts

**Live demo:** take a group photo, automatically cut out each person, arrange them at different depths, then create a parallax poster with animated lighting and a title.

**Why it works on stage:** it turns the audience into the subject and produces a polished artifact they can keep.

**CV underneath:** person segmentation, matting, and depth ordering. Pretrained segmentation is enough; the project work is in handling hair, overlaps, and making the composite look intentional.

**Scope:** medium. Start with one or two people against a simple background.

## Recommendation

Keep **Architecture Twin** if you want the most unusual concept and a playful personal reveal. Choose **Tiny 3D World** for the strongest visual transformation, or **Live Visual Instrument** for the most interactive presentation. Whichever idea you choose, spend time on the reveal, transitions, and a reliable prepared demo path; those will matter more to the audience than training a model from scratch.

## Dataset starting point

If Architecture Twin grows into a facade-understanding project, the [CMP Facade Database](https://cmp.felk.cvut.cz/~tylecr1/facade/) includes annotated facade images. The annotations could help identify windows, doors, and symmetry cues for richer match explanations.
