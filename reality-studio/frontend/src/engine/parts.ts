/**
 * Person parts (hair, face, skin, clothes, whole person) segmented in the browser with MediaPipe's multiclass selfie
 * segmenter. Parts become ordinary scene objects (ids `part_*`) that share the tracker's mask layers, so every
 * shader effect ("make my hair blonde", "turn my shirt gold", "set me on fire") works on them unchanged.
 *
 * Model classes: 0 background, 1 hair, 2 body skin, 3 face skin, 4 clothes, 5 others (accessories).
 */
import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision'
import { live } from './live'
import { useScene, WORLD_ID } from './scene'
import type { BBox, TrackInfo } from './types'
import { smoothGeometry, vision } from './vision'

export type Part = 'hair' | 'face' | 'skin' | 'clothes' | 'person'

const CLASSES: Record<Part, number[]> = {
  hair: [1], face: [3], skin: [2, 3], clothes: [4], person: [1, 2, 3, 4, 5],
}
const LABEL: Record<Part, string> = { hair: 'hair', face: 'face', skin: 'skin', clothes: 'clothes', person: 'person' }

const WORDS: [RegExp, Part][] = [
  [/\b(hair|haircut|hairstyle|beard|mustache|moustache)\b/, 'hair'],
  [/\b(face|head|cheeks?|forehead)\b/, 'face'],
  [/\b(skin|arms?|hands?|body)\b/, 'skin'],
  [/\b(shirt|t-?shirt|tee|top|hoodie|sweater|sweatshirt|jacket|coat|clothes|clothing|outfit|dress|blouse|jersey|vest|sleeves?)\b/, 'clothes'],
  [/^(me|myself|i|person|the person|a person|human|the guy|the girl|that guy|this guy|yourself|user)$/, 'person'],
]

/** Map a free-form target ("my hair", "his t-shirt", "me") to a person part. */
export function partFor(name: string): Part | null {
  const n = name.toLowerCase().replace(/^(name:)/, '').replace(/\b(my|his|her|their|your|the|this|that)\b/g, ' ').replace(/\s+/g, ' ').trim()
  if (!n) return null
  for (const [re, part] of WORDS) if (re.test(n)) return part
  return null
}

export const partId = (p: Part) => `part_${p}`

const SEG_INTERVAL = 66 // ~15 fps
const PROXY_W = 64
const PERSON_W = 192

class Parts {
  private seg: ImageSegmenter | null = null
  private loading: Promise<boolean> | null = null
  private active = new Set<Part>()
  private busy = false
  private last = 0
  private lastTs = 0
  private wantPerson = false
  private conf: Float32Array[] = []
  private confW = 0
  private confH = 0
  private proxy: OffscreenCanvas | null = null
  error: string | null = null

  get ready() {
    return !!this.seg
  }

  init(): Promise<boolean> {
    this.loading ??= (async () => {
      const tries: [string, string, 'GPU' | 'CPU'][] = [
        ['/mediapipe/wasm', '/mediapipe/selfie_multiclass_256x256.tflite', 'GPU'],
        ['/mediapipe/wasm', '/mediapipe/selfie_multiclass_256x256.tflite', 'CPU'],
        ['https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm',
          'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite', 'GPU'],
      ]
      for (const [wasm, model, delegate] of tries) {
        try {
          const fs = await FilesetResolver.forVisionTasks(wasm)
          this.seg = await ImageSegmenter.createFromOptions(fs, {
            baseOptions: { modelAssetPath: model, delegate },
            runningMode: 'VIDEO',
            outputConfidenceMasks: true,
            outputCategoryMask: false,
          })
          this.error = null
          return true
        } catch (e) {
          this.error = String((e as Error)?.message ?? e).slice(0, 160)
        }
      }
      return false
    })()
    return this.loading
  }

  /** Make sure a part exists as a scene object; resolves to its id once it has a mask (or null if no person). */
  async ensure(part: Part, source: () => HTMLVideoElement | ImageBitmap | null): Promise<string | null> {
    if (!(await this.init())) return null
    this.active.add(part)
    const id = partId(part)
    const src = source()
    if (src) this.run(src)
    const o = live.objects.get(id)
    if (o && o.info.area > 0.0005) return id
    this.release(id)
    return null
  }

  release(id: string) {
    for (const p of this.active) if (partId(p) === id) this.active.delete(p)
    vision.dropLocal(id)
  }

