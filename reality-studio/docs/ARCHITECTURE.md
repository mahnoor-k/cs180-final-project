# Reality Studio — Architecture

The core design decision: **no generative model runs per frame.** Understanding happens rarely (a voice command →
Claude → a few tool calls); perception runs at tracking rate (~15–60 Hz); rendering runs at display rate in GLSL.
Each layer degrades independently, so effects keep animating while Claude thinks or SAM re-segments.

```mermaid
flowchart LR
  subgraph Browser
    CAM[Camera / video file] --> CAP[Capture ring<br/>ImageBitmaps by frame id]
    CAP --> MP[MediaPipe Hands<br/>landmarks, pointing, pinch]
    CAP -- JPEG 640px + hands --> WS((WebSocket))
    MIC[Web Speech / Whisper] --> AG[Command pipeline]
    AG -- tool calls --> EX[Executor] --> SG[Scene graph<br/>effects + undo/redo]
    SG --> R[WebGL2 compositor]
    CAP --> R
    R --> OUT[Canvas → screen / MediaRecorder]
  end
  subgraph Backend [FastAPI backend]
    WS --> S[VisionSession]
    S --> T[MultiObjectTracker<br/>LK + similarity + guided filter]
    S --> PW[PriorityWorker<br/>SAM · Depth · YOLO]
    PW --> T
    CL[Claude proxy /api/agent]
    GE[/api/edit · /api/generate<br/>Gemini image edit/]
  end
  T -- masks for frame id + depth --> WS --> R
  AG <--> CL
```

## 0. Live mode (`frontend/src/live/`, `backend/app/live.py`)

The default page (`index.html`) is a hands-free path. It trades the studio's precision for "say anything":
Reactor's XMAX X2.1, a realtime video-editing model, edits the live webcam stream according to an edit
instruction that can be changed mid-stream.

* **State.** The only state is a list of up to 4 edits, each `{label, text}`: a short UI label and an X2.1-style
  instruction (verb first, target named by its current appearance, 2–3 concrete details, one lighting clause). Each
  utterance is sent with the current list and a 512 px camera snapshot to `POST /api/live/command`. Claude (forced
  `update_edits` tool) returns the new list: it appends, rewrites in place ("make it silver" edits the last entry),
  removes, or marks the utterance as chit-chat to ignore. Reset and undo phrases skip Claude. `compose()` joins the
  edits and appends what must stay fixed (identity, pose, motion, framing, lighting, temporal consistency).
* **Rendering.** `LiveSession` drives `@reactor-models/xmax-x2-1` (or `@reactor-models/sana-streaming` when
  `RS_LIVE_MODEL` selects it; X2.1 was chosen because on a real webcam it is sharp and can add objects, where SANA
  was hazy and lagged a few seconds):
  * `open()` mints a token, `connect()`s (GPU assignment takes a few seconds; HTTP 429 "no capacity" is retried for
    up to 90 s) and publishes the camera track (`publishSource` for X2.1, `publishCamera` for SANA; `contentHint = 'detail'`);
  * `apply()` calls `setPrompt({prompt})`; X2.1 starts generating as soon as a prompt is set, SANA also needs
    `setAnchorInterval` and `start()` the first time; the `main_video` track is shown on top of
    the raw camera. Both are mirrored with CSS for a selfie view;
  * an empty list calls `reset()` and hides the edited stream.
* **Cost and safety.**
  * Reactor bills from `ready` until disconnect, even when idle, so the session opens when you start speaking, closes
    60 s after the last edit is gone, and closes at once on `visibilitychange`/`pagehide`.
  * `/api/live/token` mints a session-scoped JWT (`max_sessions: 1`) per connection; a token can only act on the
    session it created, so it is reused for that session's lifetime. The `rk_` key never leaves the backend.
  * `/api/live/warm` opens the Claude connection on page load, so the first spoken command takes about 1 s
    instead of a cold start of about 12 s.
  * **Backgrounds.** "Replace the wall with …" left doors and shelves in place. Background edits are now flagged
    `background`, name everything visible behind the person and replace all of it. They go first in the prompt, and
    the closing clause switches to one that protects the person's outline (crisp hair, shoulder and hand edges)
    instead of "keep everything else unchanged". Only one background is kept; a new one replaces the old in place. In
    a paid test, beach → Tokyo swapped the whole scene with no ghost of the beach.
