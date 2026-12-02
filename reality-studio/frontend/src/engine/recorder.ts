/**
 * Recording + sharing. The WebGL canvas and transparent object overlay are copied into a 2D "broadcast" canvas each frame where optional command
 * subtitles and a small watermark are drawn; that canvas is captured with captureStream() and encoded by
 * MediaRecorder (MP4/H.264 where the browser supports it, otherwise WebM), with microphone audio when allowed.
 */
import { bump, live } from './live'
import { download } from './metrics'
import { useScene } from './scene'
import { useSettings } from './settings'
import { voice } from './voice'

export interface RecState { recording: boolean; startedAt: number; mime: string; error: string | null; lastFile: string | null }

const MIMES = [
  'video/mp4;codecs=avc1.640028,mp4a.40.2',
  'video/mp4;codecs=avc1,mp4a',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
]

function pickMime(): string {
  if (typeof MediaRecorder === 'undefined') return ''
  return MIMES.find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
}

function stamp() {
  return new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
}

/** Text to burn into the video: the command being spoken / just issued. */
export function currentCaption(): { text: string; reply: string; live: boolean } | null {
  if (live.mic.interim) return { text: live.mic.interim, reply: '', live: true }
  const log = useScene.getState().log
  const last = log[log.length - 1]
  if (!last || Date.now() - last.t > 4200 || last.source === 'ui') return null
  return { text: last.text, reply: last.status === 'thinking' ? '' : last.reply.split(' · ')[0], live: false }
}

