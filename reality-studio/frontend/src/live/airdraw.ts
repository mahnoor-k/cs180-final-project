/**
 * Air drawing for live mode. MediaPipe tracks the hand on the raw camera; pinching thumb and index finger draws
 * glowing ink on an overlay (never sent to Reactor). When the hand stops drawing for a moment, the sketch is handed
 * to the session: Claude sees a camera frame with the sketch painted in, decides what it depicts, and Reactor adds
 * that real object at the same place and size while the ink shimmers and dissolves.
 */
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision'
import { create } from 'zustand'
import { sfx } from './sfx'
import { isOpenPalm, isPinch, pinchRatio, type Landmark } from './gesture'

export type Pt = [number, number]
export type Box = { left: number; right: number; top: number; bottom: number }
export type Pose = 'placed' | 'held' | 'worn'

interface DrawState {
  /** pinching draws only while this is on */
  mode: boolean
  strokes: number
  handReady: boolean
  /** a sketch is being turned into an object */
  materializing: boolean
  /** short how-to shown after the first object appears */
  tip: string | null
}

export const useDraw = create<DrawState>(() => ({
  mode: false, strokes: 0, handReady: false, materializing: false, tip: null,
}))
const set = useDraw.setState

/** opening a pinch drags the pen point a little first (and is confirmed a frame late); that much of the end is dropped */
const LIFT_TRIM_MS = 140
/** a pinch must be seen (or gone) this many frames in a row before the pen goes down (or up) */
const PINCH_FRAMES = 2
/** the tracker losing the hand this briefly mid-stroke (blur, a finger hiding the tip) doesn't lift the pen */
const DROPOUT_MS = 180
const MIN_STEP = 0.003
/** pause after the last stroke before the sketch becomes real */
const SETTLE_MS = 1400
/** hold an open palm this long to make the sketch real right away */
const PALM_MS = 500
/** sketches smaller than this (fraction of frame diagonal) are treated as accidental pinches */
const MIN_EXTENT = 0.05
const INK = '#f2c879'
/** One Euro filter (Casiez et al.): smooth when slow, responsive when fast. */
class OneEuro {
  private x: number | null = null
  private dx = 0
  private t = 0
  private minCutoff = 1.2
  private beta = 8
  private dCutoff = 1
  private static alpha(cutoff: number, dt: number) {
    const tau = 1 / (2 * Math.PI * cutoff)
    return 1 / (1 + tau / dt)
  }
  filter(v: number, tMs: number) {
    if (this.x === null) { this.x = v; this.t = tMs; return v }
    const dt = Math.max(1e-3, (tMs - this.t) / 1000)
    this.t = tMs
    const a = OneEuro.alpha(this.dCutoff, dt)
    this.dx = a * ((v - this.x) / dt) + (1 - a) * this.dx
    const b = OneEuro.alpha(this.minCutoff + this.beta * Math.abs(this.dx), dt)
    this.x = b * v + (1 - b) * this.x
    return this.x
  }
  reset() { this.x = null; this.dx = 0 }
}

interface Group { id: number; strokes: Pt[][]; t0: number; fadeAt: number | null }
interface Label { text: string; at: Pt; t0: number }

/** Strokes in normalized coords → bounding box in percent of the frame. */
export function boundsOf(strokes: Pt[][]): Box | null {
  const pts = strokes.flat()
  if (!pts.length) return null
  const pc = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 100)
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  return { left: pc(Math.min(...xs)), right: pc(Math.max(...xs)), top: pc(Math.min(...ys)), bottom: pc(Math.max(...ys)) }
}

function path(ctx: CanvasRenderingContext2D, s: Pt[], W: number, H: number) {
  ctx.beginPath()
  ctx.moveTo(s[0][0] * W, s[0][1] * H)
  // quadratic curves through midpoints: smooth ink from jittery samples
  for (let i = 1; i < s.length - 1; i++) {
    const mx = ((s[i][0] + s[i + 1][0]) / 2) * W
    const my = ((s[i][1] + s[i + 1][1]) / 2) * H
    ctx.quadraticCurveTo(s[i][0] * W, s[i][1] * H, mx, my)
  }
  const e = s[s.length - 1]
  ctx.lineTo(e[0] * W, e[1] * H)
}

