# AirPen

## Run

Requires Node.js 22 or newer.

```powershell
npm run dev
```

Open http://localhost:8002. No npm install is needed.

## Draw

Click Start camera and allow access. Pinch your thumb and index finger to draw; release to move. Mouse / touch mode also works. Adjust smoothing and stillness threshold if tracking is noisy. Save PNG downloads your drawing.

## Generate images and 3D models

Enter your funded fal.ai key after `FAL_KEY=` in `.env`, save, and refresh the page. Draw an object, describe it, and click Generate image. You can accept, retry, download the image, or make a rotatable 3D model.

Generation uses fal.ai credits. Only your sketch and description are uploaded; webcam footage stays local. Download results before closing the server. See GENERATION.md for model details and optional style LoRA setup.

## Tests

```powershell
npm test
```