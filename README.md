# AirPen

Interactive webcam air painting with real-time hand tracking, stroke anomaly regularization, on-device 3D object synthesis, and **real-time 3D air-puppeteering**.

## Quick Start

Requires **Node.js 22** or newer. No third-party `npm install` packages are needed (built entirely on standard Node.js APIs and modern browser WebGL standards).

```bash
# Start local development server with file watch
npm run dev
```

Open [http://localhost:8002](http://localhost:8002) in your browser.

## Project exploration: Framebreak movie posters

Open [`http://localhost:8002/movie-poster.html`](http://localhost:8002/movie-poster.html) to run Framebreak. Start the local server with `npm run dev`. The browser loads Google MediaPipe Tasks Vision and a lightweight selfie segmenter from their public CDNs on first use; inference runs locally in the browser. No API key or image upload server is used. Distinct, non-overlapping people become separate depth layers; overlapping people can remain one group layer.

The demo captures a group photo or accepts up to four photos, finds people, assigns adjustable depth/position/scale, offers three lighting palettes, and exports a PNG poster. See [`PROJECT_EXPLORATION.md`](PROJECT_EXPLORATION.md) for the CV flow and known limits.

## Project Structure

```text
cs180-final-project/
├── public/                     # Static web client assets served to browser
│   ├── index.html              # Main application page, 3D viewport & puppet controls
│   ├── css/
│   │   └── style.css           # Clean UI styles, 3D viewport & puppet stage layouts
│   ├── js/
│   │   ├── app.js              # Canvas app, MediaPipe hand tracking & 3D controller
│   │   ├── transform3d.mjs     # On-device 2D-to-3D inflation & GLB builder
│   │   ├── beautifier.mjs      # Stroke anomaly removal, straight line & corner snapping
│   │   ├── rigging.mjs         # Skeleton joint extraction & Linear Blend Skinning (LBS)
│   │   ├── puppetStage.mjs     # Interactive Three.js 60 FPS 3D puppeteering viewport
│   │   ├── generation.js       # Client-side Fal.ai image & 3D polling logic
│   │   └── gestures.mjs        # One Euro filter, pinch detection & smoothing
│   └── samples/                # Sample paintings from laptop (Lego, Bird) & GLBs
├── server/                     # Local Node.js backend
│   └── server.mjs              # Static file server and secure Fal.ai API proxy
├── tests/                      # Automated test suites (26 tests)
│   ├── rigging.test.mjs        # Skeleton extraction, LBS weights & hand joint mapping tests
│   ├── beautifier.test.mjs     # Hook removal, straight line & orthogonal snap tests
│   ├── transform3d.test.mjs    # On-device 3D mesh inflation & GLB format tests
│   ├── gestures.test.mjs       # Pinch threshold and hysteresis tests
│   ├── tracker.test.mjs        # Finger motion filter and deadzone tests
│   └── server.test.mjs         # Endpoint validation and static security tests
├── docs/                       # Documentation
│   └── GENERATION.md           # Cloud AI model setup, pricing, and LoRA details
├── .env.example                # Environment variables template
├── package.json                # Node project configuration and test scripts
└── README.md
```

## How to Draw

1. Click **Start camera** and allow webcam access.
2. Pinch your **thumb and index finger** together to draw; release to move without drawing.
3. If tracking is noisy, tune **One Euro smoothing**, **Stillness threshold**, and **Pinch sensitivity** in the left sidebar.
4. **Auto-Clean & Snap**: As soon as you release a pinch, the stroke regularization engine trims entry/exit hooks, straightens architectural lines (walls, roofs, floors), and snaps nearby corners together.

## 3D Air-Puppeteer: Bring Your 3D Drawing to Life

Generative 3D models produce dead, static statues. AirPen solves this by turning your 3D drawn creation into an articulated marionette puppet controlled in real time by your hand:

1. **Draw** a humanoid figure, animal, or monster (or click a test preset like **Lego**).
2. Click **🎭 Auto-Rig & Puppet 3D Character**.
3. The engine automatically:
   - Inflates the drawing into a watertight 3D solid.
   - Computes the anatomical skeleton joints (Head, Chest, Root, Arms, Legs).
   - Solves **Linear Blend Skinning (LBS)** weights for every 3D vertex.
   - Loads the model into the interactive Three.js 3D puppet viewport.
4. Move your hand in front of the webcam:
   - **Middle finger** controls the 3D head and spine (tilt, nod, turn).
   - **Thumb** controls the left arm and hand.
   - **Pinky** controls the right arm.
   - **Wrist / Palm motion** translates the entire 3D character in space.
   - **Mouse orbit**: Click and drag inside the viewport to view your dancing 3D puppet from any camera angle!

## Running Tests

```bash
npm test
```
All 26 automated unit tests verify gesture tracking, stroke beautification, skeleton extraction, skinning weights, and 3D mesh synthesis.
