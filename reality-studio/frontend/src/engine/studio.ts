/**
 * Top-level orchestration: owns the camera, renderer and render loop and wires vision/hands/voice/scene together.
 * React components call into `studio` but never run per-frame work themselves.
 */
import { runCommand } from './agent'
import { Camera, type Resolution } from './camera'
import { hands } from './hands'
import { bump, isLocal, live } from './live'
import { metrics, observeStates, sample } from './metrics'
import { parts } from './parts'
import { recorder } from './recorder'
import { Renderer } from './renderer/renderer'
import { useScene } from './scene'
import { useSettings } from './settings'
import { setSoundsEnabled, sfx } from './sounds'
import type { HealthInfo, Vec2 } from './types'
import { vision } from './vision'

export interface StudioUi {
  reselectId: string | null
  annotating: boolean
  annotation: Vec2[]
  toast: { text: string; tone: 'info' | 'warn' | 'error'; t: number } | null
  fatal: string | null
}

class Studio {
  camera: Camera | null = null
  renderer: Renderer | null = null
  ui: StudioUi = { reselectId: null, annotating: false, annotation: [], toast: null, fatal: null }
  private raf = 0
  private frameTimes: number[] = []
  private lastSample = 0
  private lastStab = 0
  private stabPrev: Uint8ClampedArray | null = null
  private stabCanvas: OffscreenCanvas | null = null
  private thumbQueue = new Set<string>()
  private started = false
  private healthTimer = 0

  async init(canvas: HTMLCanvasElement) {
    if (this.started) {
      // React StrictMode / HMR: re-attach to the new canvas
      this.attachCanvas(canvas)
      return
    }
    this.started = true
    this.camera = new Camera()
    this.attachCanvas(canvas)
    this.wire()
    vision.connect()
    void hands.init()
    setTimeout(() => void parts.init(), 2500) // person-parts model (hair / face / clothes), warmed in the background
    void this.pollHealth()
    const s = useSettings.getState()
    setSoundsEnabled(s.sounds)
    vision.settings({ mode: s.trackingMode, debug: s.devMode })
    useSettings.subscribe((n, o) => {
      if (n.trackingMode !== o.trackingMode) vision.settings({ mode: n.trackingMode })
      if (n.devMode !== o.devMode) vision.settings({ debug: n.devMode })
      if (n.sounds !== o.sounds) setSoundsEnabled(n.sounds)
      if ((n.resolution !== o.resolution || n.cameraId !== o.cameraId) && live.camera.source === 'webcam') void this.startCamera()
    })
    await this.startCamera()
    this.loop()
  }

  private attachCanvas(canvas: HTMLCanvasElement) {
    if (this.renderer?.canvas === canvas) return
    try {
      this.renderer = new Renderer(canvas)
      live.gpu = this.renderer.gpuName
      recorder.attach(canvas)
    } catch (e) {
      this.ui.fatal = String((e as Error).message ?? e)
      console.error(e)
    }
    bump()
  }

  private async pollHealth() {
    clearTimeout(this.healthTimer)
    try {
      const r = await fetch('/api/health')
      if (r.ok) live.health = (await r.json()) as HealthInfo
    } catch {
      live.health = null
    }
    bump()
    this.healthTimer = window.setTimeout(() => this.pollHealth(), live.health?.models.state === 'ready' ? 15000 : 3000)
  }

  async startCamera() {
    const s = useSettings.getState()
    await this.camera?.start(s.cameraId, s.resolution as Resolution)
  }

  async startVideoFile(f: File | string) {
    await this.camera?.startFile(f)
  }

  stopCamera() {
    this.camera?.stop()
  }

