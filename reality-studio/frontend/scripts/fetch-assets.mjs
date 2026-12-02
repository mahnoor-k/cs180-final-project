// Copies MediaPipe wasm into public/ and downloads the hand landmarker + person-parts segmentation models so the app works offline.
import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'public', 'mediapipe')
const wasmSrc = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm')
mkdirSync(join(out, 'wasm'), { recursive: true })
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
  const src = join(wasmSrc, f)
  const dst = join(out, 'wasm', f)
  if (existsSync(src) && (!existsSync(dst) || statSync(dst).size !== statSync(src).size)) copyFileSync(src, dst)
}
const MODELS = {
  'hand_landmarker.task': 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  // person parts (hair / body skin / face skin / clothes) for "make my hair blonde"
  'selfie_multiclass_256x256.tflite': 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite',
}
for (const [name, url] of Object.entries(MODELS)) {
  const model = join(out, name)
  if (existsSync(model) && statSync(model).size > 1e6) continue
  try {
    const r = await fetch(url)
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    writeFileSync(model, Buffer.from(await r.arrayBuffer()))
    console.log(`[assets] downloaded ${name}`)
  } catch (e) {
    console.warn(`[assets] could not download ${name} (${e.message}); the app will try the CDN at runtime`)
  }
}
console.log('[assets] mediapipe assets ready')
