# Reality Studio

**A voice-controlled Photoshop for the real world.** Point at a physical object on your desk, say what you want
("turn this into gold", "make the mug float", "set the apple on fire") and the object changes in the live webcam
feed — and stays changed as you pick it up and move it. It works on *you* too ("make my hair blonde", "turn my
shirt gold", "put a crown on me") and on the room ("turn the wall behind me into a starry night sky").

CS180 (Computer Vision & Computational Photography) final project, UC Berkeley.

```
webcam ─► browser ──JPEG (≤ 640 px)──► FastAPI /ws/vision ─► MobileSAM / SAM 2 + optical-flow tracker
   │                                                         Depth Anything V2 · YOLO11-seg · YOLOE (any noun)
   │◄──────────── per-object masks + depth (binary, ~15-30 Hz) ◄─┘
   ├─► MediaPipe Hands (pointing) + MediaPipe multiclass selfie segmenter (hair / face / skin / clothes), in-browser
   ▼
WebGL2 compositor (every display frame, 60 fps):  background model → removal/levitation/resizing →
generated scene layers → material shaders (gold, chrome, glass, recolor, cartoon…) → shadows → fire / glow → hands
   ▲
voice (Web Speech / Whisper) → Claude tool calling (or local parser) → scene graph + undo/redo
                                     └─► Gemini image edit, once per command ("generate once, stick forever")
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full design and
[docs/EVALUATION.md](docs/EVALUATION.md) for methodology, metrics and results.

---

## Live mode (default page) — just talk

Open http://localhost:5180 in Chrome and speak. There is nothing to click: "make my hair blonde", "put a golden
crown on my head", "put a fireball in my hand", "make my hoodie shiny gold", "turn the wall behind me into a starry
night sky", "actually make it silver", "undo that", "undo everything".

```
mic ─► Web Speech (browser) ─► POST /api/live/command (+ a 512 px camera snapshot)
                                   └► Claude keeps a list of edits, each written as a precise edit instruction
webcam ─WebRTC─► Reactor XMAX X2.1 (realtime video editing, 1920×1088) ─► full-screen output
```

* Needs `REACTOR_API_KEY` in `reality-studio/.env` (reactor.inc → Dashboard → API Keys; new accounts get free
  credit). It is re-read on demand, so no restart is needed. The browser only ever gets a session-scoped token from
  `/api/live/token`.
* **Cost:** about $0.10/min ($0.0017/s) while a session is open. The session opens as soon as you start speaking (so
  GPU assignment overlaps Claude's thinking), closes a minute after the last edit is removed, and closes immediately
  when the tab is hidden. The top bar shows seconds and dollars. If Reactor's GPUs are busy it retries for up to
  90 s and says so.
* Claude sees a small frame of the camera, so it names targets the way the video model needs ("the man's short
  dark-brown hair"), which makes edits far stronger. "undo" and "reset" are handled locally and instantly.
* XMAX X2.1 handles recolors, materials, replacing a visible object, background swaps, styles and new things
  attached to you or an object (a crown, a fireball in your palm); the result follows you as you move. It works
  best with you in frame and decent light. It isn't pixel-exact. `RS_LIVE_MODEL=reactor/sana-streaming` selects the
  older SANA-Streaming engine, which is softer on a real webcam and weak at adding objects. The original
  studio is the precise, local alternative: **http://localhost:5180/studio.html**.

**Draw objects into the scene.** Say "let me draw" and pinch thumb and index finger to draw in the air; release to lift the pen
(MediaPipe hand tracking; a pinch with the other three fingers curled draws, a fist doesn't, and a brief tracking dropout doesn't break the line). The glowing ink is only on your screen; Reactor sees the plain camera. Hold up an open palm
(a ring fills in half a second), or just pause for about a second, and the sketch turns into a real object: Claude reads what it depicts (a heart, a lightning bolt, a crown over
your head, a sword in your hand) and where it is, and Reactor adds that object at the same place and size. Say what
it is while drawing ("a dragon") to name it. Keep drawing to add more objects; "turn it into a sword" changes the last
one in place. "stop drawing", "clear the drawing" and "undo" (removes the last line) also work. Draw mode ends once
the object appears; say "let me draw" again for the next one. The object is a video-model render, not a 3D mesh.

**Where it lands.** A drawn object snaps to what the sketch touches: on your head, face or shoulders it is worn and
moves with you; at your hand it is held; low in the frame or on a desk it rests there with a contact shadow; anywhere
else it floats in place, gently bobbing. Move it by voice: "put it on my head", "put it in my hand", "put it down",
"move it left" (your left, as in the mirror), "make it twice as big".

**Backgrounds.** "Put me on a beach", "take me to Tokyo at night": the whole room behind you is replaced (not just the
wall) and you stay sharp in front. There is one background at a time; a new one replaces the old.

**Drawings come alive.** Draw a creature (a bird, a fish, a cat) and it moves on its own: birds fly around the frame,
fish swim, animals walk along the bottom. The video model animates the wings and legs; the app steers where it goes.
"Put it on my head" makes it perch there and stop roaming.
Soft synthesized sounds and short labels mark each step. Reactor places objects from text, so positions are approximate.

Test: `node frontend/e2e/live.mjs` runs a command sequence and checks the edit list. With a key it also verifies
that Reactor streams and that "undo everything" removes the edited stream (`RS_FAKE_VIDEO=/path/person.y4m` to use a
video of a person as the fake webcam).

---

## Quick start

```bash
cd reality-studio
./scripts/setup.sh            # macOS / CPU      (add --cuda on Linux + NVIDIA, --optional for local Whisper)
cp .env.example .env          # ANTHROPIC_API_KEY (Claude), REACTOR_API_KEY (live mode), GEMINI_API_KEY (studio edits)
./start.sh                    # backend :8765 + Vite :5180 → http://localhost:5180 (live) · /studio.html (studio)
```

`./start.sh --prod` builds the frontend and serves everything from the backend on http://127.0.0.1:8765.

Use **Chrome** (best Web Speech + WebGL2 + MediaRecorder support). Allow camera and microphone access.

### AirPen image objects

Run AirPen on `http://localhost:8002` in one terminal and Reality Studio on `http://localhost:5180` in another. In AirPen, click **Put drawing in Reality** for the transparent hand drawing or **Put generated image in Reality** after image generation. Allow the popup. The image appears as a beveled 2.5D object over the camera. Pinch it with one hand to move it; pinch with two hands to resize and rotate. Mouse drag, the image import button, and voice commands such as “make it bigger”, “move it left”, “rotate right”, and “center it” are available too. The objects are included in screenshots and recordings. The separate AirPen **Make 3D model** button creates a GLB mesh; it is not needed for the 2.5D overlay.

The handoff shares image data between the two local apps. AirPen drawing-to-image and image-to-mesh generation requires `FAL_KEY`; Reality Studio live voice generation requires `REACTOR_API_KEY`.

### macOS (development)

* Python 3.11–3.12, Node 20+. `uv` is used automatically if installed.
* Runs on Apple Silicon via PyTorch **MPS**: MobileSAM (~60–120 ms/prompt), Depth Anything V2-Small, YOLO11n-seg.
  Tracking runs at roughly 15–30 Hz on an M-series laptop; rendering is always at display rate on the GPU.

### Linux + NVIDIA (RTX 4090)

```bash
./scripts/setup.sh --cuda               # installs torch from the cu126 index (override: TORCH_CUDA=cu130)
./scripts/setup.sh --cuda --optional    # + faster-whisper for local Whisper
```

On CUDA the backend auto-selects **SAM 2.1-base** (`sam2.1_b.pt`) with fp16, and you can enable SAM 2 video
memory propagation with `RS_SAM2_MEMORY=true` (or pick "SAM 2 memory" in developer mode). Recommended `.env` on a 4090:

```
RS_DEVICE=cuda
RS_SAM_MODEL=sam2.1_b.pt
RS_WHISPER_MODEL=small.en
```

Generative edits call Google's Gemini image model (`GEMINI_API_KEY`, model `RS_IMAGE_MODEL`, default
`gemini-3.1-flash-lite-image`, ~5–8 s per edit) — nothing is downloaded or run locally for them.