  /** Per-frame hook: re-segment the displayed image at ~15 fps while any part is in use. */
  update(src: HTMLVideoElement | ImageBitmap | null) {
    // parts removed by "reset" / object removal stop updating
    for (const p of [...this.active]) {
      const id = partId(p)
      if (!live.objects.has(id) && this.conf.length) this.active.delete(p)
    }
    const sc = useScene.getState()
    const world = sc.objects[WORLD_ID]
    this.wantPerson = !!world?.effects.some((e) => e.kind === 'scene')
    if (this.wantPerson && !this.seg) void this.init()
    // parts without effects (e.g. after "undo everything") keep their last mask but stop costing frames
    const needed = [...this.active].some((p) => (sc.objects[partId(p)]?.effects.length ?? 0) > 0)
    if (!src || !this.seg || (!needed && !this.wantPerson) || this.busy) return
    const now = performance.now()
    if (now - this.last < SEG_INTERVAL) return
    this.run(src)
  }

  private run(src: HTMLVideoElement | ImageBitmap) {
    this.last = performance.now()
    this.busy = true
    const ok = this.segmentNow(src)
    this.busy = false
    if (!ok || !this.conf.length) return
    if (this.active.size) this.write(src)
    this.writePerson(src)
  }

  /** Low-res person matte + head/body boxes into `live.person` (cheap; also used for keep-masks). */
  writePerson(src: HTMLVideoElement | ImageBitmap) {
    const sw = src instanceof HTMLVideoElement ? src.videoWidth : src.width
    const sh = src instanceof HTMLVideoElement ? src.videoHeight : src.height
    if (!sw || !sh || !this.conf.length) return
    const W = PERSON_W, H = Math.max(1, Math.round((PERSON_W * sh) / sw))
    const mask = this.personMask(W, H)!
    const head = this.boxOf([1, 3], 0.5)
    const body = this.boxOf([1, 2, 3, 4, 5], 0.5)
    const prev = live.person
    const ema = (a: BBox | null, b: BBox | null, k: number): BBox | null =>
      !b ? null : !a ? b : [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k]
    live.person = { mask, w: W, h: H, head: ema(prev?.head ?? null, head, 0.6), body: ema(prev?.body ?? null, body, 0.5), version: (prev?.version ?? 0) + 1 }
  }