/** Plain, high-contrast version of the sketch for Claude's snapshot: white lines with a dark edge. */
export function paintSketch(ctx: CanvasRenderingContext2D, strokes: Pt[][], W: number, H: number) {
  const lw = Math.max(3, H * 0.012)
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const [color, width] of [['rgba(0,0,0,0.6)', lw * 1.8], ['#ffffff', lw]] as const) {
    ctx.strokeStyle = color
    ctx.lineWidth = width
    for (const s of strokes) if (s.length > 1) { path(ctx, s, W, H); ctx.stroke() }
  }
  ctx.restore()
}

class AirDraw {
  private lm: HandLandmarker | null = null
  private raw: HTMLVideoElement | null = null
  private overlay: HTMLCanvasElement | null = null
  private strokes: Pt[][] = []
  private current: Pt[] | null = null
  private groups: Group[] = []
  private nextGroup = 1
  private pinching = false
  /** consecutive frames disagreeing with `pinching` */
  private pinchFlip = 0
  private seenAt = 0
  /** when an open palm (the "done" gesture) started, and where its centre is */
  private palmSince: number | null = null
  private palmAt: Pt | null = null
  /** when each point of the current stroke was added */
  private times: number[] = []
  private cursor: Pt | null = null
  private fx = new OneEuro()
  private fy = new OneEuro()
  private lastTime = -1
  private lastInk = 0
  private holdUntil = 0
  private labels: Label[] = []
  private tipShown = false
  /** called once the user pauses after drawing; the session turns the sketch into an object */
  onSketch: (() => void) | null = null
  /** called when a new sketch begins, so a Reactor session can start connecting while the user draws */
  onStrokeStart: (() => void) | null = null
  start(camera: MediaStream) {
    const v = Object.assign(document.createElement('video'), { muted: true, playsInline: true, srcObject: camera })
    this.raw = v
    void v.play().catch(() => {})
    const loop = () => {
      try { this.frame() } catch (e) { console.warn('airdraw frame', e) }
      requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
    void this.initHands()
  }

  attachOverlay(c: HTMLCanvasElement | null) {
    this.overlay = c
  }

  setMode(on: boolean) {
    if (!on) this.endStroke()
    set({ mode: on })
  }

  clear() {
    this.strokes = []
    this.current = null
    set({ strokes: 0 })
  }

  undoStroke(): boolean {
    if (!this.strokes.length) return false
    this.strokes.pop()
    this.current = null
    set({ strokes: this.strokes.length })
    return true
  }

  get hasDrawing() {
    return this.strokes.length > 0
  }

  get bounds(): Box | null {
    return boundsOf(this.strokes)
  }

  /** Speech in progress: don't auto-materialize yet, the user may be naming the sketch. */
  hold(ms = 1500) {
    this.holdUntil = performance.now() + ms
  }

  /** Move the pending sketch into a shimmering group while it is being made real. */
  take(): { id: number; strokes: Pt[][] } | null {
    this.endStroke()
    if (!this.strokes.length) return null
    const g: Group = { id: this.nextGroup++, strokes: this.strokes, t0: performance.now(), fadeAt: null }
    this.groups.push(g)
    this.strokes = []
    set({ strokes: 0, materializing: true })
    return { id: g.id, strokes: g.strokes }
  }

  /** The object is on its way: dissolve the ink (after Reactor has had a moment to draw it). Not used: hand it back.
   *  Once a sketch became an object, drawing mode ends. */
  release(id: number, used: boolean, obj?: { id: string; label: string }) {
    const g = this.groups.find((x) => x.id === id)
    if (!g) return
    if (used) {
      g.fadeAt = performance.now() + 1200
      if (obj) {
        const b = boundsOf(g.strokes)!
        setTimeout(() => {
          sfx.chime()
          this.label(obj.label, [(b.left + b.right) / 200, b.top / 100])
        }, 1000)
        this.setMode(false)
        if (!this.tipShown) {
          this.tipShown = true
          set({ tip: 'Say “move it left”, “make it bigger” or “put it on my head”' })
          setTimeout(() => set({ tip: null }), 7000)
        }
      }
    } else {
      this.groups = this.groups.filter((x) => x !== g)
      this.strokes = [...g.strokes, ...this.strokes]
      this.lastInk = performance.now() + 60_000 // don't immediately retry the same sketch
      set({ strokes: this.strokes.length })
    }
    set({ materializing: this.groups.some((x) => x.fadeAt === null) })
  }

  /** A short name tag that floats up from a point (normalized raw-camera coords) and fades. */
  label(text: string, at: Pt) {
    if (text) this.labels.push({ text, at, t0: performance.now() })
  }

  /** Dev/test: add a finished stroke in normalized raw-camera coordinates. */
  addStroke(points: Pt[]) {
    if (points.length > 1) this.strokes.push(points)
    this.lastInk = performance.now()
    set({ strokes: this.strokes.length })
  }

  private async initHands() {
    for (const delegate of ['GPU', 'CPU'] as const) {
      try {
        const fs = await FilesetResolver.forVisionTasks('/mediapipe/wasm')
        this.lm = await HandLandmarker.createFromOptions(fs, {
          baseOptions: { modelAssetPath: '/mediapipe/hand_landmarker.task', delegate }, runningMode: 'VIDEO', numHands: 2,
          minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5,
        })
        set({ handReady: true })
        return
      } catch { /* next */ }
    }
  }

  private frame() {
    const v = this.raw
    const now = performance.now()
    if (v && v.readyState >= 2) {
      if (useDraw.getState().mode) this.track(v, now)
      else if (this.cursor) { this.cursor = null; this.pinching = false; this.endStroke() }
    }
    this.maybeSettle(now)
    this.paint(now)
  }

  private maybeSettle(now: number) {
    if (this.current || !this.strokes.length || !this.onSketch) return
    if (now - this.lastInk < SETTLE_MS || now < this.holdUntil) return
    const b = this.bounds!
    if (Math.hypot(b.right - b.left, b.bottom - b.top) / 100 < MIN_EXTENT) { this.clear(); return }
    this.onSketch()
  }

  private track(v: HTMLVideoElement, now: number) {
    if (!this.lm || v.currentTime === this.lastTime) return
    this.lastTime = v.currentTime
    let res
    try { res = this.lm.detectForVideo(v, now) } catch { return }
    const aspect = (v.videoWidth || 16) / (v.videoHeight || 9)
    const k = this.pickHand(res.landmarks, aspect)
    const h = res.landmarks[k]
    if (!h) {
      // a brief miss mid-stroke is the tracker (motion blur, a finger hiding the tip), not the user lifting the pen
      if (this.current && now - this.seenAt < DROPOUT_MS) return
      this.cursor = null; this.pinching = false; this.pinchFlip = 0; this.endStroke(); this.fx.reset(); this.fy.reset()
      this.palmSince = null
      return
    }
    this.seenAt = now
    const was = this.pinching
    // debounce: one odd frame (a fingertip briefly mislocated) neither starts nor breaks a stroke
    if (isPinch(h, aspect, was) !== was) {
      if (++this.pinchFlip >= PINCH_FRAMES) { this.pinching = !was; this.pinchFlip = 0 }
    } else this.pinchFlip = 0
    // the pen is between thumb and index tip
    const pen: Pt = [(h[4].x + h[8].x) / 2, (h[4].y + h[8].y) / 2]
    // the cursor jumped (other hand, or the hand came back elsewhere): don't smooth across the jump
    if (!this.pinching && this.cursor && Math.hypot((pen[0] - this.cursor[0]) * aspect, pen[1] - this.cursor[1]) > 0.15) {
      this.fx.reset(); this.fy.reset()
    }
    const p: Pt = [this.fx.filter(pen[0], now), this.fy.filter(pen[1], now)]
    this.cursor = p

    if (!this.pinching) {
      this.endStroke(now - LIFT_TRIM_MS)
      this.palm(res.landmarks, aspect, now)
      return
    }
    this.palmSince = null
    this.lastInk = now
    if (!this.current) {
      if (!this.strokes.length) this.onStrokeStart?.()
      this.current = [p]
      this.times = [now]
      this.strokes.push(this.current)
      set({ strokes: this.strokes.length })
      return
    }
    const last = this.current[this.current.length - 1]
    if (Math.hypot((p[0] - last[0]) * aspect, p[1] - last[1]) > MIN_STEP) { this.current.push(p); this.times.push(now) }
  }

  /**
   * Which of up to two hands to follow. Mid-pinch: the one at the pen, so a second hand
   * entering the frame can't steal the stroke. Otherwise a hand that is pinching, else the one nearest the cursor.
   */
  private pickHand(hands: Landmark[][], aspect: number): number {
    if (hands.length < 2) return hands.length - 1
    const gap = (h: Landmark[]) => this.cursor
      ? Math.hypot(((h[4].x + h[8].x) / 2 - this.cursor[0]) * aspect, (h[4].y + h[8].y) / 2 - this.cursor[1]) : 0
    const best = (score: (h: Landmark[]) => number) => hands.reduce((b, h, i) => score(h) < score(hands[b]) ? i : b, 0)
    if (this.pinching && this.cursor) return best(gap)
    const pinched = hands.findIndex((h) => isPinch(h, aspect))
    if (pinched >= 0) return pinched
    return this.cursor ? best(gap) : best((h) => pinchRatio(h, aspect))
  }

  /** Open palm (either hand) held after drawing: "done", make it real now instead of waiting for the pause. */
  private palm(hands: Landmark[][], aspect: number, now: number) {
    const h = hands.find((x) => isOpenPalm(x, aspect))
    if (!this.strokes.length || !this.onSketch || !h) { this.palmSince = null; return }
    const c: Pt = [(h[0].x + h[9].x) / 2, (h[0].y + h[9].y) / 2]
    this.palmAt = this.palmSince === null || !this.palmAt ? c : [this.palmAt[0] * 0.6 + c[0] * 0.4, this.palmAt[1] * 0.6 + c[1] * 0.4]
    this.palmSince ??= now
    if (now - this.palmSince < PALM_MS) return
    this.palmSince = null
    const b = this.bounds!
    if (Math.hypot(b.right - b.left, b.bottom - b.top) / 100 < MIN_EXTENT) { this.clear(); return }
    this.holdUntil = 0
    this.onSketch()
  }

  /** `cutoff`: drop points added after this time (the hook from curling the finger) */
  private endStroke(cutoff?: number) {
    if (this.current && cutoff !== undefined) {
      let n = this.times.length
      while (n > 1 && this.times[n - 1] > cutoff) n--
      this.current.length = Math.min(this.current.length, n)
    }
    if (this.current && this.current.length < 3) {
      this.strokes = this.strokes.filter((s) => s !== this.current)
      set({ strokes: this.strokes.length })
    }
    if (this.current) this.lastInk = performance.now()
    this.current = null
  }

  /** Glowing gold ink; sketches being made real shimmer, then dissolve into sparks. */
  private paint(now: number) {
    const o = this.overlay
    const v = this.raw
    if (!o) return
    const w = v?.videoWidth || 1280
    const h = v?.videoHeight || 720
    if (o.width !== w || o.height !== h) { o.width = w; o.height = h }
    const c = o.getContext('2d')!
    c.clearRect(0, 0, w, h)
    const lw = Math.max(4, h * 0.009)
    c.lineCap = 'round'
    c.lineJoin = 'round'

    const ink = (strokes: Pt[][], alpha: number, glow: number, width = lw) => {
      if (alpha <= 0) return
      c.save()
      c.globalAlpha = alpha
      c.shadowColor = INK
      c.shadowBlur = glow
      c.strokeStyle = INK
      c.lineWidth = width * 1.9
      for (const s of strokes) if (s.length > 1) { path(c, s, w, h); c.stroke() }
      c.shadowBlur = 0
      c.strokeStyle = '#fffaf0'
      c.lineWidth = width * 0.8
      for (const s of strokes) if (s.length > 1) { path(c, s, w, h); c.stroke() }
      c.restore()
    }

    ink(this.strokes, 1, 18)

    this.groups = this.groups.filter((g) => !g.fadeAt || now - g.fadeAt < 1100)
    for (const g of this.groups) {
      const t = (now - g.t0) / 1000
      const fade = g.fadeAt ? Math.max(0, now - g.fadeAt) / 1100 : 0
      const pulse = 0.75 + 0.25 * Math.sin(t * 7)
      ink(g.strokes, (1 - fade) * pulse, 26 + 14 * Math.sin(t * 5), lw * (1 + fade * 0.6))
      // sparks drifting off the ink
      const pts = g.strokes.flat()
      const n = g.fadeAt ? 60 : 18
      c.save()
      c.fillStyle = '#fff4d6'
      c.shadowColor = INK
      c.shadowBlur = 10
      for (let i = 0; i < n && pts.length; i++) {
        const seed = (i * 9301 + Math.floor(now / 90) * 49297) % 233280
        const p = pts[seed % pts.length]
        const ang = (seed / 233280) * Math.PI * 2
        const r = (g.fadeAt ? 4 + fade * 40 : 3 + ((now / 30 + i * 7) % 14)) * (h / 720)
        c.globalAlpha = (1 - fade) * (0.4 + 0.6 * ((seed % 100) / 100))
        c.beginPath()
        c.arc(p[0] * w + Math.cos(ang) * r, p[1] * h + Math.sin(ang) * r - fade * 20, 1.6 * (h / 720) + 1, 0, Math.PI * 2)
        c.fill()
      }
      c.restore()
    }

    this.labels = this.labels.filter((l) => now - l.t0 < 3200)
    for (const l of this.labels) {
      const t = (now - l.t0) / 3200
      const alpha = Math.min(1, t * 8) * Math.min(1, (1 - t) * 4)
      const fs = Math.round(20 * (h / 720))
      c.save()
      c.translate(Math.min(0.92, Math.max(0.08, l.at[0])) * w, Math.max(0.06, l.at[1] - 0.03 - t * 0.04) * h)
      c.scale(-1, 1) // the overlay is mirrored on screen; un-mirror the text
      c.globalAlpha = alpha
      c.font = `600 ${fs}px Inter, ui-sans-serif, system-ui, sans-serif`
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      const tw = c.measureText(l.text).width
      c.fillStyle = 'rgba(10,10,12,0.55)'
      c.beginPath()
      c.roundRect(-tw / 2 - fs * 0.7, -fs * 0.85, tw + fs * 1.4, fs * 1.7, fs * 0.85)
      c.fill()
      c.strokeStyle = 'rgba(242,200,121,0.45)'
      c.lineWidth = 1
      c.stroke()
      c.fillStyle = '#fff6e3'
      c.fillText(l.text, 0, 1)
      c.restore()
    }

    const drawing = useDraw.getState().mode
    if (this.cursor && drawing) {
      const [x, y] = [this.cursor[0] * w, this.cursor[1] * h]
      const active = this.pinching
      c.save()
      c.beginPath()
      c.arc(x, y, active ? 9 : 15, 0, Math.PI * 2)
      c.lineWidth = 2.5
      c.strokeStyle = active ? INK : 'rgba(255,255,255,0.75)'
      c.fillStyle = active ? 'rgba(242,200,121,0.55)' : 'transparent'
      c.shadowColor = INK
      c.shadowBlur = active ? 16 : 0
      c.fill()
      c.stroke()
      c.restore()
    }

    if (this.palmSince !== null && this.palmAt) {
      const k = Math.min(1, (now - this.palmSince) / PALM_MS)
      const [x, y] = [this.palmAt[0] * w, this.palmAt[1] * h]
      const r = Math.min(w, h) * 0.06
      c.save()
      c.lineWidth = 4
      c.lineCap = 'round'
      c.strokeStyle = 'rgba(255,255,255,0.18)'
      c.beginPath()
      c.arc(x, y, r, 0, Math.PI * 2)
      c.stroke()
      c.strokeStyle = INK
      c.shadowColor = INK
      c.shadowBlur = 14
      c.beginPath()
      c.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2)
      c.stroke()
      c.restore()
    }
  }
}