Check the active configuration at http://127.0.0.1:8765/api/health (device, models, Claude availability).

---

## Running the demo

1. **Calibrate the background (important).** Clear the desk, open **Settings** (gear icon) and click
   **Capture empty scene**, then put your objects down. This clean plate is what makes "disappear", "float", "resize"
   and "glass" look real. Without it the app falls back to a temporal background model + inpainting, which is
   noticeably softer. Keep the camera fixed afterwards.
2. **Select objects** — any of:
   * click an object in the feed (most reliable),
   * point at it with your index finger: a targeting reticle appears; hold still ~0.3 s or pinch to lock,
   * name it: "select the banana", "turn all the apples gold" (YOLO11-seg detection, refined by SAM).
3. **Speak.** Press **Space** (push-to-talk), or switch to *continuous* / *wake phrase* ("hey reality …") in
   settings. Typed commands work in the command box.

Example script (the definition-of-done demo):

| Say | Effect |
| --- | --- |
| *(point at banana)* "Turn this into gold." | Depth-normal metallic shader with environment reflections |
| *(point at mug)* "Make this float." | Mug lifted off the desk with a contact shadow and bobbing |
| *(point at apple)* "Set this on fire." | Procedural flames, embers, heat haze, orange light spill |
| "Make the banana twice as large." | Banana re-composited at 2× around its base |
| "Make everything except my laptop disappear." | All other tracked objects removed against the clean plate |
| "Undo everything." | Back to reality |

