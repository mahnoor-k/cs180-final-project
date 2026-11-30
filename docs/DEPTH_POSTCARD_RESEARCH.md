# Depth Postcard: model and interaction research

Reviewed November 30, 2026. This review distinguishes published capabilities from implementation choices and does not claim to cover every available service.

## Why the earlier demo felt unresponsive

The original upload handler selected a file and showed a preview but required a separate Reveal the depth click. A successful inference did not start playback: only pointer movement changed the view. Model import happened before any event handlers were attached, and model download progress was not exposed. These combine into an experience where an upload appears to do nothing. The original inference path also passed the full DSLR image through the pipeline and ran from the main browser module.

## Available approaches

| Approach | Published capability | Fit for this project |
| --- | --- | --- |
| Depth Anything V2 Small | Relative monocular depth; the Small checkpoint has 24.8 million parameters. ONNX weights support Transformers.js. | Selected. It already fits the browser pipeline, avoids a paid API, and is small enough for a laptop experiment. |
| Transformers.js with WASM or WebGPU | Runs supported depth models in the browser. Explicit device and dtype selection are available. | Use quantized q8 WASM in a dedicated worker as a predictable baseline. WebGPU is a later performance comparison, not a promise of universal acceleration. |
| Immersity | Hosted animation API takes an image and disparity map, with camera path, duration and output controls. | Useful product reference for preview and export interaction. It introduces a hosted dependency and photo uploads, so it is not used here. |
| Depthy | Browser depth-photo viewer/editor for Lens Blur photos, with depth-map editing and animated exports. | Useful reference for immediate preview, movement adjustment, and depth inspection. It is not a drop-in modern depth estimator. |
| 3D Photo Inpainting | Layered depth representation with learned completion of color and depth hidden behind foreground objects. | More principled handling of disocclusions than a single-image shader. Adds a separate inference pipeline; not implemented in this lightweight browser revision. |
| 3D Ken Burns | Single-image depth and context completion for animated viewpoint changes using a PyTorch pipeline. | Good research baseline for more convincing camera travel; a larger integration than the browser shader. |
| Apple SHARP | Predicts a Gaussian scene from a single image. Official code supports CPU/CUDA/MPS prediction; video rendering currently requires CUDA. | Promising future scene representation, but the documented video rendering requirement does not fit this Intel-only laptop setup. |

The recommendation is an engineering judgment about the current hardware and scope, not a benchmark demonstrating that one model has the best depth accuracy.

## Changes implemented

- Photo opens immediately, then automatically starts depth processing.
- Browser-worker inference keeps navigation, cancellation and controls responsive.
- Pinned Transformers.js 3.8.1, explicit q8 WASM, single-thread runtime, and network progress messages. The first successful run downloads weights; later runs may use browser cache.
- Original DSLR image remains untouched. Browser work copy is bounded to 1600 pixels on the longest side before inference.
- Real errors, a retry button, cancellation and a three-minute processing limit replace indefinite waiting.
- Preview starts playing automatically, except when the browser requests reduced motion.
- Original, motion and depth views; three closed-loop camera paths; duration and amount controls; clickable focus depth.
- Local frame PNG, depth PNG and motion WebM exports.
- Quiet photo-editor layout: neutral surfaces, large uncropped image workspace, compact right-hand controls, no external fonts or oversized marketing header.

## Rendering limits and the supplied group photo

The supplied group stands in front of columns and doors, so relative foreground/background separation is plausible. That statement is a visual assessment, not a verified ground-truth depth measurement. Hair, glasses, overlapping bodies, dark clothes and the steps are useful stress tests for boundary quality.

The shader performs a bounded inverse depth warp with a small overscan crop. It does not reconstruct hidden areas. This can reduce distracting edges but cannot eliminate stretching at depth boundaries. Use restrained movement; turning up the slider cannot create missing scene content. Original mode preserves the unwarped preview for comparison.

No individual is identified, and no photo is sent to a model service. The browser requests library/model assets from jsDelivr and Hugging Face.

## Evaluation to run

Compare low and high motion on portraits, groups, interiors and landscapes. Record processing time after a fresh download and after caching, depth boundary quality, export success and visual artifacts. Compare q8/WASM to a compatible WebGPU variant on actual supported hardware before changing the default. Compare shader warping with a layered/inpainting approach if larger camera movements become essential.

## Primary references

- Depth Anything V2 code and model sizes: https://github.com/DepthAnything/Depth-Anything-V2
- Browser-compatible checkpoint and usage: https://huggingface.co/onnx-community/depth-anything-v2-small
- Transformers.js WebGPU and runtime selection: https://huggingface.co/docs/transformers.js/guides/webgpu
- Transformers.js dtype selection: https://huggingface.co/docs/transformers.js/guides/dtypes
- Immersity animation API: https://docs-api.immersity.ai/reference/transactioncontroller_generateanimation-1
- Depthy source: https://github.com/panrafal/depthy
- 3D Photo Inpainting paper and demos: https://shihmengli.github.io/3D-Photo-Inpainting/
- 3D Ken Burns implementation: https://github.com/sniklaus/3d-ken-burns
- SHARP official implementation and requirements: https://github.com/apple-aiml-research/ml-sharp