* **Air drawing** (`airdraw.ts`). Ink is drawn on a screen overlay only; Reactor receives the raw camera.
  * In draw mode, MediaPipe HandLandmarker tracks up to two hands. Pinching draws. The pen is the midpoint of the
    thumb and index tips, smoothed with a One Euro filter. Outside draw mode the hand tracker is idle.
  * A pinch (`gesture.ts`) is the thumb–index gap over palm size, with hysteresis: down below 0.30, up above 0.42.
    That alone also fires on a fist, where the thumb rests on the curled index. Two scale-free features separate
    them: the *fold ratio* (wrist-to-index-tip over wrist-to-index-PIP, 3D) and the *index bend* (sum of the three
    joint angles of the index). A pinch needs fold ≥ 0.9 to start (≥ 0.85 to keep), bend < 160° and a 3D gap under
    0.6 palm to start. Once drawing, it stays a pinch until the gap opens or the hand opens into a palm.
  * An earlier rule also required the index to be extended and the thumb nearer the index tip than the middle tip.
    Both failed for the most natural pinch, with the other three fingers curled: the middle tip sits under the thumb
    and the index bends. Users felt the line "stuck on the other three fingers". Thresholds come from MediaPipe
    landmarks on real photos (fists, OK signs, pinches, pin and archery grips, open hands, pointing, victory,
    thumbs-up), each at four rotations and mirrored: 108 hands. Fold is 0.68–0.82 for fists and 0.96–1.19 for
    pinches; bend is 170–250° for fists and 90–145° for pinches. The new rule starts on 23 of 26 pinch and OK-sign hands
    and on none of the fists, thumbs-up, pointing or victory hands.
  * A pinch must hold (or end) for 2 frames in a row, so one mislocated fingertip neither starts nor breaks a line.
    If the tracker loses the hand mid-stroke for under 180 ms (motion blur), the pen stays down.
  * With two hands in view, a pinch in progress follows the hand nearest the pen, so a second hand can't steal the
    stroke. An open palm on either hand finishes the sketch.
  * The last 140 ms of each stroke is dropped, because opening the pinch drags the point (and the release is
    confirmed a frame late). Strokes under 3 points are dropped.
  * An open palm sends the sketch right away: all four fingers must be out (3D wrist-to-tip vs wrist-to-PIP
    distance ratios, so it is scale-free) and held for 500 ms, with a filling ring as feedback. Otherwise the
    sketch goes after a 1.4 s pause.
  * We tried pointing with the index finger instead. It hid no fingertips, but felt less natural than pinching, so
    we reverted.
  * After 1.4 s without new ink (held off while the user is speaking) the sketch settles and is sent automatically.
    Tiny sketches are dropped as accidental. The first stroke warms the Reactor session so GPU assignment overlaps
    with drawing. While Claude works the ink shimmers, then dissolves once the object appears.
  * Claude gets the snapshot with the sketch painted in as white lines with a dark edge, plus its bounding box in
    percent of the frame. It sets `use_drawing` and writes an **Add** edit for that object at that position and size,
    never mentioning the sketch.
  * Duplicates. X2.1 sometimes rendered two copies of a drawn object. There were three causes, each with a fix:
    1. Claude's position text could contradict itself ("center ... middle-right"), and X2.1 drew one object per
       phrase. For an object in the air or on a surface (Claude's `anchor`), the backend now writes the text from the sketch
       box itself, with one region phrase and "a single ...".
    2. Naming the lamp ("catches the warm light from the lamp") turned the lamp into a second star. The prompt rules
       now forbid naming other things in the room.
    3. X2.1 conditions on its own recent output, so a moved or removed object lingered as a ghost. When an edit
       leaves the prompt, `session.ts` resets and restarts the generation; additions keep the running stream.
  * Why the ink stays off Reactor's stream: the first version burned the lines into the stream and asked X2.1 to
    replace them. X2.1 preserved its input and added a metal star *beside* the sketch. Later edits ("turn it into a
    dragon") rewrite the object in place, still as an Add, because it exists only in Reactor's output.
  * Draw commands ("let me draw", "stop drawing", "clear the drawing", "undo" for the last line) are handled in the
    browser and never open a Reactor session. Draw mode turns off after one object materializes.
  * **Snapping drawn objects.** Each drawn edit carries metadata: `id`, `what` (the object alone, without position),
    `box` (percent of the raw frame) and `pose` (`placed`, `held` or `worn`). The backend re-attaches it across Claude
    rewrites by label, then `what`, then index. Claude sets an `anchor` for every drawn object from what the sketch
    touches: `worn` (head, face, neck, chest), `held` (at a hand), `surface` (bottom of frame, desk, shelf) or `air`.
    Worn and held keep Claude's text, which names the body part, and set the pose so a creature stops wandering.
    Surface and air are written from templates ("resting on the surface in the lower part … with a soft contact
    shadow", "floating in mid-air … gently bobbing"). Voice moves ("put it on my head", "move it left", "make it
    bigger") rewrite the edit in place with a new anchor; the view is mirrored, so the user's left is the frame's right.
  * An earlier version let the user grab, hold and throw drawn objects by pinching them. Placement is text-driven, so
    X2.1 moved them only roughly and sometimes left a duplicate; users found it fiddly, so it was removed.
  * **Drawings come alive** (after Meta's Animated Drawings). For creatures and vehicles Claude sets `motion` (`fly`,
    `swim` or `walk`) and puts the movement into `what` ("its wings beating"); X2.1 animates the body itself. Every
    2.5 s `session.ts` takes one creature a step along a random walk (10% of the frame, ±0.55 rad jitter, bouncing at
    the edges; fish stay mostly level, walkers stay on the bottom). Steering works in three parts:
    1. Text alone failed. A moved box in the prompt moved the bird only about a third of the way, because X2.1's
       carryover holds it in place.
    2. X2.1's drag channel (`setPointers`) moves whatever is under a point. A first try started the drag at the
       prompt's box, but X2.1 had drawn the bird 40% of the frame away, so the drag pulled a second bird out of the
       empty wall.
    3. `locate.ts` now finds the creature first: it differences the edited stream against the raw camera at 96×54,
       removes the mean tone shift, thresholds at max(70, μ+2.5σ), erodes once (lag edges are thin), and keeps the
       connected component with the best area / (1 + (distance/30)²). The step is a drag from there: 10% in 0.8 s at
       24 Hz, then a release. A slow drag over the full 2.5 s moved the bird only ~25%; the quick dart moves it all
       the way. If nothing is found, the step is text-only.
    The prompt is rewritten with the new box and heading, and these small moves don't trigger the ghost reset.
* **Voice.** Web Speech runs in continuous mode with interim results and auto-restart. Commands are queued, so
  "blonde hair … and a gold hoodie" spoken quickly is applied in order.

## 1. Capture and transport (`frontend/src/engine/camera.ts`, `vision.ts`)

* `getUserMedia` at 720p/1080p (selectable). Frames are pulled with `requestVideoFrameCallback`, given a monotonically
  increasing **frame id** and a timestamp, and kept as full-resolution `ImageBitmap`s in an 8-slot ring.
* A 640 px JPEG of the frame plus the hand landmarks is sent over `/ws/vision` with at most 2 frames in flight; when
  the backend falls behind, frames are dropped rather than queued.
* Responses carry masks **for that frame id**. The renderer draws either the latest camera frame (fast path) or the
  exact ring frame the masks belong to (**synced mode**, entered automatically when tracking ≥ 8 Hz). Synced mode
  trades ~1 tracking interval of latency for pixel-exact mask/video alignment while objects move.
* Masks are sent as cropped uint8 soft mattes (bounding box + padding) in a small binary envelope (`protocol.ts`),
  so a frame with 4 objects is typically a few KB. Coordinates are normalized `[0,1]` image space throughout; the
  only mirroring happens in the final screen pass.
* Camera loss (`ended` track, `devicechange`) shows a disconnected state and restarts when the device returns. A
  video file can stand in for the camera for development and repeatable evaluation.

## 2. Selection (`backend/app/session.py`, `frontend/src/engine/hands.ts`)

* **Click** → positive point prompt → SAM (`sam2.1_b` on CUDA, `mobile_sam` on MPS/CPU, GrabCut without torch).
  Three candidate masks are scored by SAM confidence, compactness and a *background-likeness* test (area > 35% of
  the frame, or > 15% while touching ≥ 2 borders) to avoid selecting the desk. If the best candidate is bad, a ring of
  points around the click is tried ("ring snap") — this handles clicks that land on an object's edge.
* **Gesture.** MediaPipe Hands (tasks-vision, GPU delegate) runs in the browser. The pointing ray is extrapolated
  from the index MCP→PIP→TIP joints; candidate targets are tracked objects and detector boxes intersected by the ray
  beyond the fingertip, scored by distance along and perpendicular to the ray. The hand itself is excluded via the
  landmark hull, and fingertips are passed to SAM as **negative points** so a finger overlapping the object isn't
  segmented with it. A 320 ms dwell or a pinch locks the target; a reticle shows what is being aimed at. Deictic
  words ("this", "that", "here") in a command resolve to the pointed target at the moment the utterance started.
* **Language.** "the banana", "all the apples", "everything except the laptop" are resolved against tracked object
  names first; unknown names trigger YOLO11-seg detection on the current frame (optionally YOLO-World for open
  vocabulary), whose boxes are refined by SAM and registered as new tracks. Duplicates (IoU with existing tracks)
  are suppressed. Any object can be re-selected by clicking ("fix selection") or renamed in the objects panel.

## 3. Tracking (`backend/app/vision/tracker.py`, `refine.py`)

Per object, per frame, at 640 px:

1. **Motion**: pyramidal Lucas-Kanade on Shi-Tomasi corners inside the eroded mask with a forward-backward check,
   then a RANSAC 4-DOF similarity (`cv2.estimateAffinePartial2D`). Low-texture objects fall back to the median of a
   dense DIS optical-flow field inside the mask. Points on hands and on other objects in front are rejected.
2. **Propagation**: warp the previous soft mask by the similarity.
3. **Edge-aware refinement**: guided filter (current frame as guide, r = 4) → threshold → morphological open/close
   → keep the main connected components. A soft band around the hard mask keeps anti-aliased edges for rendering.
4. **Foreign-colour trim**: pixels whose colour is much better explained by the surround histogram than by the
   object's discriminative HSV model are cut (prevents masks bleeding onto the desk or a hand).
5. **Temporal smoothing**: confidence-weighted EMA of refined vs. propagated masks.
6. **Asynchronous SAM correction** every ~0.3–0.6 s (adaptive, sooner when confidence drops): box + interior point
   prompt, fingertips as negatives. The result (computed on an older frame) is propagated to the present with the
   same LK machinery, then accepted only if it agrees with the track, isn't background-sized and has acceptable
   confidence. Rejections are counted and back off.
7. **State machine**: `tracking → occluded` (visible area collapses while the hand/another object covers it, pose
   frozen) `→ lost` (colour likelihood + drift detection). Lost objects are **relocalised** by back-projecting the
   discriminative colour model, searching for a blob of the right area/aspect, and confirming it with SAM.
8. **Layering**: for overlapping tracks, relative depth (Depth Anything median inside each mask) decides which object
   is in front; each object gets an amodal mask plus a `visible` mask with occluders removed. The hand mask (from
   landmarks, dilated) is sent separately so the compositor can draw fingers in front of edited objects.

`mode` can be switched live for comparison: `perframe` (SAM every frame, no temporal model), `flow` (propagation
only), `flow+sam` (default) and `sam2mem` (SAM 2 video-memory propagation, CUDA).

Depth Anything V2-Small runs at ~3–5 Hz on the priority worker; its relative inverse depth is normalized with
temporally smoothed percentiles so normals don't flicker when the scene's depth range changes.

## 4. Scene graph, commands and Claude (`frontend/src/engine/scene.ts`, `agent.ts`, `commands/`, `backend/app/agent/`)

* The **scene graph** (zustand) holds only user intent: objects `{id, name, label, effects[], paused}` and effects
  `{kind, params, startedAt}`. Every mutation is a snapshot on an undo stack (global) and is reflected in per-object
  history; redo works until the next new edit. Per-frame data (masks, poses, confidence, depth, trail) lives in a
  plain mutable `live` store and never touches React.
* **Effect slots** make composition well-defined: an object has at most one *surface* (color / metal / glass /
  stylize / generative), one *geometry* (levitate, resize), and any number of *additive* effects (fire, glow,
  electricity, aura). "Make it silver instead" replaces the surface slot; "and make it float" adds geometry.
* **Claude** (`/api/agent`, Messages API with tool use) receives the instruction, the last few exchanges, the
  selected object, all tracked objects with names/effects/state, the pointed-at object and the 20 tool schemas
  (`select_object`, `apply_material`, `levitate_object`, …, `undo`, `reset_scene`). Parameters are JSON-schema
  validated on the backend and again by the executor. Optionally a 512 px JPEG snapshot of the current frame
  is attached when the reference is ambiguous (user toggle). Claude's short reply ("Turning it into gold.") is shown
  and, optionally, spoken; the microphone is gated while speaking so replies aren't re-heard as commands.
* **Local parser** (`commands/parser.ts`) handles the same verbs, colors, materials, scales, "everything except",
  pronouns ("it", "that one", "the other one") and multi-clause commands without network access. The UI always
  labels which engine produced an action.

## 5. Compositor (`frontend/src/engine/renderer/`)

One full-screen GLSL pass composites everything in image space; a second pass mirrors to the screen and applies
split/before-after view. Masks live in a mipmapped `TEXTURE_2D_ARRAY` so `textureLod(mask, uv, L)` is a cheap blur
or dilation of radius ~2^L — used for feathering, shadows, glow and hole filling.

Per output pixel `p`:

1. **Background**. A background model is maintained on the GPU: either the calibrated clean plate or a running
   average updated only where no tracked object or hand is present (its alpha channel records how well each pixel is
   known). Holes are filled by **pull-push** over the mip chain plus a clone-stamp of nearby desk texture, so removed
   objects don't leave a smooth blob.
2. **Removal / displacement**. For every object that is hidden, lifted, scaled or frozen, its original footprint
   (dilated, feathered) is replaced by the background.
3. **Shadows**. Lifted/scaled objects cast a soft contact shadow: the object's mask, offset toward the desk, blurred
   by height (mip level), darkening multiplicatively.
4. **Objects**. Each object's pixel is located by inverse-mapping `p → q` through its geometry effect (levitation
   offset with a bob, scale about the bottom-centre anchor, frozen snapshot). Surface effects shade `src(q)`:
   * *Recolor*: hue/chroma replacement in a luminance-preserving space — the object's own luminance (shading,
     texture, highlights) is kept and only chroma is changed; saturation is adjustable; "rainbow" sweeps hue along
     the object's principal axis.
   * *Metal*: normals from the depth map inside the mask (Sobel on depth, blended with luminance gradients and a
     mask-distance "bulge" prior, `noDepth` compare toggle), a procedural studio environment map sampled by the
     reflection vector, Schlick Fresnel with per-metal F0 (gold, silver, chrome, copper, bronze, rose gold, …), a sharp
     specular lobe and a little of the original texture as micro-detail. Brightness is normalized by the object's
     mean luminance so dark objects still read as polished metal.
   * *Glass*: background behind the object (clean plate) sampled at a refraction offset proportional to the normal
     and thickness, tinted, with Fresnel-weighted environment reflection, a specular glint and a bright rim.
   * *Stylize*: cartoon (bilateral-ish smoothing + quantization + Sobel ink lines), pencil sketch (dodge blend),
     pixel art, halftone, comic.
   * Edges use an edge-aware matte (mask mips + image gradient), and the hand mask is subtracted so fingers stay on
     top.
5. **Additive effects**. Fire: domain-warped fBm flames emitted along the mask's upper contour, shaped by a
   distance-to-mask field, with embers, heat distortion of the background above the object, smoke and orange light
   spill onto nearby pixels. Glow/aura: mask-mip bloom with pulsation; electricity: animated noise arcs anchored on
   the contour.
6. **Transitions**: every effect has a start time; a mask-space sweep front (`sweep()`), particle dissolve for
   removal, ignition ramp for fire, lift easing for levitation, and a flash for freezing.
7. **Final**: mild tone mapping, mirroring, split view, dev views (`masks`, `depth`, `normals`, `background`,
   `hands`, `stages`, `source`).

## 6. Person parts (`frontend/src/engine/parts.ts`)

"My hair", "my shirt", "my face" never go to the backend. MediaPipe's multiclass selfie segmenter
(`selfie_multiclass_256x256`, classes background / hair / body-skin / face-skin / clothes / others) runs in the browser
at ~15 Hz. Its masks are written into the same mask atlas the backend tracker fills, under pseudo-object ids
(`part_hair`, `part_clothes`, …), so every material shader (recolor, gold, chrome, cartoon, fire…) works on body parts
unchanged. A union "person" matte is uploaded to texture unit 5 for scene layers. The segmenter idles whenever no part
has an effect and no scene layer is active.

## 7. Generative edits — "generate once, stick forever" (`backend/app/gen/genedit.py`, `executor.ts`)

Full-frame real-time diffusion repaints the user and the room and isn't temporally stable, so nothing generative runs
per frame. Instead Claude calls `edit_scene` (or `generate_object_edit` for a tracked object) and:

1. The browser captures one clean frame (`captureFrame`) and posts it to `POST /api/edit` with the prompt.
2. The backend calls Gemini's image model (`gemini-3.1-flash-lite-image` via the Interactions API, ~5–8 s).
3. The output is aligned back to the input with ECC (Gemini may shift/crop slightly), and a LAB-space change mask
   (threshold, morphology, feathering) keeps **only the pixels that changed**. Returns a full-frame RGBA layer.
4. The layer is stored as a `scene` effect on the `world` pseudo-object (undoable like any effect; up to 4 shown).
   * **Room anchor** (wall, sky, desk props): composited at its captured position, multiplied by `(1 − person matte)
     · (1 − hand matte)` so you and your hands always stay in front.
   * **Person anchor** (crown, glasses, outfits): the layer is re-positioned every frame to follow the head box,
     scaled by head height.
   * **Object edits** (`generate_object_edit`): the RGBA sprite is warped with the tracked similarity pose of the object.

The UI shows a pending chip until the layer arrives, then sweeps it in. Limitations: a snapshot doesn't re-render
under camera motion or head rotation.

### Finding arbitrary nouns

"Couldn't find X" was the main failure of fixed-vocabulary detection. Lookup is now a cascade: COCO YOLO11-seg →
YOLOE text-prompted open-vocabulary segmentation (`RS_OPENVOCAB`) → Claude vision `locate()` returning a point that
SAM turns into a mask. Person-part words are resolved to `part_*` before any of these.

## 8. Voice (`frontend/src/engine/voice.ts`, `backend/app/gen/transcribe.py`)

Web Speech API (interim results shown live) in three modes: push-to-talk (Space / mic button), continuous (a command
heuristic — imperative verb or effect word — gates accidental triggers) and wake phrase ("hey reality …"). End of
utterance is detected by the final result plus a short silence. If `RS_WHISPER_MODEL` is set, push-to-talk audio is
recorded and transcribed locally with faster-whisper instead.

## 9. Recording (`frontend/src/engine/recorder.ts`)

`canvas.captureStream(30)` of a compositing canvas (feed + optional subtitles + watermark) mixed with the microphone
track → `MediaRecorder` (VP9/H.264 depending on browser support). Screenshots and before/after pairs are read
from the compositor's framebuffer.

## 10. Threads and latency budget

| Stage | Where | Measured (M2 / MPS, 640×360, 3 objects) |
| --- | --- | --- |
| Tracker step, flow only | backend thread | 13.4 ms mean, 17.4 ms p95 |
| Tracker step, flow + async SAM | backend thread | 29.6 ms mean, 78 ms p95 |
| MobileSAM re-segmentation | priority worker | ~217 ms per call (async, never blocks the loop) |
| SAM every frame (`perframe` baseline) | backend thread | 216 ms mean, 240 ms p95 |
| Local parser command | browser | < 5 ms |

(From `eval/results/tracking.csv`.) Rendering, hand tracking, depth, transcription, Claude and command-to-effect
latencies are measured live in developer mode and exported with the CSV buttons.

Numbers on the RTX 4090 should be collected with the same script and panel.