export const airdraw = new AirDraw()

const DRAW_ON = /\b(let me draw|start drawing|draw mode|(i )?(want|wanna|going|gonna) (to )?draw)\b/i
const DRAW_OFF = /\b(stop drawing|done drawing|finished drawing|i'?m done drawing)\b/i
const DRAW_CLEAR = /\b(clear|erase|delete|remove|wipe)\b.*\b(drawing|sketch|doodle|lines?)\b/i
const RESET = /\b(undo (everything|all)|reset( reality| everything)?|back to (normal|reality)|clear (everything|all)|start over|remove (all|everything))\b/i
const UNDO = /^\s*(undo( that| it| the last( one| line| stroke)?)?|go back|never ?mind)\s*[.!]?\s*$/i

/** True if the utterance is a drawing command, which never needs a Reactor session. */
export function isDrawCommand(said: string): boolean {
  return DRAW_OFF.test(said) || DRAW_CLEAR.test(said) || DRAW_ON.test(said)
    || (useDraw.getState().mode && UNDO.test(said) && airdraw.hasDrawing)
}

/** Drawing commands handled instantly in the browser. Returns a reply, or null to pass the utterance on. */
export function drawCommand(said: string, hasEdits: boolean): string | null {
  if (DRAW_OFF.test(said)) { airdraw.setMode(false); return 'Drawing off' }
  if (DRAW_CLEAR.test(said)) { airdraw.clear(); return 'Drawing cleared' }
  if (DRAW_ON.test(said)) { airdraw.setMode(true); return 'Pinch to draw' }
  // while sketching, "undo" removes the last line rather than the last edit
  if (useDraw.getState().mode && !hasEdits && UNDO.test(said) && airdraw.undoStroke()) return 'Line removed'
  if (RESET.test(said)) { airdraw.clear(); airdraw.setMode(false) }
  return null
}
