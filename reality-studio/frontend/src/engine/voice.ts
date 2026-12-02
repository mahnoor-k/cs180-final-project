/**
 * Voice input.
 *  - Web Speech API (Chrome/Edge/Safari) with interim results for live captions.
 *  - Whisper on the backend as a push-to-talk fallback (works offline when RS_WHISPER_MODEL is installed).
 * Modes: push-to-talk, continuous (gated by a command heuristic), wake phrase ("hey reality ...").
 * While the app is speaking a reply, recognition results are discarded (echo suppression).
 */
import { isSpeaking, runCommand } from './agent'
import { looksLikeCommand } from './commands/parser'
import { bump, live } from './live'
import { useSettings } from './settings'
import { handleInteractiveVoice } from './interactiveObjects'

/* minimal Web Speech typings (not in every TS DOM lib) */
interface SRAlt { transcript: string; confidence: number }
interface SRResult { isFinal: boolean; length: number; [i: number]: SRAlt }
interface SREvent { resultIndex: number; results: { length: number; [i: number]: SRResult } }
interface SR {
  continuous: boolean; interimResults: boolean; lang: string; maxAlternatives: number
  start(): void; stop(): void; abort(): void
  onresult: ((e: SREvent) => void) | null; onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null; onstart: (() => void) | null
}

const SRCtor: (new () => SR) | undefined =
  (window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR }).SpeechRecognition ??
  (window as unknown as { webkitSpeechRecognition?: new () => SR }).webkitSpeechRecognition

const SILENCE_MS = 1100

class Voice {
  private rec: SR | null = null
  private want = false // user wants the mic on
  private pushHeld = false
  private buffer = ''
  private interimAt = 0
  private silenceTimer = 0
  private lastFinal = ''
  private lastFinalAt = 0
  private wakeArmedUntil = 0
  private speechStart = 0
  private mediaRec: MediaRecorder | null = null
  private chunks: Blob[] = []
  private analyser: { ctx: AudioContext; an: AnalyserNode; stream: MediaStream; raf: number } | null = null
  onFinal: (text: string, ms: number) => void = (text, ms) => {
    if (!handleInteractiveVoice(text)) void runCommand(text, { source: 'voice', transcribeMs: ms })
  }

  get supported() {
    return !!SRCtor
  }

  engine(): 'webspeech' | 'whisper' | 'none' {
    if (SRCtor && navigator.onLine) return 'webspeech'
    if (live.health?.whisper.available) return 'whisper'
    return SRCtor ? 'webspeech' : 'none'
  }

  /** Continuous / wake modes: start listening and keep listening. */
  start() {
    this.want = true
    live.mic.error = null
    this.ensureLevel()
    if (this.engine() === 'webspeech') this.startSR()
    else live.mic.error = this.engine() === 'none' ? 'No speech engine — type commands instead' : 'Hold the mic button to talk (Whisper)'
    this.sync()
  }

  stop() {
    this.want = false
    this.pushHeld = false
    this.rec?.abort()
    this.rec = null
    this.stopLevel()
    this.flush(true)
    this.sync()
  }

  toggle() {
    if (this.want) this.stop()
    else this.start()
  }

  /** Push-to-talk press/release. */
  pushDown() {
    if (this.pushHeld) return
    this.pushHeld = true
    live.mic.error = null
    this.buffer = ''
    this.speechStart = performance.now()
    this.ensureLevel()
    if (this.engine() === 'whisper') this.startWhisper()
    else this.startSR()
    this.sync()
  }

  pushUp() {
    if (!this.pushHeld) return
    this.pushHeld = false
    if (this.mediaRec) {
      this.mediaRec.stop()
    } else {
      // let the recognizer deliver its last final result, then finalize
      setTimeout(() => {
        if (!this.want) {
          this.rec?.stop()
          this.stopLevel()
        }
        this.flush(true)
      }, 450)
    }
    this.sync()
  }

  private sync() {
    live.mic.listening = this.want || this.pushHeld
    live.mic.supported = this.engine() !== 'none'
    live.mic.engine = this.engine()
    bump()
  }

