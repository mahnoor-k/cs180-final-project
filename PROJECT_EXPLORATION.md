# Depth Postcard: make a still photo feel like a tiny world

## The live demo

1. Take or upload a photo with a clear foreground subject and background.
2. Show the inferred depth map for a beat, then reveal the photo as a layered 3D postcard.
3. Drag to move the camera; the near and far parts shift by different amounts, creating parallax.
4. Try a “miniature diorama” treatment with a tilt-shift look, frame, and downloadable short video or image.

The wow moment is a familiar photo moving as if it had been filmed by a tiny camera. The depth map is useful as an explanation but the finished scene is the main event.

## CV pipeline

- Run pretrained monocular depth estimation on one image.
- Normalize and smooth the predicted depth map; let the user reverse depth if the model gets near/far ordering wrong.
- Use the map as a displacement field in a WebGL shader to move pixels by depth as the virtual camera shifts.
- Fill exposed edges with a blurred copy of the image and keep movement small so holes stay hidden.

Transformers.js documents browser-based depth estimation with `onnx-community/depth-anything-v2-small`, including a pipeline example and depth-map output. It also documents image segmentation if the project later separates subject and background into layers. [Transformers.js vision pipelines](https://huggingface.co/docs/transformers.js/en/api/pipelines)

## Scope that keeps it feasible

Start with a single image, depth-map preview, and horizontal mouse parallax. Use a fixed 2D canvas/WebGL stage rather than building a general-purpose 3D editor. Add tilt-shift styling and export only after inference and motion work reliably.

Single-image depth is relative and can be wrong on reflective, transparent, or low-texture areas. Clamp camera movement, expose a depth-strength control, and keep one prepared photo as the backup demo.

## What to evaluate

- Ask viewers whether the animated result feels more three-dimensional than the original, and compare before/after ratings.
- Measure depth-map consistency on a small set of controlled photos with known near/far ordering.
- Test the same image at several motion amplitudes and report when edge artifacts become distracting.
- Track inference time on the actual presentation laptop; provide a precomputed-depth path if the first run takes too long.

## Demo staging

Use a photo with a person in front of a recognizable background. Show the raw image for two seconds, reveal the grayscale depth map, then sweep the camera left and right. Finish by applying the diorama frame and saving the postcard. A prepared fallback depth map keeps the reveal smooth if model initialization is slow.

## Prototype decision

This is the cleanest visual transformation and has the least data-collection work. It is a good choice if a smooth interactive result matters more than novelty. The technical challenge is making the movement look convincing while hiding the missing pixels revealed at image edges.
