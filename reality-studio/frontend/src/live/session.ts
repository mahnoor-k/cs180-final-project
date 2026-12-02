/**
 * Live mode: the webcam goes to Reactor's SANA-Streaming video-editing model over WebRTC and comes back edited.
 * Speech (Web Speech API) -> /api/live/command (Claude keeps a list of edits and composes one edit instruction) ->
 * setPrompt on the running session. Nothing is segmented or tracked here: the model edits every chunk of frames
 * from the live input, so edits stay attached as you move.
 *
 * Reactor bills while a session is open (~$0.10/min), so a session is opened as soon as you start speaking (hiding
 * the few seconds of GPU assignment behind Claude's latency), and closed after a minute with no active edits or as
 * soon as the tab is hidden.
 */
import { SanaStreamingModel } from '@reactor-models/sana-streaming/core'
import { XmaxX21Model } from '@reactor-models/xmax-x2-1/core'
import { create } from 'zustand'
import { airdraw, boundsOf, drawCommand, isDrawCommand, paintSketch, useDraw, type Box, type Pose, type Pt } from './airdraw'

export type Phase = 'starting' | 'camera' | 'connecting' | 'live' | 'error'
export interface Turn { id: number; said: string; reply: string; source?: string; ignored?: boolean; sketch?: boolean }
export interface Edit {
  label: string
  text: string
  /** drawn objects: what it is (no position), its id, where it is (percent of the raw frame) and how it is attached */
  what?: string
  id?: string
  box?: Box
  pose?: Pose
  hand?: 'left' | 'right'
  /** being carried in a pinch: left out of the prompt */
  hidden?: boolean
}
interface CommandResult { ignore: boolean; edits: Edit[]; prompt: string; reply: string; source?: string; use_drawing?: boolean }

interface LiveState {
  phase: Phase
  edits: Edit[]
  prompt: string
  interim: string
  listening: boolean
  micError: string | null
  error: string | null
  turns: Turn[]
  busy: boolean
  /** seconds a session has been open (what Reactor bills) */
  seconds: number
  usdPerSec: number
  /** session open, regardless of whether an edit is showing */
  connected: boolean
  /** queued behind Reactor's GPU pool (HTTP 429), retrying */
  waiting: boolean
  remote: MediaStream | null
  local: MediaStream | null
  available: boolean | null
  modelName: string
}

export const useLive = create<LiveState>(() => ({
  phase: 'starting', edits: [], prompt: '', interim: '', listening: false, micError: null, error: null, turns: [],
  busy: false, seconds: 0, usdPerSec: 0.0017, connected: false, waiting: false, remote: null, local: null, available: null,
  modelName: localStorage.getItem('rsModel') || 'reactor/xmax-x2-1',
}))

const set = useLive.setState
const get = useLive.getState
const IDLE_CLOSE_MS = 60_000
const GPU_WAIT_MS = 90_000
/** Chunks between re-grounds on the camera (~1 s each). Override in dev with localStorage.rsAnchor. */
const anchorChunks = () => Math.max(0, Number(localStorage.getItem('rsAnchor') ?? 3) || 0)

type Recognition = {
  continuous: boolean; interimResults: boolean; lang: string
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void; stop(): void
}

type LiveModel = SanaStreamingModel | XmaxX21Model
/** The backend's configured model, or a dev override (localStorage.rsModel = 'reactor/sana-streaming'). */
const engineName = () => localStorage.getItem('rsModel') || get().modelName

async function fetchJwt(model: string): Promise<string> {
  const r = await fetch('/api/live/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model }) })
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.detail ?? `token ${r.status}`)
  return (await r.json()).jwt as string
}

class LiveSession {
  private model: LiveModel | null = null
  private opening: Promise<LiveModel | null> | null = null
  private generating = false
  private queue: Promise<void> = Promise.resolve()
  private rec: Recognition | null = null
  private wantMic = true
  private turnId = 0
  private started = false
  private openedAt = 0
  private billed = 0
  private idleTimer: ReturnType<typeof setTimeout> | null = null

