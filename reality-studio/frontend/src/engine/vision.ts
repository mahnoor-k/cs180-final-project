/**
 * WebSocket client for the Python vision backend (/ws/vision).
 *
 * Capture → (JPEG @640px + hand landmarks) → backend tracker → `tracks` (soft-mask crops per object).
 * Every sent frame is also kept as a full-resolution ImageBitmap in a small ring so the renderer can draw masks on
 * exactly the frame they were computed for (no mask/video misalignment while objects move).
 */
import { bump, isLocal, live, type ObjLive } from './live'
import { pack, unpack } from './protocol'
import type { Detection, TrackInfo, TracksMessage } from './types'

export const MAX_OBJECTS = 8
const SEND_W = 640
const MAX_IN_FLIGHT = 2
const RING = 8

type Pending = { resolve: (v: Record<string, unknown>) => void; timer: number }

export class VisionClient {
  private ws: WebSocket | null = null
  private retry = 0
  private seq = 1
  private reqSeq = 1
  private inFlight = new Map<number, number>() // frameId -> send time
  private pending = new Map<string, Pending>()
  private ring = new Map<number, ImageBitmap>()
  private enc: OffscreenCanvas | null = null
  private encCtx: OffscreenCanvasRenderingContext2D | null = null
  private layers = new Map<string, number>()
  private trackTimes: number[] = []
  private encoding = false
  private settingsSent: Record<string, unknown> = {}
  onNewObject: (id: string, label: string) => void = () => {}
  onObjectGone: (id: string) => void = () => {}
  onStatus: (msg: Record<string, unknown>) => void = () => {}
  onTracks: (frameId: number) => void = () => {}

