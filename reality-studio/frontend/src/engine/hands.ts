/**
 * MediaPipe hand tracking + pointing / dwell / pinch interpretation.
 *
 * Pointing: index finger extended, ≥2 other fingers curled. A ray is cast from the index MCP (5) through the
 * fingertip (8) in aspect-corrected image space and marched across tracked object masks (pixel-accurate), then
 * across detector boxes. Because the tracker removes the hand from object masks, a fingertip resting *on* an object
 * still hits the object right next to the tip (we start the march at the tip and also probe a small disk around it).
 */
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision'
import { bump, isLocal, live } from './live'
import type { Landmarks, Vec2 } from './types'

const DWELL_MS = 320
const HOLD_MS = 3500
const IGNORE_LABELS = new Set(['person', 'dining table', 'bed', 'couch', 'chair'])

export class Hands {
  private lm: HandLandmarker | null = null
  private lastVideoTime = -1
  private times: number[] = []
  private dwellStart = 0
  private dwellKey = ''
  private wasPinch = false
  raw3d: [number, number, number][][] = []
  onPinch: (target: Vec2, id: string | null) => void = () => {}

  async init() {
    const tries: [string, string, 'GPU' | 'CPU'][] = [
      ['/mediapipe/wasm', '/mediapipe/hand_landmarker.task', 'GPU'],
      ['/mediapipe/wasm', '/mediapipe/hand_landmarker.task', 'CPU'],
      ['https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm',
        'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task', 'GPU'],
    ]
    for (const [wasm, model, delegate] of tries) {
      try {
        const fs = await FilesetResolver.forVisionTasks(wasm)
        this.lm = await HandLandmarker.createFromOptions(fs, {
          baseOptions: { modelAssetPath: model, delegate },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        })
        live.handsReady = true
        live.handsError = null
        bump()
        return
      } catch (e) {
        live.handsError = String((e as Error)?.message ?? e).slice(0, 160)
      }
    }
    bump()
  }

  /** Run on the newest video frame (no-op if the frame did not change). */
  update(video: HTMLVideoElement, enabled: boolean) {
    const now = performance.now()
    if (!enabled || !this.lm || video.readyState < 2) {
      if (live.hands.hands.length) {
        live.hands = { hands: [], pointing: false, target: null, tip: null, targetId: null, dwell: 0, pinch: false, ts: now }
        this.raw3d = []
      }
      return
    }
    if (video.currentTime === this.lastVideoTime) return
    this.lastVideoTime = video.currentTime
    let res
    try {
      res = this.lm.detectForVideo(video, now)
    } catch {
      return
    }
    this.times.push(now)
    while (this.times.length && now - this.times[0] > 1000) this.times.shift()
    live.fps.hands = this.times.length
    this.raw3d = res.landmarks.map((h) => h.map((p) => [p.x, p.y, p.z] as [number, number, number]))
    const hands: Landmarks[] = res.landmarks.map((h) => h.map((p) => [p.x, p.y] as Vec2))
    const aspect = video.videoWidth / Math.max(1, video.videoHeight)
    this.interpret(hands, aspect, now)
  }

  private interpret(hands: Landmarks[], aspect: number, now: number) {
    let best: { tip: Vec2; dir: Vec2; score: number; hand: Landmarks } | null = null
    let pinch = false
    for (const h of hands) {
      const p = pointingPose(h, aspect)
      if (p && (!best || p.score > best.score)) best = { ...p, hand: h }
      const palm = dist(h[0], h[5], aspect)
      if (dist(h[4], h[8], aspect) < 0.32 * palm && !isExtended(h, 12, 10, aspect)) pinch = true
    }
    let target: Vec2 | null = null
    let targetId: string | null = null
    if (best) {
      const hit = castRay(best.tip, best.dir, aspect)
      target = hit.point
      targetId = hit.id
    }
    const key = targetId ?? (target ? `${Math.round(target[0] * 20)},${Math.round(target[1] * 20)}` : '')
    if (key !== this.dwellKey) {
      this.dwellKey = key
      this.dwellStart = now
    }
    const dwell = best && target ? Math.min(1, (now - this.dwellStart) / DWELL_MS) : 0
    if (best && target && dwell >= 1) live.pointedHold = { target, id: targetId, t: now }
    if (pinch && !this.wasPinch) {
      const hold = live.pointedHold
      if (hold && now - hold.t < 1500) this.onPinch(hold.target, hold.id)
    }
    this.wasPinch = pinch
    live.hands = { hands, pointing: !!best, target, tip: best?.tip ?? null, targetId, dwell, pinch, ts: now }
  }
}

