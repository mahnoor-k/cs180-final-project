import type { Landmarks, Vec2 } from './types'

export interface InteractiveObject {
  id: string
  name: string
  sprite: HTMLCanvasElement
  x: number
  y: number
  width: number
  rotation: number
}

interface PinchPoint { point: Vec2; angle: number }
interface Grab {
  id: string
  offset: Vec2
  startWidth: number
  startRotation: number
  startDistance: number
  startAngle: number
  twoHanded: boolean
}

const objects: InteractiveObject[] = []
const listeners = new Set<() => void>()
let snapshot: InteractiveObject[] = objects
let selectedId: string | null = null
let grabbedId: string | null = null
let grab: Grab | null = null
let mouseGrab: { id: string; offset: Vec2 } | null = null

function changed() {
  snapshot = [...objects]
  for (const listener of listeners) listener()
}

export function subscribeInteractiveObjects(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getInteractiveObjects() { return snapshot }
export function getSelectedObjectId() { return selectedId }
export function getGrabbedObjectId() { return grabbedId }

function imageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const image = new Image()
    image.onload = () => { URL.revokeObjectURL(url); resolve(image) }
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not open that image.')) }
    image.src = url
  })
}

function cropAndKey(image: HTMLImageElement, removeWhite: boolean): HTMLCanvasElement {
  const width = image.naturalWidth, height = image.naturalHeight
  const source = document.createElement('canvas')
  source.width = width; source.height = height
  const sourceCtx = source.getContext('2d', { willReadFrequently: true })!
  sourceCtx.drawImage(image, 0, 0)
  const pixels = sourceCtx.getImageData(0, 0, width, height)
  let x0 = width, y0 = height, x1 = -1, y1 = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      if (removeWhite && pixels.data[i + 3] > 0) {
        const hi = Math.max(pixels.data[i], pixels.data[i + 1], pixels.data[i + 2])
        const lo = Math.min(pixels.data[i], pixels.data[i + 1], pixels.data[i + 2])
        if (lo > 238 && hi - lo < 22) pixels.data[i + 3] = 0
      }
      if (pixels.data[i + 3] < 12) continue
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y)
    }
  }
  if (x1 < x0) throw new Error('The image is empty after background removal.')
  sourceCtx.putImageData(pixels, 0, 0)
  const pad = Math.max(2, Math.round(Math.max(x1 - x0 + 1, y1 - y0 + 1) * 0.025))
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad)
  x1 = Math.min(width - 1, x1 + pad); y1 = Math.min(height - 1, y1 + pad)
  const cropped = document.createElement('canvas')
  cropped.width = x1 - x0 + 1; cropped.height = y1 - y0 + 1
  cropped.getContext('2d')!.drawImage(source, x0, y0, cropped.width, cropped.height, 0, 0, cropped.width, cropped.height)
  return cropped
}

/** Build an extruded, beveled sprite from the cropped artwork. */
function inflate(image: HTMLCanvasElement): HTMLCanvasElement {
  const w = image.width, h = image.height
  const depth = Math.max(7, Math.min(24, Math.round(Math.min(w, h) * 0.045)))
  const pad = depth + 3
  const silhouette = document.createElement('canvas')
  silhouette.width = w; silhouette.height = h
  const silhouetteCtx = silhouette.getContext('2d')!
  silhouetteCtx.drawImage(image, 0, 0)
  silhouetteCtx.globalCompositeOperation = 'source-in'
  silhouetteCtx.fillStyle = '#202331'
  silhouetteCtx.fillRect(0, 0, w, h)

  const out = document.createElement('canvas')
  out.width = w + pad * 2; out.height = h + pad * 2
  const ctx = out.getContext('2d')!
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,.34)'
  ctx.shadowBlur = Math.max(8, depth * 0.75)
  ctx.shadowOffsetX = depth * 0.45
  ctx.shadowOffsetY = depth * 0.8
  ctx.drawImage(silhouette, pad, pad)
  ctx.restore()
  for (let i = depth; i > 0; i--) {
    ctx.globalAlpha = 0.22 + (1 - i / depth) * 0.26
    ctx.drawImage(silhouette, pad + i * 0.4, pad + i * 0.72)
  }
  ctx.globalAlpha = 1
  ctx.drawImage(image, pad, pad)
  ctx.save()
  ctx.globalCompositeOperation = 'source-atop'
  const glow = ctx.createLinearGradient(pad, pad, pad + w * 0.85, pad + h)
  glow.addColorStop(0, 'rgba(255,255,255,.34)')
  glow.addColorStop(0.48, 'rgba(255,255,255,0)')
  glow.addColorStop(1, 'rgba(8,12,25,.28)')
  ctx.fillStyle = glow
  ctx.fillRect(pad, pad, w, h)
  ctx.restore()
  return out
}