  async start() {
    if (this.started) return
    this.started = true
    fetch('/api/health').then((r) => r.json()).then((h) => {
      const live = h?.live
      if (live?.model) set({ modelName: localStorage.getItem('rsModel') || live.model })
      if (live?.usd_per_sec) set({ usdPerSec: live.usd_per_sec })
      set({ available: !!live?.available })
      if (live && !live.available) set({ error: 'Add REACTOR_API_KEY to reality-studio/.env (no restart needed), then speak.' })
    }).catch(() => set({ available: false, error: 'Backend offline — run ./start.sh' }))
    void fetch('/api/live/warm', { method: 'POST' }).catch(() => {})
    // never bill for a stream nobody is watching
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void this.close()
      else if (get().edits.length) void this.apply()
    })
    window.addEventListener('pagehide', () => void this.close())
    setInterval(() => { if (this.openedAt) set({ seconds: this.billed + (performance.now() - this.openedAt) / 1000 }) }, 500)
    try {
      const camera = await navigator.mediaDevices.getUserMedia({
        audio: false, video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 } },
      })
      // SANA crashes on a mid-chunk resolution change; "detail" makes the browser drop frame rate instead
      camera.getVideoTracks()[0].contentHint = 'detail'
      const local = camera
      // air-drawn ink lives on an overlay; pausing after a sketch turns it into a real object
      airdraw.start(camera)
      airdraw.onSketch = () => this.materialize()
      airdraw.onStrokeStart = () => this.warm()
      airdraw.objects = () => get().edits.flatMap((e) =>
        e.id && e.box && !e.hidden ? [{ id: e.id, box: e.box, pose: e.pose ?? 'placed', label: e.label }] : [])
      airdraw.onGrab = (id) => this.place({ id, hidden: true })
      airdraw.onHold = (id, hand) => this.place({ id, pose: 'held', hand })
      airdraw.onLand = (id, box) => this.place({ id, box })
      airdraw.onAway = (id) => this.place({ id, remove: true })
      airdraw.onPlace = (id, box, strokes) => {
        this.place({ id, box })
        // not queued: a slow answer must not delay the next grab
        this.queue = this.queue.then(() => { void this.attach(id, strokes).catch(() => {}) })
      }
      set({ local, phase: 'camera' })
      this.snapshot()
    } catch (e) {
      set({ phase: 'error', error: `Camera unavailable: ${(e as Error).message}` })
      return
    }
    this.startMic()
  }

  // ------------------------------------------------------------------ voice

  startMic() {
    const W = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }
    const Ctor = W.SpeechRecognition ?? W.webkitSpeechRecognition
    if (!Ctor) { set({ micError: 'Speech recognition needs Chrome — type below instead.' }); return }
    this.wantMic = true
    if (this.rec) { try { this.rec.start(); set({ listening: true }) } catch { /* already running */ } return }
    const rec = new Ctor()
    rec.continuous = true
    rec.interimResults = true
    rec.lang = 'en-US'
    rec.onresult = (e) => {
      let interim = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]
        const text = r[0].transcript.trim()
        if (r.isFinal) { if (text) this.say(text) } else interim += text + ' '
      }
      if (interim) airdraw.hold()
      if (interim && !isDrawCommand(interim)) this.warm()
      set({ interim: interim.trim() })
    }
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        this.wantMic = false
        set({ micError: 'Microphone blocked — allow it in the address bar, or type below.', listening: false })
      } else if (e.error !== 'no-speech' && e.error !== 'aborted') set({ micError: `Mic: ${e.error}` })
    }
    rec.onend = () => {
      set({ listening: false, interim: '' })
      if (this.wantMic) setTimeout(() => { try { rec.start(); set({ listening: true }) } catch { /* retry on next end */ } }, 250)
    }
    this.rec = rec
    try { rec.start(); set({ listening: true, micError: null }) } catch (e) { set({ micError: (e as Error).message }) }
  }

  toggleMic() {
    if (get().listening) { this.wantMic = false; this.rec?.stop(); set({ listening: false }) } else this.startMic()
  }

  // ------------------------------------------------------------------ commands

  say(text: string) {
    const said = text.trim()
    if (!said) return
    if (!isDrawCommand(said)) this.warm()
    this.queue = this.queue.then(() => this.handle(said)).catch((e) => set({ error: String(e) }))
  }

  private snapVideo: HTMLVideoElement | null = null

  /** A small JPEG of the raw camera so Claude can name the target the way the video model needs ("the man's short
   *  dark-brown hair", not "my hair"). */
  private snapshot(sketch?: Pt[][]): string | null {
    const local = get().local
    if (!local) return null
    if (!this.snapVideo || this.snapVideo.srcObject !== local) {
      this.snapVideo = Object.assign(document.createElement('video'), { muted: true, playsInline: true, srcObject: local })
      void this.snapVideo.play().catch(() => {})
    }
    const v = this.snapVideo
    if (!v.videoWidth) return null
    const c = document.createElement('canvas')
    c.width = 512
    c.height = Math.round((512 * v.videoHeight) / v.videoWidth)
    const ctx = c.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(v, 0, 0, c.width, c.height)
    if (sketch?.length) paintSketch(ctx, sketch, c.width, c.height)
    return c.toDataURL('image/jpeg', 0.7)
  }

  /** The user paused after drawing: turn the sketch into whatever it depicts, no words needed. */
  private materialize() {
    const sketch = airdraw.take()
    if (!sketch) return
    this.warm()
    this.queue = this.queue.then(() => this.handle('', sketch)).catch((e) => set({ error: String(e) }))
  }

  private async handle(said: string, sketch?: { id: number; strokes: Pt[][] } | null) {
    const id = ++this.turnId
    const local = said ? drawCommand(said, get().edits.length > 0) : null
    if (local) {
      set((s) => ({ turns: [...s.turns, { id, said, reply: local, source: 'local' }].slice(-6) }))
      return
    }
    // speaking right after drawing ("a dragon") names the sketch
    if (!sketch && airdraw.hasDrawing) sketch = airdraw.take()
    set((s) => ({ busy: true, turns: [...s.turns, { id, said, reply: '…', sketch: !said }].slice(-6) }))
    let res: CommandResult
    try {
      const r = await fetch('/api/live/command', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          edits: get().edits, said, image: this.snapshot(sketch?.strokes),
          drawing: sketch ? boundsOf(sketch.strokes) : null, auto: !said, sketch_id: sketch ? `d${sketch.id}` : null,
        }),
      })
      res = await r.json()
    } catch {
      res = { ignore: true, edits: get().edits, prompt: get().prompt, reply: 'Backend offline' }
    }
    set((s) => ({
      busy: false,
      turns: s.turns.map((t) => (t.id === id ? { ...t, reply: res.ignore ? '' : res.reply, source: res.source, ignored: res.ignore } : t)),
    }))
    const obj = sketch && !res.ignore ? res.edits.find((e) => e.id === `d${sketch.id}`) : undefined
    const used = !res.ignore && !!res.use_drawing
    if (!res.ignore) await this.setEdits(res.edits, res.prompt)
    // the ink dissolves once Reactor has the prompt for the real object; otherwise it is handed back
    if (sketch) airdraw.release(sketch.id, used, obj?.id ? { id: obj.id, label: obj.label } : undefined)
  }

  // ------------------------------------------------------------------ moving drawn objects

  /** Grab / put down / hold / throw away a drawn object. The edit text comes from a template, so no LLM wait. */
  private place(req: { id: string; box?: Box; pose?: Pose; hand?: 'left' | 'right'; hidden?: boolean; remove?: boolean }) {
    this.warm()
    this.queue = this.queue.then(async () => {
      const r = await fetch('/api/live/place', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ edits: get().edits, ...req }),
      }).then((x) => x.json()).catch(() => null)
      if (r?.changed) await this.setEdits(r.edits, r.prompt)
    }).catch((e) => set({ error: String(e) }))
  }

  /** After a drop, ask Claude whether it landed on the person (a crown dropped on your head is now worn). */
  private async attach(id: string, strokes: Pt[][]) {
    const before = get().edits
    const e = before.find((x) => x.id === id)
    if (!e || e.pose !== 'placed') return
    const r = await fetch('/api/live/place', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ edits: before, id, ask: true, image: this.snapshot(strokes) }),
    }).then((x) => x.json()).catch(() => null)
    // only if nothing else changed in the meantime
    if (!r?.changed || get().edits !== before) return
    await this.setEdits(r.edits, r.prompt)
    const b = e.box!
    if (r.reply) airdraw.label(r.reply, [(b.left + b.right) / 200, b.top / 100])
  }

  removeEdit(i: number) {
    this.queue = this.queue.then(async () => {
      const edits = get().edits.filter((_, j) => j !== i)
      const r = await fetch('/api/live/compose', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ edits }),
      }).then((x) => x.json()).catch(() => ({ prompt: edits.map((e) => e.text).join(' ') }))
      await this.setEdits(edits, r.prompt)
    })
  }

  async setEdits(edits: Edit[], prompt: string) {
    set({ edits, prompt })
    await this.apply()
  }

  // ------------------------------------------------------------------ Reactor session

  /** Open a session early (on the first sound of speech) so GPU assignment overlaps with Claude. */
  warm() {
    if (get().available && !document.hidden && get().local) void this.open()
    this.scheduleIdleClose()
  }

  private open(): Promise<LiveModel | null> {
    if (this.model) return Promise.resolve(this.model)
    if (this.opening) return this.opening
    this.opening = (async () => {
      set({ phase: 'connecting', error: null, waiting: false })
      const t0 = performance.now()
      for (let attempt = 0; ; attempt++) {
        const local = get().local
        if (!local || document.hidden) break
        if (attempt > 0 && !get().edits.length) break // nothing left to render: stop queueing for a GPU
        const m = await this.connectOnce(local).catch((e: Error) => e)
        if (!(m instanceof Error)) {
          this.model = m
          set({ phase: get().remote ? 'live' : 'camera', waiting: false })
          return m
        }
        const busy = /429|capacity|rate.?limit/i.test(m.message)
        if (!busy || performance.now() - t0 > GPU_WAIT_MS) {
          set({ phase: 'camera', connected: false, waiting: false,
            error: busy ? 'Reactor has no free GPUs right now. Try again in a minute.' : `Couldn't start Reactor: ${m.message}` })
          return null
        }
        set({ waiting: true })
        await new Promise((r) => setTimeout(r, Math.min(2000 * (attempt + 1), 8000)))
      }
      set({ phase: get().local ? 'camera' : get().phase, waiting: false })
      return null
    })().finally(() => { this.opening = null })
    return this.opening
  }

  private async connectOnce(local: MediaStream): Promise<LiveModel> {
    // a token may create one session and then acts only on it, so every attempt mints its own
    const name = engineName()
    const jwt = await fetchJwt(name)
    const m: LiveModel = name.includes('xmax') ? new XmaxX21Model({ jwt }) : new SanaStreamingModel({ jwt })
    let failed: string | null = null
    m.on('statusChanged', (st) => {
      if (st === 'ready') {
        if (!this.openedAt) this.openedAt = performance.now()
        set({ connected: true })
      } else if (st === 'disconnected') this.dropped(m)
    })
    m.on('error', (e) => {
      if (this.model === m) set({ error: `Reactor: ${e.message}` })
      else failed = e.message
    })
    if (m instanceof SanaStreamingModel) m.onCommandError((e) => set({ error: `Reactor rejected ${e.command}: ${e.reason}` }))
    m.onMainVideo((_track, stream) => { if (this.model === m && this.generating) set({ remote: stream, phase: 'live' }) })
    try {
      await m.connect()
      const track = local.getVideoTracks()[0]
      await (m instanceof XmaxX21Model ? m.publishSource(track) : m.publishCamera(track))
      return m
    } catch (e) {
      void m.disconnect().catch(() => {})
      throw new Error((e as Error).message || failed || 'connection failed')
    }
  }

  /** Make the running session match the current edits. */
  private async apply() {
    this.scheduleIdleClose()
    const { prompt, edits } = get()
    if (!edits.some((e) => !e.hidden)) {
      if (this.model && this.generating) { this.generating = false; set({ remote: null, phase: 'camera' }); await this.model.reset() }
      return
    }
    if (document.hidden || !get().available) return
    const m = await this.open()
    if (!m || m !== this.model) return
    if (get().prompt !== prompt) return // a newer command already superseded this one
    await m.setPrompt({ prompt })
    if (!this.generating) {
      this.generating = true
      if (m instanceof SanaStreamingModel) {
        // Without re-grounding, SANA's output drifts into a smeared blur on a moving webcam within seconds.
        await m.setAnchorInterval({ chunks: anchorChunks() })
        await m.start()
      } // X2.1 starts generating as soon as it has a prompt
      const stream = m.getStreamByName('main_video')
      if (stream) set({ remote: stream, phase: 'live' })
    }
    set({ error: null })
  }

  private scheduleIdleClose() {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => { if (!get().edits.length) void this.close() }, IDLE_CLOSE_MS)
  }

  private dropped(m: LiveModel) {
    if (this.model !== m) return
    this.model = null
    this.generating = false
    this.stopMeter()
    set({ connected: false, remote: null, phase: get().local ? 'camera' : get().phase })
  }

  private stopMeter() {
    if (this.openedAt) this.billed += (performance.now() - this.openedAt) / 1000
    this.openedAt = 0
  }

  async close() {
    const m = this.model ?? (this.opening ? await this.opening : null)
    if (!m) return
    this.dropped(m)
    await m.disconnect().catch(() => {})
  }
}

export const session = new LiveSession()
if (import.meta.env.DEV) Object.assign(window, { __live: { session, useLive, airdraw, useDraw } })
