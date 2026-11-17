# AirPen

Interactive webcam air painting with real-time hand tracking, on-device 3D object synthesis, and cloud AI image-to-3D generation.

## Quick Start

Requires **Node.js 22** or newer. No third-party `npm install` packages are needed (built entirely on standard Node.js APIs and browser standards).

```bash
# Start local development server with file watch
npm run dev
```

Open [http://localhost:8002](http://localhost:8002) in your browser.

## Project Structure

```text
cs180-final-project/
├── public/                     # Static web client assets served to browser
│   ├── index.html              # Main application page and controls
│   ├── css/
│   │   └── style.css           # Clean UI styles and 3D viewport layouts
│   ├── js/
│   │   ├── app.js              # Canvas app, MediaPipe hand tracking & 3D controller
│   │   ├── transform3d.mjs     # On-device 2D-to-3D inflation & GLB builder
│   │   ├── generation.js       # Client-side Fal.ai image & 3D polling logic
│   │   └── gestures.mjs        # One Euro filter, pinch detection & smoothing
│   └── samples/                # Sample paintings from laptop (Lego, Bird) & GLBs
├── server/                     # Local Node.js backend
│   └── server.mjs              # Static file server and secure Fal.ai API proxy
├── tests/                      # Automated test suites (20 tests)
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
4. Mouse / touch mode is also available as an alternative.

## Instant 3D Transformation (On-Device)

Turn your drawings or imported paintings into 3D rotatable models directly in your browser without requiring API keys or cloud credits:

1. **Draw** any sketch on the canvas, or click **Upload image** (or choose a test preset like **Lego** or **Bird**).
2. Choose your 3D profile:
   - **Volumetric Balloon (3D Symmetrical)**: Smooth organic double-sided inflation using Euclidean Distance Transforms (Monster Mash / Teddy style).
   - **Bas-Relief (Raised Front, Flat Back)**: Raised surface contours with a flat rear mounting plane.
   - **Prism Extrusion**: Direct profile extrusion.
3. Adjust **Depth / Thickness** and **Surface Relief (Details)** sliders.
4. Click **Transform Drawing to 3D**.
5. Rotate, pan, and zoom the generated object in the `<model-viewer>` viewport, and click **Download 3D Model (.GLB)** to export the textured mesh.

## Cloud AI Image & 3D Model Generation (Optional)

1. Copy `.env.example` to `.env` and set your funded Fal.ai API key:
   ```bash
   cp .env.example .env
   ```
2. In `.env`:
   ```env
   FAL_KEY=your_fal_key_here
   ```
3. Draw an object, write a prompt describing it, and click **Generate image** (uses FLUX.1 + HED sketch).
4. Select **Isolated object for 3D** before generating the 2D image, then click **Make 3D model** (uses Hunyuan3D v2 mini turbo).
5. See [docs/GENERATION.md](file:///Users/devojha/cs180-final-project/docs/GENERATION.md) for full pipeline specifications.

## Running Tests

```bash
npm test
```
All 20 tests verify gesture tracking, server security, static routing, and on-device 3D transformation with real image fixtures.