export async function addInteractiveImage(blob: Blob, name: string, removeWhite = false) {
  if (!blob.type.startsWith('image/')) throw new Error('Choose a PNG, JPG, or WebP image.')
  const image = await imageFromBlob(blob)
  const cropped = cropAndKey(image, removeWhite)
  const sprite = inflate(cropped)
  const id = crypto.randomUUID()
  objects.push({ id, name: name.replace(/\.[^.]+$/, '').slice(0, 48) || 'AirPen object', sprite,
    x: 0.5, y: 0.48, width: 0.28, rotation: 0 })
  selectedId = id
  changed()
  return id
}

export function removeInteractiveObject(id: string) {
  const i = objects.findIndex((o) => o.id === id)
  if (i < 0) return
  objects.splice(i, 1)
  if (selectedId === id) selectedId = objects.at(-1)?.id ?? null
  if (grabbedId === id) { grabbedId = null; grab = null }
  if (mouseGrab?.id === id) mouseGrab = null
  changed()
}

export function clearInteractiveObjects() {
  objects.splice(0, objects.length)
  selectedId = null; grabbedId = null; grab = null; mouseGrab = null
  changed()
}

function objectSize(o: InteractiveObject, aspect: number): Vec2 {
  return [o.width, o.width * (o.sprite.height / o.sprite.width) * aspect]
}

function contains(o: InteractiveObject, p: Vec2, aspect: number) {
  const [w, h] = objectSize(o, aspect)
  const dx = p[0] - o.x, dy = p[1] - o.y
  const c = Math.cos(-o.rotation), s = Math.sin(-o.rotation)
  const x = dx * c - dy * s, y = dx * s + dy * c
  return Math.abs(x) <= w * 0.55 && Math.abs(y) <= h * 0.55
}

function hit(p: Vec2, aspect: number): InteractiveObject | null {
  for (let i = objects.length - 1; i >= 0; i--) if (contains(objects[i], p, aspect)) return objects[i]
  return null
}

export function pointerDown(p: Vec2, aspect: number) {
  const o = hit(p, aspect)
  if (!o) return false
  selectedId = o.id; grabbedId = o.id
  mouseGrab = { id: o.id, offset: [o.x - p[0], o.y - p[1]] }
  changed()
  return true
}

export function pointerMove(p: Vec2) {
  if (!mouseGrab) return
  const o = objects.find((x) => x.id === mouseGrab!.id)
  if (o) { o.x = clamp(p[0] + mouseGrab.offset[0], 0.02, 0.98); o.y = clamp(p[1] + mouseGrab.offset[1], 0.03, 0.97) }
}

export function pointerUp() {
  if (!mouseGrab) return
  mouseGrab = null; grabbedId = null
  changed()
}

function pinchPoints(hands: Landmarks[], mirror: boolean, aspect: number): PinchPoint[] {
  const out: PinchPoint[] = []
  for (const hand of hands) {
    if (hand.length < 21) continue
    const distance = Math.hypot((hand[4][0] - hand[8][0]) * aspect, hand[4][1] - hand[8][1])
    const palm = Math.hypot((hand[0][0] - hand[5][0]) * aspect, hand[0][1] - hand[5][1])
    if (distance > palm * 0.34) continue
    const rawX = (hand[4][0] + hand[8][0]) / 2
    out.push({ point: [mirror ? 1 - rawX : rawX, (hand[4][1] + hand[8][1]) / 2],
      angle: Math.atan2(hand[17][1] - hand[5][1], hand[17][0] - hand[5][0]) })
  }
  return out
}

