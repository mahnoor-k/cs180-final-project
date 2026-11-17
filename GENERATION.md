# Sketch → image → 3D

## Start

Requires Node.js 22+ (installed on this laptop). No npm installation is needed for the application.

1. Create a fal.ai account and API key with credits: https://fal.ai/dashboard/keys
2. Copy `.env.example` to `.env` in this folder. Enter the key after `FAL_KEY=`. Do not put the key in app.js or send it in chat.
3. Run `npm run dev` from this folder; open http://127.0.0.1:8002.
4. Draw, describe what you drew, choose a finish, and click Generate image.
5. Accept or retry the same sketch; download the PNG. The original sketch stays editable.
6. For 3D, choose Isolated object for 3D when generating the image, then click Make 3D model. Drag the viewer to rotate; download GLB. Textures are optional and cost more.

Run `npm run dev` for generation and drawing; `npm start` runs without watch mode.  The server also serves the hand-tracking app. It binds only to this computer and does not serve `.env`, source backend files, or backup folders. API keys remain in the backend. Do not expose this development server publicly.

## Models and data

- 2D: fal-ai/flux-general, FLUX.1 dev with EasyControl `hedsketch` spatial guidance. This hosted alternative replaces the proposed SD1.5 Scribble checkpoint for this implementation. Prompt and a neutral black-on-white replay of strokes are sent to fal.ai. Drawn colors are not input color constraints: describe desired colors in the prompt.
- 3D: fal-ai/hunyuan3d/v2/mini/turbo, using the generated image. Results include a GLB mesh. Unseen surfaces are inferred, and thin structures can fail.
- Viewer: Google model-viewer 4.0.0, loaded from jsDelivr. Downloads still work if the viewer fails.
- Webcam frames are processed locally by MediaPipe and are never included in generation requests.
- Generation and downloads require internet; provider requests use account credits. Check provider pricing before use. This app never submits a job automatically.
- Jobs live in server memory. Keep the page open while generating; restarting loses access to existing results. Download files before restarting. A 20-minute timeout does not cancel the remote job; check your provider dashboard before resubmitting. No automatic retries can silently create additional charges.
- Retry uses the same captured sketch, description, style, and strength with a newly sampled seed. Generate image captures the current canvas instead.
- Accept marks the preview as accepted; it does not destructively replace your drawing. Download PNG saves the generated result. The original Save PNG button still saves the drawing.

## Fine-tuning later

Start with pretrained output. If style consistency needs improvement, train a FLUX-compatible style LoRA on a separate GPU machine with licensed/captioned examples and held-out sketches. Set `FAL_LORA_PATH` in `.env` to the compatible LoRA URL/path, then restart. This integration supports applying that adapter; it does not train one. SD1.5 and SDXL LoRAs are not compatible with this FLUX endpoint. Do not train a 3D model for the initial prototype.

## Verification

`node --test server.test.mjs gestures.test.mjs tracker.test.mjs`

Server tests mock provider responses; they verify payloads, queues, assets, errors and secret-file protection, not real model quality. A funded FAL_KEY is required for a real end-to-end model test.

API references:

- https://fal.ai/models/fal-ai/flux-general/api
- https://fal.ai/models/fal-ai/hunyuan3d/v2/mini/turbo/api
- https://fal.ai/docs/api-reference/inference-api/queue/submit