  /* ------------------------------------------------------------------ wiring */
  private wire() {
    vision.onNewObject = (id, label) => {
      useScene.getState().ensureObject(id, label)
      this.renderer?.markNewObject(id)
      this.thumbQueue.add(id)
    }
    vision.onObjectGone = (id) => {
      useScene.getState().removeObject(id)
    }
    vision.onTracks = () => {
      observeStates()
      for (const id of this.thumbQueue) {
        const o = live.objects.get(id)
        if (!o?.info.bbox) continue
        const url = this.renderer?.thumbnail(id)
        if (url) useScene.getState().setThumbnail(id, url)
        this.thumbQueue.delete(id)
      }
    }
    // pinch while pointing = select (with a short flash) without speaking
    hands.onPinch = (target, id) => void this.selectAt(target, { knownId: id, source: 'gesture' })
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop)
    const video = this.camera?.video ?? null
    const s = useSettings.getState()
    try {
      if (video && live.camera.active) {
        hands.update(video, s.gestures)
        void vision.pump(video, hands.raw3d)
      }
      this.renderer?.render(live.camera.active ? video : null)
      if (live.camera.active) parts.update(this.renderer?.source ?? null)
      recorder.tick()
    } catch (e) {
      console.error(e)
      this.ui.fatal = String((e as Error).message ?? e)
      cancelAnimationFrame(this.raf)
      bump()
      return
    }
    const now = performance.now()
    this.frameTimes.push(now)
    while (this.frameTimes.length && now - this.frameTimes[0] > 1000) this.frameTimes.shift()
    live.fps.render = this.frameTimes.length
    if (now - this.lastStab > 250) {
      this.lastStab = now
      this.measureStability()
    }
    if (now - this.lastSample > 1000) {
      this.lastSample = now
      sample(live.fps.render)
      // refresh thumbnails for objects that have none yet
      for (const o of Object.values(useScene.getState().objects)) if (!o.thumbnail) this.thumbQueue.add(o.id)
    }
  }

  /** Frame-to-frame appearance stability inside edited objects: 1 − mean |ΔRGB| over their boxes (64×36 proxy). */
  private measureStability() {
    const cv = this.renderer?.canvas
    if (!cv || !cv.width || !live.objects.size) return
    const W = 64, H = 36
    this.stabCanvas ??= new OffscreenCanvas(W, H)
    const ctx = this.stabCanvas.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(cv, 0, 0, W, H)
    const px = ctx.getImageData(0, 0, W, H).data
    const prev = this.stabPrev
    this.stabPrev = new Uint8ClampedArray(px)
    if (!prev) return
    const mirror = useSettings.getState().mirror
    let sum = 0, n = 0
    for (const o of live.objects.values()) {
      const [x0, y0, x1, y1] = o.box
      const ya = Math.max(0, Math.floor(y0 * H)), yb = Math.min(H, Math.ceil(y1 * H))
      const xa = Math.max(0, Math.floor(x0 * W)), xb = Math.min(W, Math.ceil(x1 * W))
      for (let y = ya; y < yb; y++) {
        for (let x = xa; x < xb; x++) {
          const sx = mirror ? W - 1 - x : x
          const i = (y * W + sx) * 4
          sum += (Math.abs(px[i] - prev[i]) + Math.abs(px[i + 1] - prev[i + 1]) + Math.abs(px[i + 2] - prev[i + 2])) / 765
          n++
        }
      }
    }
    if (n && Number.isFinite(sum)) metrics.stability = metrics.stability * 0.8 + (1 - sum / n) * 0.2
  }

  /* ------------------------------------------------------------------ selection */
  /** Object id under an image-space point (topmost / nearest). */
  objectAt(p: Vec2): string | null {
    const W = live.maskW, H = live.maskH
    if (!W) return null
    const i = Math.min(H - 1, Math.floor(p[1] * H)) * W + Math.min(W - 1, Math.floor(p[0] * W))
    let best: string | null = null, bestD = -1
    for (const [id, o] of live.objects) {
      if (isLocal(id) || o.mask[i] < 110) continue
      const d = o.info.depth ?? 0
      if (d > bestD) { best = id; bestD = d }
    }
    return best
  }

  async selectAt(p: Vec2, opts: { knownId?: string | null; source?: 'click' | 'gesture' } = {}) {
    const sc = useScene.getState()
    if (this.ui.annotating) {
      this.ui.annotation = [...this.ui.annotation, p]
      bump()
      return
    }
    const reselect = this.ui.reselectId
    const existing = reselect ? null : (opts.knownId && sc.objects[opts.knownId] ? opts.knownId : this.objectAt(p))
    if (existing) {
      sc.select(existing)
      sfx.pop()
      return
    }
    if (!vision.open || live.backendState !== 'ready') {
      this.toast('Vision backend is not ready yet — selection needs the segmentation model', 'warn')
      return
    }
    live.applying++
    bump()
    try {
      const res = opts.knownId?.startsWith('det_') && !reselect
        ? await vision.selectDetection(opts.knownId)
        : await vision.select(p, { replaceId: reselect ?? undefined, hands: hands.raw3d })
      if (!res.ok) {
        this.toast(`Couldn't segment that: ${res.error ?? 'unknown error'}`, 'warn')
        return
      }
      useScene.getState().ensureObject(res.id, res.label)
      useScene.getState().select(res.id)
      this.renderer?.markNewObject(res.id)
      this.thumbQueue.add(res.id)
      sfx.pop()
      if (reselect) {
        this.ui.reselectId = null
        this.toast('Selection corrected', 'info')
      }
    } finally {
      live.applying--
      bump()
    }
  }

  startReselect(id: string | null) {
    this.ui.reselectId = id
    if (id) this.toast('Click the object again to correct its mask', 'info')
    bump()
  }

  /* ------------------------------------------------------------------ IoU annotation (evaluation) */
  startAnnotation() {
    this.ui.annotating = true
    this.ui.annotation = []
    this.toast('Click around the selected object to outline it; press “Finish” to score the mask', 'info')
    bump()
  }

  cancelAnnotation() {
    this.ui.annotating = false
    this.ui.annotation = []
    bump()
  }

  /** Rasterize the user's polygon at mask resolution and compute IoU against the live mask of the selected object. */
  finishAnnotation(): number | null {
    const poly = this.ui.annotation
    this.cancelAnnotation()
    const id = useScene.getState().selectedId
    const o = id ? live.objects.get(id) : null
    if (!o || poly.length < 3) {
      this.toast('Select an object and click at least 3 points', 'warn')
      return null
    }
    const W = live.maskW, H = live.maskH
    const c = new OffscreenCanvas(W, H)
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.beginPath()
    poly.forEach(([x, y], k) => (k ? ctx.lineTo(x * W, y * H) : ctx.moveTo(x * W, y * H)))
    ctx.closePath()
    ctx.fill()
    const gt = ctx.getImageData(0, 0, W, H).data
    let inter = 0, uni = 0, mp = 0, gp = 0
    for (let i = 0; i < W * H; i++) {
      const a = o.mask[i] >= 128, b = gt[i * 4] >= 128
      if (a) mp++
      if (b) gp++
      if (a && b) inter++
      if (a || b) uni++
    }
    const iou = uni ? inter / uni : 0
    metrics.annotations.push({ t: Date.now(), id: id!, frameId: live.tracksFrameId, iou: +iou.toFixed(4), maskPx: mp, gtPx: gp })
    this.toast(`IoU vs. your outline: ${(iou * 100).toFixed(1)}%`, 'info')
    return iou
  }

  /* ------------------------------------------------------------------ misc */
  toast(text: string, tone: 'info' | 'warn' | 'error' = 'info') {
    this.ui.toast = { text, tone, t: Date.now() }
    bump()
  }

  calibrateBackground() {
    this.renderer?.calibrateBackground()
    sfx.shimmer()
    this.toast('Clean plate captured — removal, levitation and resizing will use it', 'info')
  }

  resetBackground() {
    this.renderer?.resetBackground()
    this.toast('Background model reset — it will rebuild from what the camera sees', 'info')
  }

  command(text: string, source: 'typed' | 'voice' | 'ui' = 'typed') {
    return runCommand(text, { source })
  }
}

export const studio = new Studio()
