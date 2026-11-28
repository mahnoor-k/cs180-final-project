# Framebreak: turn the room into a movie poster

## The live demo

1. Take a group photo in the room (or pick a prepared photo if the camera fails).
2. The app cuts people out and shows the masks briefly as a visual “behind the magic” moment.
3. It assigns people to foreground, middle, and background planes, lays them over a dramatic poster, and animates a light sweep.
4. The audience moves the mouse to create parallax, enters a title and genre, then saves the finished poster.

The payoff is a recognizable photo of the audience becoming a polished artifact in under a minute. The transition from raw photo to poster should be the hero moment; model metrics stay behind an optional “how it works” view.

## CV pipeline

- Detect people and produce a separate mask per person. A panoptic / instance segmentation model is a better fit for groups than a single foreground-removal mask.
- Refine the mask edges with a matting pass where possible, especially around hair and clothing.
- Estimate rough depth from the people’s relative size and vertical position, then allow a simple manual depth adjustment.
- Composite each RGBA cutout over a generated graphic background and animate the layers with small camera offsets.

Transformers.js documents browser pipelines for image segmentation and background removal, including the `Xenova/detr-resnet-50-panoptic` and `Xenova/modnet` examples. Models can run in the browser, so the photo need not be uploaded to an inference server. The first model download still needs a network connection. [Transformers.js vision pipelines](https://huggingface.co/docs/transformers.js/en/api/pipelines)

## Scope that keeps it feasible

Start with one or two people in front of a plain background. Give each person a distinct border/glow and a manually adjustable depth slider. Use three designed poster templates and export PNG. Add multi-person crowd handling only after those paths work.

Group photos with overlapping people and complicated hair are the main risk. Build a graceful demo path: show a sample image and let the presenter correct a mask with an erase/restore brush if the automatic cutout misses.

## What to evaluate

- Can a first-time participant finish a poster in 60 seconds?
- Ask viewers to rate the cutouts and the final poster separately; this distinguishes CV quality from graphic-design quality.
- Compare automatic masks with hand-corrected masks on a small set of consented photos. Report boundary quality and common failures, then show one failure and its correction.

## Demo staging

Prepare a known good photo and poster template as the backup. Make the first screen a single large **Take group photo** button. Keep the segmentation mask reveal short, then spend most of the presentation on parallax and the export. The saved poster is the takeaway.

## Prototype decision

This concept has the strongest “the audience becomes the output” reaction and a tangible deliverable. It has more image-quality risk than Architecture Twin: segmentation artifacts are immediately visible, so test the exact room lighting and camera before committing to it.
