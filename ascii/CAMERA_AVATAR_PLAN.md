# Camera torso customization plan

## Goal

Let a player use their device camera to capture a shirt texture and apply it to the campus walker, with an approximate fit that suits the existing pixel-art style.

## First version

1. Add a **Scan torso** control to the campus page and open a camera dialog only after the player clicks it.
2. Request the front-facing camera through `getUserMedia`; show a live preview and a torso framing guide. Explain how to line up shoulders and waist.
3. Capture a centered torso crop, downsample it to a small pixel-art texture, and map it into the shirt region on every frame of the player sprite sheet.
4. Save only the small processed texture in browser `localStorage`. Keep camera frames in memory, stop the camera when the dialog closes, and let the player clear the saved texture.
5. Keep the default walker when camera access is unavailable or the player declines. Camera access requires HTTPS or localhost and browser permission.

## Boundaries and follow-up

This is a shirt texture transfer, not biometric identification, body measurement, or a full-body scan. The first version uses a fixed crop and sprite mask, so fit and pose are approximate; it does not detect body landmarks or segment clothing automatically. A later version could add on-device person segmentation and pose landmarks, then warp a user-selected clothing region onto a mesh. That would need a browser-compatible model, device-performance testing, and a clear opt-in flow before replacing the fixed crop.
