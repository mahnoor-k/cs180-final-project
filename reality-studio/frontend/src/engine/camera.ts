/** Webcam / video-file source with device selection, resolution presets and disconnect handling. */
import { bump, live } from './live'

const RES = { '480p': [854, 480], '720p': [1280, 720], '1080p': [1920, 1080] } as const
export type Resolution = keyof typeof RES

export class Camera {
  readonly video: HTMLVideoElement
  private stream: MediaStream | null = null
  private fileUrl: string | null = null
  private frameTimes: number[] = []
  private want: { deviceId: string | null; res: Resolution } | null = null
  private retryTimer = 0
  onChange: () => void = () => {}

  constructor() {
    this.video = document.createElement('video')
    this.video.muted = true
    this.video.playsInline = true
    this.video.autoplay = true
    navigator.mediaDevices?.addEventListener?.('devicechange', () => {
      // a camera was plugged back in: resume automatically
      if (this.want && !live.camera.active && live.camera.source !== 'video') void this.start(this.want.deviceId, this.want.res)
      this.onChange()
    })
    const tick = (now: number) => {
      this.frameTimes.push(now)
      while (this.frameTimes.length && now - this.frameTimes[0] > 1000) this.frameTimes.shift()
      live.fps.camera = this.frameTimes.length
      this.video.requestVideoFrameCallback(tick)
    }
    if ('requestVideoFrameCallback' in HTMLVideoElement.prototype) this.video.requestVideoFrameCallback(tick)
  }

  static async devices(): Promise<MediaDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return []
    return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput')
  }

  get ready() {
    return this.video.readyState >= 2 && this.video.videoWidth > 0
  }

  async start(deviceId: string | null, res: Resolution): Promise<void> {
    this.stop(false)
    this.want = { deviceId, res }
    if (!navigator.mediaDevices?.getUserMedia) {
      live.camera.error = 'Camera API unavailable (needs https or localhost)'
      bump()
      return
    }
    const [w, h] = RES[res]
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          deviceId: deviceId ? { exact: deviceId } : undefined,
          width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 },
        },
      })
    } catch (e) {
      // device may have been unplugged; fall back to any camera
      if (deviceId) return this.start(null, res)
      live.camera = { ...live.camera, active: false, error: friendly(e), source: 'none' }
      bump()
      return
    }
    const track = this.stream.getVideoTracks()[0]
    track.addEventListener('ended', () => {
      live.camera = { ...live.camera, active: false, error: 'Camera disconnected — waiting for it to come back…' }
      bump()
      this.scheduleRetry()
    })
    this.video.srcObject = this.stream
    this.video.loop = false
    await this.video.play().catch(() => {})
    await this.waitReady()
    const s = track.getSettings()
    live.camera = {
      active: true, label: track.label, width: this.video.videoWidth || (s.width ?? w),
      height: this.video.videoHeight || (s.height ?? h), error: null, source: 'webcam',
    }
    bump()
    this.onChange()
  }

  async startFile(file: File | string): Promise<void> {
    this.stop(false)
    this.want = null
    this.fileUrl = typeof file === 'string' ? file : URL.createObjectURL(file)
    this.video.srcObject = null
    this.video.src = this.fileUrl
    this.video.loop = true
    await this.video.play().catch(() => {})
    await this.waitReady()
    live.camera = {
      active: true, label: typeof file === 'string' ? file.split('/').pop() ?? 'video' : file.name,
      width: this.video.videoWidth, height: this.video.videoHeight, error: null, source: 'video',
    }
    bump()
    this.onChange()
  }

  stop(user = true) {
    clearTimeout(this.retryTimer)
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    if (this.fileUrl?.startsWith('blob:')) URL.revokeObjectURL(this.fileUrl)
    this.fileUrl = null
    this.video.pause()
    this.video.removeAttribute('src')
    this.video.srcObject = null
    if (user) this.want = null
    live.camera = { ...live.camera, active: false, source: 'none' }
    bump()
    this.onChange()
  }

  private scheduleRetry() {
    clearTimeout(this.retryTimer)
    this.retryTimer = window.setTimeout(async () => {
      if (!this.want || live.camera.active) return
      const devs = await Camera.devices()
      if (devs.length) await this.start(this.want.deviceId, this.want.res)
      else this.scheduleRetry()
    }, 1500)
  }

  private waitReady(): Promise<void> {
    return new Promise((res) => {
      if (this.ready) return res()
      const t = setTimeout(res, 4000)
      this.video.addEventListener('loadeddata', () => { clearTimeout(t); res() }, { once: true })
    })
  }
}

function friendly(e: unknown): string {
  const n = (e as DOMException)?.name
  if (n === 'NotAllowedError') return 'Camera permission denied'
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No camera found'
  if (n === 'NotReadableError') return 'Camera is in use by another app'
  return String((e as Error)?.message ?? e)
}