Other things to try: "make it blue", "actually make it silver instead", "turn the mug into glass", "make this look
like a cartoon / pencil sketch / pixel art", "surround it with electricity", "freeze this in time", "put it back
down", "shrink the mug", "put out the fire", "reset reality".

**On you** (no clicking needed — the in-browser person segmenter finds the part): "make my hair blonde", "turn my
shirt gold", "make my face green", "set me on fire", "make my jacket look like a cartoon".

**Generative** (Gemini, a few seconds, then it sticks): "put a crown on me", "give me sunglasses", "turn the wall
behind me into a starry night sky", "put a plant on the desk", "turn my phone into a Spider-Man figure". Edits to
you follow your head; edits to the room stay put and always stay *behind* you and your hands. Object edits
("turn this banana into a tiny dragon") are warped with the tracked object.

### Keyboard shortcuts

| Key | Action |
| --- | --- |
| Space | push-to-talk (hold) / toggle listening |
| P | presentation mode (clean full-screen feed for recording) |
| Shift + R | start / stop recording |
| ⌘/Ctrl + Z, ⌘/Ctrl + Shift + Z | undo / redo |
| D | developer & evaluation mode |
| Esc | cancel selection |

### Recording & sharing

The record button captures the composited canvas (`canvas.captureStream` + `MediaRecorder`, WebM/MP4 depending on
the browser) with microphone audio, optional burned-in command subtitles and an optional watermark. Presentation mode
records a clean feed without UI. Screenshot, before/after split view and export are in the top bar.

---

## What uses what (honest labelling)

| Feature | Primary | Fallback (always labelled in the UI) |
| --- | --- | --- |
| Command understanding | Claude tool calling (`ANTHROPIC_API_KEY`) | Local rule-based parser ("local" badge) |
| Transcription | Browser Web Speech API | Local Whisper (`RS_WHISPER_MODEL`) / typed commands |
| Segmentation | SAM 2.1 (CUDA) / MobileSAM (MPS/CPU) | GrabCut (no PyTorch) |
| Finding named objects | YOLO11-seg (COCO) → YOLOE open-vocabulary text prompts → Claude vision `locate` | "couldn't find …" |
| Hair / face / skin / clothes | MediaPipe multiclass selfie segmenter (browser, ~15 Hz) | — |
| Tracking | Optical flow + robust similarity transform + periodic SAM re-segmentation | Flow only |
| Depth | Depth Anything V2-Small | Image-gradient pseudo-normals |
| Object removal | Calibrated clean plate | Temporal background model + pull-push inpainting |
| Arbitrary edits | Gemini image edit (`GEMINI_API_KEY`) once; only the changed pixels are kept as a layer | Disabled, with a message |