  /** Bounding box (normalized) of pixels whose summed class confidence exceeds `thr`, ignoring specks. */
  private boxOf(cls: number[], thr: number): BBox | null {
    const cw = this.confW, ch = this.confH
    const step = 2
    let x0 = cw, y0 = ch, x1 = -1, y1 = -1, n = 0
    for (let y = 0; y < ch; y += step) {
      for (let x = 0; x < cw; x += step) {
        let v = 0
        for (const c of cls) v += this.conf[c]?.[y * cw + x] ?? 0
        if (v < thr) continue
        n++
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
    if (n < 6) return null
    return [x0 / cw, y0 / ch, (x1 + step) / cw, (y1 + step) / ch]
  }

  /** Turn class confidences into full-size soft masks for every active part. */
  private write(src: HTMLVideoElement | ImageBitmap) {
    const sw = src instanceof HTMLVideoElement ? src.videoWidth : src.width
    const sh = src instanceof HTMLVideoElement ? src.videoHeight : src.height
    if (!sw || !sh) return
    if (!live.maskW) {
      live.maskW = 320
      live.maskH = Math.round((320 * sh) / sw)
    }
    const W = live.maskW, H = live.maskH
    const cw = this.confW, ch = this.confH
    const colors = this.proxyPixels(src, sw, sh)
    const PH = colors ? colors.height : 0
    for (const part of this.active) {
      const id = partId(part)
      const cls = CLASSES[part]
      const info: TrackInfo = {
        id, num: 0, label: LABEL[part], state: 'tracking', conf: 1, area: 0, depth: 1, meanColor: [0.5, 0.5, 0.5],
        tiou: 1, inliers: 0, motion: 0, pose: [[1, 0, 0], [0, 1, 0]], resegs: [0, 0],
      }
      const o = live.objects.get(id) ?? vision.upsertLocal(id, LABEL[part], info)
      if (!o) continue
      if (o.mask.length !== W * H) o.mask = new Uint8Array(W * H)
      const mask = o.mask
      let x0 = W, y0 = H, x1 = -1, y1 = -1, n = 0, sx = 0, sy = 0
      let r = 0, g = 0, b = 0, cn = 0
      for (let y = 0; y < H; y++) {
        const fy = ((y + 0.5) / H) * ch - 0.5
        const yA = Math.max(0, Math.floor(fy)), yB = Math.min(ch - 1, yA + 1), wy = Math.min(1, Math.max(0, fy - yA))
        for (let x = 0; x < W; x++) {
          const fx = ((x + 0.5) / W) * cw - 0.5
          const xA = Math.max(0, Math.floor(fx)), xB = Math.min(cw - 1, xA + 1), wx = Math.min(1, Math.max(0, fx - xA))
          let v = 0
          for (const c of cls) {
            const a = this.conf[c]
            if (!a) continue
            const top = a[yA * cw + xA] * (1 - wx) + a[yA * cw + xB] * wx
            const bot = a[yB * cw + xA] * (1 - wx) + a[yB * cw + xB] * wx
            v += top * (1 - wy) + bot * wy
          }
          // sharpen the soft confidences into a clean matte with a narrow feathered edge
          const m = Math.min(1, Math.max(0, (v - 0.3) / 0.4))
          const k = y * W + x
          mask[k] = Math.round(m * m * (3 - 2 * m) * 255)
          if (mask[k] >= 128) {
            n++; sx += x; sy += y
            if (x < x0) x0 = x
            if (x > x1) x1 = x
            if (y < y0) y0 = y
            if (y > y1) y1 = y
            if (colors && (x & 3) === 0 && (y & 3) === 0) {
              const px = Math.min(PROXY_W - 1, Math.floor((x / W) * PROXY_W)), py = Math.min(PH - 1, Math.floor((y / H) * PH))
              const i = (py * PROXY_W + px) * 4
              r += colors.data[i]; g += colors.data[i + 1]; b += colors.data[i + 2]; cn++
            }
          }
        }
      }
      info.area = n / (W * H)
      if (n > 0) {
        info.bbox = [x0 / W, y0 / H, (x1 + 1) / W, (y1 + 1) / H]
        info.centroid = [sx / n / W, sy / n / H]
        info.state = info.area > 0.0005 ? 'tracking' : 'occluded'
        if (cn) info.meanColor = [r / cn / 255, g / cn / 255, b / cn / 255]
        else info.meanColor = o.info.meanColor
        o.info = info
        smoothGeometry(o, info)
        o.lastSeen = performance.now()
      } else {
        o.info = { ...info, state: 'lost', bbox: o.info.bbox, centroid: o.info.centroid, meanColor: o.info.meanColor }
      }
    }
    live.masksVersion++
  }

  private proxyPixels(src: HTMLVideoElement | ImageBitmap, sw: number, sh: number): ImageData | null {
    try {
      const ph = Math.max(1, Math.round((PROXY_W * sh) / sw))
      if (!this.proxy || this.proxy.height !== ph) this.proxy = new OffscreenCanvas(PROXY_W, ph)
      const ctx = this.proxy.getContext('2d', { willReadFrequently: true })!
      ctx.drawImage(src, 0, 0, PROXY_W, ph)
      return ctx.getImageData(0, 0, PROXY_W, ph)
    } catch {
      return null
    }
  }

  /** Union of all person classes at mask resolution (used to keep the person in front of scene edits). */
  personMask(W: number, H: number): Uint8Array | null {
    if (!this.conf.length) return null
    const out = new Uint8Array(W * H)
    const bg = this.conf[0]
    const cw = this.confW, ch = this.confH
    for (let y = 0; y < H; y++) {
      const cy = Math.min(ch - 1, Math.floor(((y + 0.5) / H) * ch))
      for (let x = 0; x < W; x++) {
        const cx = Math.min(cw - 1, Math.floor(((x + 0.5) / W) * cw))
        out[y * W + x] = Math.round((1 - bg[cy * cw + cx]) * 255)
      }
    }
    return out
  }

  /** Make the segmenter produce fresh confidences for a still image (e.g. right before a scene edit). */
  segmentNow(src: HTMLVideoElement | ImageBitmap) {
    if (!this.seg) return false
    const now = performance.now()
    try {
      this.seg.segmentForVideo(src, Math.max(now, this.lastTs + 1), (r) => {
        const masks = r.confidenceMasks ?? []
        if (!masks.length) return
        this.confW = masks[0].width
        this.confH = masks[0].height
        this.conf = masks.map((m) => m.getAsFloat32Array().slice())
      })
      this.lastTs = Math.max(now, this.lastTs + 1)
      return true
    } catch (e) {
      this.error = String((e as Error)?.message ?? e).slice(0, 160)
      return false
    }
  }

}

export const parts = new Parts()
