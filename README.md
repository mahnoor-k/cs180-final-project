# AirPen

Interactive webcam air painting with real-time hand tracking, sketch-to-image AI generation, and 3D model reconstruction.

## Quick Start

Requires **Node.js 22** or newer. No third-party `npm install` packages are needed (built entirely on standard Node.js libraries and CDN browser modules).

```bash
# Start local development server with file watch
npm run dev
```

Open [http://localhost:8002](http://localhost:8002) in your browser.

## Project Structure

```text
cs180-final-project/
├── public/                 # Static web client assets served to browser
│   ├── index.html          # Main application page and controls
│   ├── css/
│   │   └── style.css       # Clean UI styles and generation panel layout
│   └── js/
│       ├── app.js          # Main canvas app, MediaPipe hand tracking loop
│       ├── generation.js   # Client-side Fal.ai image & 3D polling logic
│       └── gestures.mjs    # One Euro filter, pinch detection & smoothing
├── server/                 # Local Node.js backend
│   └── server.mjs          # Static file server and secure Fal.ai API proxy
├── tests/                  # Test suites
│   ├── gestures.test.mjs   # Pinch threshold and hysteresis tests
│   ├── tracker.test.mjs    # Finger motion filter and deadzone tests
│   └── server.test.mjs     # Endpoint validation and static security tests
├── docs/                   # Documentation
│   └── GENERATION.md       # AI model setup, pricing, and LoRA details
├── .env.example            # Environment variables template
├── package.json            # Node project configuration and test scripts
└── README.md
```

## How to Draw

1. Click **Start camera** and allow webcam access.
2. Pinch your **thumb and index finger** together to draw; release to move without drawing.
3. If tracking is noisy, tune **One Euro smoothing**, **Stillness threshold**, and **Pinch sensitivity** in the left sidebar.
4. Mouse / touch mode is also available as an alternative.

## AI Image and 3D Model Generation

1. Copy `.env.example` to `.env` and set your funded Fal.ai API key:
   ```bash
   cp .env.example .env
   ```
2. In `.env`:
   ```env
   FAL_KEY=your_fal_key_here
   ```
3. Draw an object, write a short prompt describing it, and click **Generate image**.
4. To create a 3D model: select **Isolated object for 3D** before generating the 2D image, then click **Make 3D model** to produce an interactive GLB mesh in the 3D viewer.
5. Click **Put generated image in Reality** (or **Put drawing in Reality**) to open Reality’s Reactor live page and place the image over its live camera. AirPen drawings retain transparency; generated white backgrounds are removed during import. Pinch the object with one hand to move it, or pinch with both hands to resize and rotate it. Object commands such as “make it bigger” or “move it left” control the imported art locally. Other requests, including “make my hair pink,” go to Reactor’s full-frame live video API.
6. AirPen objects use a beveled 2.5D overlay on the live video; AirPen's separate **Make 3D model** action creates a GLB mesh. This flow does not use Reality Studio’s local hair or clothing masks.
7. Start Reality Studio in a second terminal using [its setup guide](reality-studio/README.md). Its live voice mode needs `REACTOR_API_KEY`; AirPen image/mesh generation needs `FAL_KEY`.
8. See [docs/GENERATION.md](docs/GENERATION.md) for full AirPen generation details.

## Running Tests

```bash
npm test
```