No feature claims to use Claude or a generative model when it isn't.

---

## Project layout

```
reality-studio/
├── start.sh                  one-command launcher
├── scripts/setup.sh          venv + deps + models + npm
├── scripts/download_models.py
├── backend/                  FastAPI + PyTorch vision service
│   ├── app/main.py           HTTP + WebSocket API
│   ├── app/session.py        per-connection vision session (selection, detection, depth scheduling)
│   ├── app/vision/           segmenter, tracker, refine, depth, detector
│   ├── app/agent/            Claude tool definitions + agent
│   ├── app/gen/              Gemini image edits + Whisper (optional)
│   ├── eval/                 synthetic benchmark + metrics → eval/results/*.csv
│   └── tests/                pytest
├── frontend/                 React + TypeScript + Vite + Tailwind
│   ├── src/engine/           camera, vision client, hands, voice, scene graph, command parser/executor,
│   │                         WebGL renderer + GLSL compositor, recorder, metrics
│   ├── src/ui/               Stage, VoicePanel, ObjectsPanel, DevPanel, SettingsSheet
│   └── e2e/                  headless end-to-end runs (Playwright, fake camera): smoke.mjs, person.mjs
└── docs/                     ARCHITECTURE.md, EVALUATION.md
```

## Tests

```bash
cd backend && .venv/bin/python -m pytest -q                         # unit tests
.venv/bin/python -m eval.run_eval --frames 300                      # tracking + compositing benchmark → eval/results
cd ../frontend && npx tsc --noEmit -p . && npm run lint
# end-to-end with a synthetic y4m camera (backend + `npm run dev` running):
RS_URL=http://localhost:5180 RS_FAKE_VIDEO=/path/to/clip.y4m node e2e/smoke.mjs
# person parts + Gemini scene edits (needs both API keys; clip = a person facing the camera)
RS_FAKE_VIDEO=/path/to/person.y4m node e2e/person.mjs
```

## Troubleshooting

* **Camera shows "disconnected"** — another app holds the camera, or permission was denied. Pick a device in
  settings; the pipeline restarts automatically when the device reappears. Use **Settings → Video file** to develop without a
  webcam.
* **"Vision offline" badge** — the backend isn't reachable on :8765. Check the terminal running `start.sh`
  (first start downloads models). `curl 127.0.0.1:8765/api/health`.
* **Voice does nothing** — Web Speech needs Chrome/Edge and network access. Use push-to-talk (Space) or type. For
  offline voice, set `RS_WHISPER_MODEL` and install `requirements-optional.txt`.
* **Claude badge says "local"** — no `ANTHROPIC_API_KEY`, or the API call failed; the local parser handles the
  common commands. The last error is shown in the voice panel.
* **Removed objects leave a blurry ghost** — calibrate the clean plate with an empty desk and don't move the camera.
* **Mask slides off a fast-moving object** — tracking rate is too low for the motion. Lower the camera resolution,
  use CUDA, or move a little slower; the tracker relocalises within a few frames after loss.
* **Effects cover my hand** — hand occlusion needs MediaPipe to see the hand; keep it in frame and well lit.
* **CUDA not used** — `python -c "import torch; print(torch.cuda.is_available())"` inside `backend/.venv`; reinstall
  with `./scripts/setup.sh --cuda` (set `TORCH_CUDA` to match your driver).

## Limitations

Single RGB camera: geometry is approximate (monocular depth, no true 3D). Removal, levitation and glass are
best with a static camera and a calibrated clean plate. Gesture selection depends on MediaPipe detecting the hand.
Generative edits are a single snapshot: an edit pinned to the room doesn't re-render when the camera moves, and a
head-anchored edit follows translation and scale but not head rotation.
See [docs/EVALUATION.md](docs/EVALUATION.md#5-limitations).
