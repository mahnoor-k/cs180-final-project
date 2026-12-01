# AirPen

Interactive webcam air painting with real-time hand tracking, stroke anomaly regularization, on-device 3D object synthesis, and **real-time 3D air-puppeteering**.

## Floorprint: Berkeley room-to-room atlas

This branch also includes [Floorprint](floorprint/README.md), a standalone 3D architectural atlas for navigating selected rooms in Dwinelle and Wheeler. Run `npm start` and open [http://127.0.0.1:8002/floorprint/](http://127.0.0.1:8002/floorprint/). It needs no API key. The public floor references are manually turned into schematic models; the outdoor paths come from OpenStreetMap.

## Quick Start

Requires **Node.js 22** or newer. No third-party `npm install` packages are needed (built entirely on standard Node.js APIs and modern browser WebGL standards).

```bash
# Start local development server with file watch
npm run dev
```

Open [http://localhost:8002](http://localhost:8002) in your browser.

## Alternate CV Project Prototype: Face to Facade

This branch also contains a runnable Python demo in [`selfie-building-match/`](selfie-building-match/README.md). It captures a selfie, ranks a facade gallery, lets the presenter scrub a face-to-building morph, explains the top shared visual cues, and exports a poster. See its README for setup and the accompanying [`project ideas`](selfie-building-match/docs/PROJECT_IDEAS.md).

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

## You Look Like a Toaster (`toaster/`)

A separate Python 3.11 project in this repository: upload a selfie and get real objects whose accidental faces have
the same facial configuration. Quick start (no GPU or PyTorch needed):

```bash
cd toaster
python -m venv .venv            # then activate it
pip install -r requirements-app.txt
python scripts/setup_data.py    # downloads the image data (~490 MB)
python app/server.py            # http://127.0.0.1:7860
```

Details, data and licences: [toaster/README.md](toaster/README.md). Its gallery images are **classroom-only**, so keep
this repository private.