  connect() {
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/vision`
    const ws = new WebSocket(url)
    ws.binaryType = 'arraybuffer'
    this.ws = ws
    live.backendState = 'connecting'
    ws.onopen = () => {
      this.retry = 0
      live.connected = true
      this.inFlight.clear()
      bump()
      if (Object.keys(this.settingsSent).length) this.send({ type: 'settings', ...this.settingsSent })
    }
    ws.onclose = () => {
      live.connected = false
      live.backendState = 'offline'
      this.inFlight.clear()
      for (const [, p] of this.pending) p.resolve({ ok: false, error: 'vision backend disconnected' })
      this.pending.clear()
      // tracked objects cannot survive a backend restart
      for (const id of [...live.objects.keys()]) this.dropObject(id)
      bump()
      const delay = Math.min(8000, 500 * 2 ** this.retry++)
      setTimeout(() => this.connect(), delay)
    }
    ws.onmessage = (ev) => {
      if (typeof ev.data === 'string') this.onJson(JSON.parse(ev.data))
      else this.onBinary(ev.data as ArrayBuffer)
    }
  }

  get open() {
    return this.ws?.readyState === WebSocket.OPEN
  }

  send(msg: Record<string, unknown>) {
    if (this.open) this.ws!.send(JSON.stringify(msg))
  }

  settings(s: Record<string, unknown>) {
    this.settingsSent = { ...this.settingsSent, ...s }
    this.send({ type: 'settings', ...s })
  }

  /** Called every render tick. Sends the current video frame if the pipeline has room. */
  async pump(video: HTMLVideoElement, hands: [number, number, number][][]) {
    if (!this.open || this.encoding || live.backendState !== 'ready') return
    if (this.inFlight.size >= MAX_IN_FLIGHT || video.readyState < 2 || !video.videoWidth) return
    const now = performance.now()
    // stale requests (dropped by the server) must not stall the pipeline
    for (const [id, t] of this.inFlight) if (now - t > 1500) this.inFlight.delete(id)
    this.encoding = true
    try {
      const w = SEND_W
      const h = Math.round((video.videoHeight / video.videoWidth) * w / 2) * 2
      if (!this.enc || this.enc.width !== w || this.enc.height !== h) {
        this.enc = new OffscreenCanvas(w, h)
        this.encCtx = this.enc.getContext('2d', { alpha: false })
      }
      const frameId = this.seq++
      const bitmapP = createImageBitmap(video)
      this.encCtx!.drawImage(video, 0, 0, w, h)
      const blob = await this.enc.convertToBlob({ type: 'image/jpeg', quality: 0.8 })
      const bitmap = await bitmapP
      this.ring.set(frameId, bitmap)
      for (const k of [...this.ring.keys()]) {
        if (this.ring.size <= RING) break
        if (k !== live.tracksFrameId) {
          this.ring.get(k)?.close()
          this.ring.delete(k)
        }
      }
      const jpeg = new Uint8Array(await blob.arrayBuffer())
      this.inFlight.set(frameId, performance.now())
      live.sentFrameId = frameId
      this.ws!.send(pack({ type: 'frame', frameId, ts: Date.now(), w, h, hands }, jpeg))
    } catch {
      /* video not ready / transient */
    } finally {
      this.encoding = false
    }
  }

  frameFor(id: number): ImageBitmap | null {
    return this.ring.get(id) ?? null
  }

  latestFrame(): ImageBitmap | null {
    let best = -1
    for (const k of this.ring.keys()) if (k > best) best = k
    return best >= 0 ? this.ring.get(best)! : null
  }

  layerOf(id: string): number {
    return this.layers.get(id) ?? -1
  }

  request<T = Record<string, unknown>>(msg: Record<string, unknown>, timeoutMs = 10000): Promise<T & { ok: boolean; error?: string }> {
    const requestId = `r${this.reqSeq++}`
    return new Promise((resolve) => {
      if (!this.open) return resolve({ ok: false, error: 'vision backend offline' } as T & { ok: boolean; error?: string })
      const timer = window.setTimeout(() => {
        this.pending.delete(requestId)
        resolve({ ok: false, error: 'timed out' } as T & { ok: boolean; error?: string })
      }, timeoutMs)
      this.pending.set(requestId, { resolve: resolve as (v: Record<string, unknown>) => void, timer })
      this.send({ ...msg, requestId })
    })
  }

  select(point: [number, number], opts: { label?: string; replaceId?: string; box?: number[]; negPoints?: number[][]; hands?: unknown } = {}) {
    return this.request<{ id: string; label: string; ms?: number }>({
      type: 'select', frameId: live.displayFrameId > 0 ? live.displayFrameId : null, point, ...opts,
    })
  }

  selectDetection(detId: string) {
    return this.request<{ id: string; label: string }>({ type: 'select_detection', detId })
  }

  find(query: string, all: boolean, exclude: string[] = []) {
    return this.request<{ ids: string[]; labels: string[] }>({ type: 'find', query, all, exclude }, 15000)
  }

  removeObject(id: string) {
    if (!isLocal(id)) this.send({ type: 'remove_object', id })
    this.dropObject(id)
  }

  rename(id: string, label: string) {
    if (!isLocal(id)) this.send({ type: 'rename', id, label })
  }

  reset() {
    this.send({ type: 'reset' })
    for (const id of [...live.objects.keys()]) this.dropObject(id)
  }

  /** Create (or fetch) a browser-side object that shares the tracker's mask layers. */
  upsertLocal(id: string, label: string, info: TrackInfo): ObjLive | null {
    let o = live.objects.get(id)
    if (o) return o
    const layer = this.allocLayer(id)
    if (layer < 0) return null
    o = { info, mask: new Uint8Array(live.maskW * live.maskH), box: [0, 0, 0, 0], anchor: [0, 0], lastSeen: performance.now(), layer }
    live.objects.set(id, o)
    this.onNewObject(id, label)
    return o
  }

  dropLocal(id: string) {
    if (live.objects.has(id)) this.dropObject(id)
  }

  private dropObject(id: string) {
    live.objects.delete(id)
    this.layers.delete(id)
    live.masksVersion++
    this.onObjectGone(id)
  }

  private onJson(m: Record<string, unknown>) {
    const type = m.type as string
    if (m.requestId && this.pending.has(m.requestId as string)) {
      const p = this.pending.get(m.requestId as string)!
      clearTimeout(p.timer)
      this.pending.delete(m.requestId as string)
      p.resolve(m)
      return
    }
    switch (type) {
      case 'hello':
        live.backendState = 'loading'
        break
      case 'ready':
        live.backendState = 'ready'
        live.trackingMode = String(m.mode ?? live.trackingMode)
        break
      case 'status':
        if (m.event === 'loading') live.backendState = 'loading'
        if (m.event === 'error') {
          live.backendState = 'error'
          live.backendError = String(m.error)
        }
        if (m.event === 'tracking_reset') for (const id of [...live.objects.keys()]) this.dropObject(id)
        this.onStatus(m)
        break
      case 'detections':
        live.detections = (m.items as Detection[]) ?? []
        live.detectionsAt = performance.now()
        break
      case 'settings_ack':
        live.trackingMode = String(m.mode)
        break
      case 'dropped':
        this.inFlight.delete(m.frameId as number)
        break
      case 'error':
        console.warn('[vision]', m.error)
        break
    }
    bump()
  }

  private onBinary(buf: ArrayBuffer) {
    const { header, payload } = unpack<Record<string, unknown>>(buf)
    if (header.type === 'tracks') this.onTracksMsg(header as unknown as TracksMessage, payload)
    else if (header.type === 'depth') {
      live.depth = { w: header.w as number, h: header.h as number, data: new Uint8Array(payload), frameId: header.frameId as number }
      live.depthVersion++
    } else if (header.type === 'debug') {
      const kind = header.kind as string
      const prev = live.debugImages[kind]
      if (prev) URL.revokeObjectURL(prev)
      live.debugImages[kind] = URL.createObjectURL(new Blob([payload.slice()], { type: 'image/jpeg' }))
    }
  }

  private onTracksMsg(h: TracksMessage, payload: Uint8Array) {
    const now = performance.now()
    const sent = this.inFlight.get(h.frameId)
    if (sent !== undefined) {
      live.rttMs = live.rttMs ? live.rttMs * 0.85 + (now - sent) * 0.15 : now - sent
      // anything older than this frame was dropped server-side
      for (const k of [...this.inFlight.keys()]) if (k <= h.frameId) this.inFlight.delete(k)
    }
    this.trackTimes.push(now)
    while (this.trackTimes.length && now - this.trackTimes[0] > 1000) this.trackTimes.shift()
    live.fps.tracks = this.trackTimes.length
    live.timings = h.timings ?? {}

    const W = h.maskW, H = h.maskH
    const sizeChanged = W !== live.maskW || H !== live.maskH
    live.maskW = W
    live.maskH = H
    const seen = new Set<string>()
    for (const [id, o] of live.objects) {
      if (!isLocal(id)) continue
      seen.add(id)
      if (sizeChanged) o.mask = new Uint8Array(W * H)
    }
    for (const info of h.objects) {
      seen.add(info.id)
      let o = live.objects.get(info.id)
      if (!o || sizeChanged) {
        const layer = this.allocLayer(info.id)
        if (layer < 0) continue
        o = { info, mask: new Uint8Array(W * H), box: [0, 0, 0, 0], anchor: [0, 0], lastSeen: now, layer }
        live.objects.set(info.id, o)
        if (!sizeChanged) this.onNewObject(info.id, info.label)
      }
      o.info = info
      o.mask.fill(0)
      if (info.crop && info.length) {
        const [cx, cy, cw, ch] = info.crop
        const src = payload.subarray(info.offset!, info.offset! + info.length)
        for (let y = 0; y < ch; y++) o.mask.set(src.subarray(y * cw, (y + 1) * cw), (cy + y) * W + cx)
      }
      if (info.bbox && info.state !== 'lost') {
        smoothGeometry(o, info)
        o.lastSeen = now
      }
    }
    for (const id of [...live.objects.keys()]) if (!seen.has(id)) this.dropObject(id)
    live.tracksFrameId = h.frameId
    live.masksVersion++
    this.onTracks(h.frameId)
  }

  private allocLayer(id: string): number {
    const have = this.layers.get(id)
    if (have !== undefined) return have
    const used = new Set(this.layers.values())
    for (let i = 0; i < MAX_OBJECTS; i++) {
      if (!used.has(i)) {
        this.layers.set(id, i)
        return i
      }
    }
    return -1
  }
}

export function smoothGeometry(o: ObjLive, info: TrackInfo) {
  const b = info.bbox!
  const first = o.box[2] === 0
  // fast objects follow quickly, still objects get stronger smoothing (kills anchor jitter on floating copies)
  const a = first ? 1 : Math.min(1, 0.35 + info.motion / 20)
  for (let i = 0; i < 4; i++) o.box[i] += (b[i] - o.box[i]) * a
  const ax = (o.box[0] + o.box[2]) / 2
  const ay = o.box[3]
  o.anchor = first ? [ax, ay] : [o.anchor[0] + (ax - o.anchor[0]) * a, o.anchor[1] + (ay - o.anchor[1]) * a]
}

export const vision = new VisionClient()