/** Pinch a sprite to move it; pinch with both hands to scale and rotate it. */
export function updateHandObjects(hands: Landmarks[], mirror: boolean, aspect: number) {
  if (mouseGrab) return
  const points = pinchPoints(hands, mirror, aspect)
  if (!grab && points.length) {
    const p = points.length > 1 ? midpoint(points[0].point, points[1].point) : points[0].point
    const o = hit(p, aspect)
    if (o) {
      selectedId = o.id; grabbedId = o.id
      const d = points.length > 1 ? distance(points[0].point, points[1].point, aspect) : 1
      const a = points.length > 1 ? Math.atan2(points[1].point[1] - points[0].point[1], (points[1].point[0] - points[0].point[0]) * aspect) : 0
      grab = { id: o.id, offset: [o.x - p[0], o.y - p[1]], startWidth: o.width,
        startRotation: o.rotation, startDistance: d, startAngle: a, twoHanded: points.length > 1 }
      changed()
    }
  }
  if (!grab) return
  const o = objects.find((x) => x.id === grab!.id)
  if (!o || points.length === 0) {
    grabbedId = null; grab = null; changed(); return
  }
  if (!grab.twoHanded && points.length > 1) {
    const p = midpoint(points[0].point, points[1].point)
    grab = { id: grab.id, offset: [o.x - p[0], o.y - p[1]], startWidth: o.width, startRotation: o.rotation,
      startDistance: distance(points[0].point, points[1].point, aspect),
      startAngle: Math.atan2(points[1].point[1] - points[0].point[1], (points[1].point[0] - points[0].point[0]) * aspect), twoHanded: true }
  } else if (grab.twoHanded && points.length === 1) {
    grab = { ...grab, offset: [o.x - points[0].point[0], o.y - points[0].point[1]], twoHanded: false }
  }
  const p = points.length > 1 ? midpoint(points[0].point, points[1].point) : points[0].point
  o.x = clamp(p[0] + grab.offset[0], 0.02, 0.98)
  o.y = clamp(p[1] + grab.offset[1], 0.03, 0.97)
  if (grab.twoHanded && points.length > 1) {
    const d = distance(points[0].point, points[1].point, aspect)
    const a = Math.atan2(points[1].point[1] - points[0].point[1], (points[1].point[0] - points[0].point[0]) * aspect)
    o.width = clamp(grab.startWidth * d / Math.max(0.001, grab.startDistance), 0.08, 0.72)
    o.rotation = grab.startRotation + a - grab.startAngle
  }
}

export function drawInteractiveObjects(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const aspect = width / Math.max(1, height)
  const scale = Math.min(2, window.devicePixelRatio || 1)
  for (const o of objects) {
    const w = o.width * width
    const h = w * (o.sprite.height / o.sprite.width)
    ctx.save()
    ctx.translate(o.x * width, o.y * height)
    ctx.rotate(o.rotation)
    ctx.shadowColor = grabbedId === o.id ? 'rgba(119,98,255,.8)' : 'rgba(0,0,0,.45)'
    ctx.shadowBlur = (grabbedId === o.id ? 22 : 14) * scale
    ctx.drawImage(o.sprite, -w / 2, -h / 2, w, h)
    if (selectedId === o.id) {
      ctx.shadowColor = 'transparent'
      ctx.lineWidth = 1.5 * scale
      ctx.strokeStyle = grabbedId === o.id ? '#c6b9ff' : 'rgba(255,255,255,.55)'
      ctx.strokeRect(-w / 2, -h / 2, w, h)
    }
    ctx.restore()
  }
  void aspect
}

export function selectInteractiveObject(id: string) {
  if (objects.some((o) => o.id === id)) { selectedId = id; changed() }
}

export function handleInteractiveVoice(text: string) {
  const t = text.toLowerCase()
  const o = objects.find((x) => x.id === selectedId) ?? (objects.length === 1 ? objects[0] : null)
  if (!o) return false
  if (/\b(make|scale|grow).{0,20}\b(bigger|larger|huge)\b/.test(t)) o.width = clamp(o.width * 1.2, 0.08, 0.72)
  else if (/\b(make|scale|shrink).{0,20}\b(smaller|tiny)\b/.test(t)) o.width = clamp(o.width * 0.82, 0.08, 0.72)
  else if (/\b(move|put|place).{0,24}\bleft\b/.test(t)) o.x = clamp(o.x - 0.06, 0.02, 0.98)
  else if (/\b(move|put|place).{0,24}\bright\b/.test(t)) o.x = clamp(o.x + 0.06, 0.02, 0.98)
  else if (/\b(move|put|place).{0,24}\b(up|higher|top)\b/.test(t)) o.y = clamp(o.y - 0.06, 0.03, 0.97)
  else if (/\b(move|put|place).{0,24}\b(down|lower)\b/.test(t)) o.y = clamp(o.y + 0.06, 0.03, 0.97)
  else if (/\b(spin|rotate).{0,12}\b(left|counterclockwise)\b/.test(t)) o.rotation -= Math.PI / 8
  else if (/\b(spin|rotate).{0,12}\b(right|clockwise)\b/.test(t)) o.rotation += Math.PI / 8
  else if (/\b(center|reset position)\b/.test(t)) { o.x = 0.5; o.y = 0.48; o.rotation = 0; o.width = 0.28 }
  else if (/\b(delete|remove|drop)\b/.test(t)) { removeInteractiveObject(o.id); return true }
  else return false
  changed()
  return true
}

function midpoint(a: Vec2, b: Vec2): Vec2 { return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }
function distance(a: Vec2, b: Vec2, aspect: number) { return Math.hypot((a[0] - b[0]) * aspect, a[1] - b[1]) }
function clamp(n: number, lo: number, hi: number) { return Math.min(hi, Math.max(lo, n)) }