function drawWatermark(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const s = h / 720
  ctx.save()
  ctx.globalAlpha = 0.85
  ctx.font = `600 ${Math.round(15 * s)}px "Inter Variable", system-ui, sans-serif`
  ctx.textBaseline = 'middle'
  const x = w - 22 * s, y = h - 24 * s
  const label = 'REALITY STUDIO'
  ctx.letterSpacing = `${(3 * s).toFixed(1)}px`
  const tw = ctx.measureText(label).width
  ctx.fillStyle = 'rgba(0,0,0,0.35)'
  ctx.fillText(label, x - tw + 1, y + 1)
  ctx.fillStyle = 'rgba(255,255,255,0.88)'
  ctx.fillText(label, x - tw, y)
  // small gold mark
  const g = ctx.createLinearGradient(0, y - 6 * s, 0, y + 6 * s)
  g.addColorStop(0, '#ffe6a8'); g.addColorStop(1, '#c8913f')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(x - tw - 14 * s, y, 5 * s, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function drawCaption(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const c = currentCaption()
  if (!c) return
  const s = h / 720
  ctx.save()
  ctx.font = `500 ${Math.round(26 * s)}px "Inter Variable", system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const text = `“${c.text}”`
  const tw = Math.min(w * 0.86, ctx.measureText(text).width)
  const y = h - 70 * s
  ctx.fillStyle = 'rgba(8,9,11,0.55)'
  const pw = tw + 40 * s, ph = 48 * s
  ctx.beginPath()
  ctx.roundRect(w / 2 - pw / 2, y - ph / 2, pw, ph, ph / 2)
  ctx.fill()
  ctx.fillStyle = c.live ? 'rgba(255,255,255,0.75)' : '#ffffff'
  ctx.fillText(text, w / 2, y, w * 0.86)
  if (c.reply) {
    ctx.font = `500 ${Math.round(15 * s)}px "Inter Variable", system-ui, sans-serif`
    ctx.fillStyle = 'rgba(242,200,121,0.95)'
    ctx.fillText(c.reply, w / 2, y - 44 * s, w * 0.8)
  }
  ctx.restore()
}

class Recorder {
  state: RecState = { recording: false, startedAt: 0, mime: pickMime(), error: null, lastFile: null }
  private gl: HTMLCanvasElement | null = null
  private overlay: HTMLCanvasElement | null = null
  private out: HTMLCanvasElement | null = null
  private ctx: CanvasRenderingContext2D | null = null
  private rec: MediaRecorder | null = null
  private chunks: Blob[] = []
  private audio: MediaStream | null = null

  attach(glCanvas: HTMLCanvasElement) {
    this.gl = glCanvas
  }

  attachOverlay(canvas: HTMLCanvasElement) {
    this.overlay = canvas
  }

  get supported() {
    return !!this.state.mime && typeof HTMLCanvasElement.prototype.captureStream === 'function'
  }

  /** called by the render loop right after the GL frame is drawn */
  tick() {
    if (!this.rec || !this.gl || !this.out || !this.ctx) return
    const { width: w, height: h } = this.gl
    if (this.out.width !== w || this.out.height !== h) {
      this.out.width = w
      this.out.height = h
    }
    const s = useSettings.getState()
    this.ctx.drawImage(this.gl, 0, 0)
    if (this.overlay) this.ctx.drawImage(this.overlay, 0, 0, w, h)
    if (s.subtitles) drawCaption(this.ctx, w, h)
    if (s.watermark) drawWatermark(this.ctx, w, h)
  }

  async start(withAudio = true) {
    if (this.rec || !this.gl) return
    if (!this.supported) {
      this.state = { ...this.state, error: 'MediaRecorder/captureStream not supported in this browser' }
      bump()
      return
    }
    this.out = document.createElement('canvas')
    this.out.width = this.gl.width
    this.out.height = this.gl.height
    this.ctx = this.out.getContext('2d', { alpha: false })!
    this.tick()
    const stream = this.out.captureStream(30)
    if (withAudio) {
      this.audio = await voice.micStream()
      this.audio?.getAudioTracks().forEach((t) => stream.addTrack(t.clone()))
    }
    const mime = this.state.mime
    const bps = this.out.height >= 1000 ? 16_000_000 : 9_000_000
    this.chunks = []
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bps, audioBitsPerSecond: 160_000 })
    rec.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data) }
    rec.onstop = () => {
      const type = mime.split(';')[0]
      const ext = type.includes('mp4') ? 'mp4' : 'webm'
      const name = `reality-studio-${stamp()}.${ext}`
      download(name, new Blob(this.chunks, { type }), type)
      stream.getTracks().forEach((t) => t.stop())
      this.chunks = []
      this.rec = null
      this.out = null
      this.ctx = null
      this.state = { ...this.state, recording: false, lastFile: name }
      bump()
    }
    rec.start(1000)
    this.rec = rec
    this.state = { ...this.state, recording: true, startedAt: Date.now(), error: null }
    bump()
  }

  stop() {
    if (this.rec && this.rec.state !== 'inactive') this.rec.stop()
  }

  toggle(withAudio = true) {
    if (this.rec) this.stop()
    else void this.start(withAudio)
  }

  private composeStill(): HTMLCanvasElement | null {
    if (!this.gl || !this.gl.width) return null
    const c = document.createElement('canvas')
    c.width = this.gl.width
    c.height = this.gl.height
    const ctx = c.getContext('2d')!
    ctx.drawImage(this.gl, 0, 0)
    if (this.overlay) ctx.drawImage(this.overlay, 0, 0, c.width, c.height)
    if (useSettings.getState().watermark) drawWatermark(ctx, c.width, c.height)
    return c
  }

  screenshot() {
    const c = this.composeStill()
    c?.toBlob((b) => b && download(`reality-studio-${stamp()}.png`, b, 'image/png'), 'image/png')
  }

  /** Side-by-side: raw camera image | edited reality. */
  beforeAfter(source: HTMLVideoElement | ImageBitmap | null) {
    const after = this.composeStill()
    if (!after || !source) return
    const w = after.width, h = after.height
    const gap = Math.round(w * 0.012)
    const c = document.createElement('canvas')
    c.width = w * 2 + gap
    c.height = h
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#08090b'
    ctx.fillRect(0, 0, c.width, c.height)
    ctx.save()
    if (useSettings.getState().mirror) {
      ctx.translate(w, 0)
      ctx.scale(-1, 1)
    }
    ctx.drawImage(source, 0, 0, w, h)
    ctx.restore()
    ctx.drawImage(after, w + gap, 0)
    const s = h / 720
    ctx.font = `600 ${Math.round(14 * s)}px "Inter Variable", system-ui, sans-serif`
    ctx.letterSpacing = `${(2.5 * s).toFixed(1)}px`
    for (const [x, t] of [[24 * s, 'BEFORE'], [w + gap + 24 * s, 'AFTER']] as const) {
      ctx.fillStyle = 'rgba(0,0,0,0.45)'
      ctx.beginPath()
      ctx.roundRect(x - 10 * s, 18 * s, ctx.measureText(t).width + 20 * s, 30 * s, 15 * s)
      ctx.fill()
      ctx.fillStyle = '#fff'
      ctx.textBaseline = 'middle'
      ctx.fillText(t, x, 33 * s)
    }
    c.toBlob((b) => b && download(`reality-studio-before-after-${stamp()}.png`, b, 'image/png'), 'image/png')
  }
}

export const recorder = new Recorder()