/** The object the user means by "this"/"that": live pointing target, else the recently held one. */
export function pointedTarget(): { target: Vec2; id: string | null } | null {
  const h = live.hands
  if (h.pointing && h.target && h.dwell > 0.4) return { target: h.target, id: h.targetId }
  const hold = live.pointedHold
  if (hold && performance.now() - hold.t < HOLD_MS) return hold
  return null
}

function dist(a: Vec2, b: Vec2, aspect: number) {
  return Math.hypot((a[0] - b[0]) * aspect, a[1] - b[1])
}

function isExtended(h: Landmarks, tip: number, pip: number, aspect: number) {
  return dist(h[0], h[tip], aspect) > dist(h[0], h[pip], aspect) * 1.12
}

function pointingPose(h: Landmarks, aspect: number): { tip: Vec2; dir: Vec2; score: number } | null {
  if (h.length < 21) return null
  if (!isExtended(h, 8, 6, aspect)) return null
  const curled = [[12, 10], [16, 14], [20, 18]].filter(([t, p]) => !isExtended(h, t, p, aspect)).length
  if (curled < 2) return null
  const v1: Vec2 = [(h[6][0] - h[5][0]) * aspect, h[6][1] - h[5][1]]
  const v2: Vec2 = [(h[8][0] - h[6][0]) * aspect, h[8][1] - h[6][1]]
  const n1 = Math.hypot(...v1), n2 = Math.hypot(...v2)
  if (n1 < 1e-4 || n2 < 1e-4) return null
  const straight = (v1[0] * v2[0] + v1[1] * v2[1]) / (n1 * n2)
  if (straight < 0.6) return null
  const d: Vec2 = [(h[8][0] - h[5][0]) * aspect, h[8][1] - h[5][1]]
  const n = Math.hypot(...d)
  return { tip: h[8], dir: [d[0] / n, d[1] / n], score: straight + curled * 0.2 }
}

function maskAt(x: number, y: number): string | null {
  const W = live.maskW, H = live.maskH
  if (!W || x < 0 || y < 0 || x >= 1 || y >= 1) return null
  const i = Math.floor(y * H) * W + Math.floor(x * W)
  let best: string | null = null, bestDepth = -1
  for (const [id, o] of live.objects) {
    if (isLocal(id) || o.mask[i] < 128) continue
    // among overlapping objects prefer the nearer one
    const d = o.info.depth ?? 0
    if (d > bestDepth) {
      best = id
      bestDepth = d
    }
  }
  return best
}

function castRay(tip: Vec2, dir: Vec2, aspect: number): { point: Vec2; id: string | null } {
  const at = (s: number): Vec2 => [tip[0] + (dir[0] * s) / aspect, tip[1] + dir[1] * s]
  // 1) the fingertip is touching an object: probe a small disk around the tip
  for (const r of [0.012, 0.025]) {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2
      const p: Vec2 = [tip[0] + (Math.cos(a) * r) / aspect, tip[1] + Math.sin(a) * r]
      const id = maskAt(p[0], p[1])
      if (id) return { point: p, id }
    }
  }
  // 2) march along the pointing ray over tracked masks
  for (let s = 0; s < 0.9; s += 0.008) {
    const p = at(s)
    if (p[0] < 0 || p[1] < 0 || p[0] > 1 || p[1] > 1) break
    const id = maskAt(p[0], p[1])
    if (id) return { point: at(s + 0.015), id }
  }
  // 3) detector proposals: the first (smallest) box the ray enters
  const dets = live.detections.filter((d) => !IGNORE_LABELS.has(d.label))
  for (let s = 0.01; s < 0.9; s += 0.01) {
    const p = at(s)
    if (p[0] < 0 || p[1] < 0 || p[0] > 1 || p[1] > 1) break
    const inside = dets.filter((d) => p[0] >= d.bbox[0] && p[0] <= d.bbox[2] && p[1] >= d.bbox[1] && p[1] <= d.bbox[3])
    if (inside.length) {
      inside.sort((a, b) => (a.bbox[2] - a.bbox[0]) * (a.bbox[3] - a.bbox[1]) - (b.bbox[2] - b.bbox[0]) * (b.bbox[3] - b.bbox[1]))
      const d = inside[0]
      return { point: [(d.bbox[0] + d.bbox[2]) / 2, (d.bbox[1] + d.bbox[3]) / 2], id: d.id }
    }
  }
  // 4) nothing known there: a point just beyond the fingertip, segmented on demand
  return { point: at(0.06), id: null }
}

export const hands = new Hands()