  private startSR() {
    if (!SRCtor) return
    if (this.rec) return
    const rec = new SRCtor()
    rec.continuous = true
    rec.interimResults = true
    rec.lang = 'en-US'
    rec.maxAlternatives = 1
    rec.onresult = (e) => this.onResult(e)
    rec.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return
      live.mic.error =
        e.error === 'not-allowed' ? 'Microphone permission denied'
          : e.error === 'network' ? 'Speech service unreachable (offline?) — use Whisper or type'
            : `Speech error: ${e.error}`
      bump()
    }
    rec.onend = () => {
      this.rec = null
      // Chrome ends sessions after ~60 s of audio or silence; restart transparently
      if (this.want || this.pushHeld) setTimeout(() => (this.want || this.pushHeld) && this.startSR(), 150)
      else this.sync()
    }
    try {
      rec.start()
      this.rec = rec
    } catch (e) {
      live.mic.error = String(e)
    }
  }

  private onResult(e: SREvent) {
    if (isSpeaking()) {
      // our own TTS reply; drop it
      this.buffer = ''
      live.mic.interim = ''
      return
    }
    let finalText = ''
    let interim = ''
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i]
      if (r.isFinal) finalText += r[0].transcript
      else interim += r[0].transcript
    }
    if (!this.buffer && (finalText || interim)) this.speechStart = performance.now()
    if (finalText) this.buffer = `${this.buffer} ${finalText}`.trim()
    live.mic.interim = `${this.buffer} ${interim}`.trim()
    this.interimAt = performance.now()
    clearTimeout(this.silenceTimer)
    if (!this.pushHeld) this.silenceTimer = window.setTimeout(() => this.flush(false), finalText && !interim ? 500 : SILENCE_MS)
    bump()
  }

  /** Finalize whatever has been heard. */
  private flush(force: boolean) {
    clearTimeout(this.silenceTimer)
    const text = (this.buffer || (force || performance.now() - this.interimAt >= SILENCE_MS - 50 ? live.mic.interim : '')).trim()
    this.buffer = ''
    live.mic.interim = ''
    bump()
    if (!text) return
    const ms = Math.max(0, performance.now() - this.speechStart - SILENCE_MS * (force ? 0 : 1))
    this.dispatch(text, ms, force && !this.want)
  }

  private dispatch(raw: string, ms: number, explicit: boolean) {
    const s = useSettings.getState()
    let text = raw.replace(/\s+/g, ' ').trim()
    const now = performance.now()
    if (text.toLowerCase() === this.lastFinal && now - this.lastFinalAt < 2500) return
    this.lastFinal = text.toLowerCase()
    this.lastFinalAt = now
    if (!explicit) {
      if (s.voiceMode === 'wake') {
        const w = String(s.wakeWord || 'hey reality').toLowerCase().replace(/[^a-z ]/g, '')
        const low = text.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ')
        // tolerate common mis-hearings of "hey reality"
        const variants = [w, w.replace('hey', 'hi'), w.replace('hey', 'a'), w.replace('reality', 'realty')]
        const hit = variants.map((v) => low.indexOf(v)).find((i) => i >= 0)
        if (hit === undefined) {
          if (now < this.wakeArmedUntil) this.wakeArmedUntil = 0
          else return
        } else {
          const words = w.split(' ').length
          text = text.split(/\s+/).slice(low.slice(0, hit).split(' ').filter(Boolean).length + words).join(' ')
          if (!text) {
            this.wakeArmedUntil = now + 6000 // "hey reality" ... pause ... "make this gold"
            live.mic.interim = '…listening'
            bump()
            return
          }
        }
      } else if (!looksLikeCommand(text)) {
        return // unrelated conversation in continuous mode
      }
    }
    this.onFinal(text, ms)
  }

  /* ---------- Whisper fallback ---------- */
  private async startWhisper() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t))
      const mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined)
      this.chunks = []
      mr.ondataavailable = (e) => e.data.size && this.chunks.push(e.data)
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop())
        this.mediaRec = null
        this.stopLevel()
        const blob = new Blob(this.chunks, { type: mr.mimeType })
        if (blob.size < 2000) return
        live.mic.interim = 'Transcribing…'
        bump()
        const t0 = performance.now()
        try {
          const fd = new FormData()
          fd.append('audio', blob, `speech.${mr.mimeType.includes('mp4') ? 'm4a' : 'webm'}`)
          const r = await fetch('/api/transcribe', { method: 'POST', body: fd })
          const j = await r.json()
          if (!r.ok) throw new Error(j.detail ?? `HTTP ${r.status}`)
          live.mic.interim = ''
          if (j.text) this.dispatch(j.text, performance.now() - t0, true)
        } catch (e) {
          live.mic.error = `Whisper: ${(e as Error).message}`
          live.mic.interim = ''
        }
        bump()
      }
      mr.start()
      this.mediaRec = mr
      if (!this.pushHeld) mr.stop()
    } catch (e) {
      live.mic.error = `Microphone: ${(e as Error).message}`
      bump()
    }
  }

  /* ---------- level meter ---------- */
  private async ensureLevel() {
    if (this.analyser) return
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const ctx = new AudioContext()
      const an = ctx.createAnalyser()
      an.fftSize = 512
      ctx.createMediaStreamSource(stream).connect(an)
      const buf = new Uint8Array(an.fftSize)
      const tick = () => {
        an.getByteTimeDomainData(buf)
        let s = 0
        for (const v of buf) s += ((v - 128) / 128) ** 2
        live.mic.level = Math.min(1, Math.sqrt(s / buf.length) * 4)
        if (this.analyser) this.analyser.raf = requestAnimationFrame(tick)
      }
      this.analyser = { ctx, an, stream, raf: requestAnimationFrame(tick) }
      if (!(this.want || this.pushHeld)) this.stopLevel()
    } catch {
      /* permission denied: SR will report it */
    }
  }

  private stopLevel() {
    if (!this.analyser) return
    cancelAnimationFrame(this.analyser.raf)
    this.analyser.stream.getTracks().forEach((t) => t.stop())
    void this.analyser.ctx.close()
    this.analyser = null
    live.mic.level = 0
  }

  /** The mic stream for recording (shares permission). */
  async micStream(): Promise<MediaStream | null> {
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true } })
    } catch {
      return null
    }
  }
}

export const voice = new Voice()
