/** Small synthesized sound cues (Web Audio, no assets): a chime when a sketch becomes real, a whoosh for throws. */
let ctx: AudioContext | null = null

function audio(): AudioContext | null {
  try {
    ctx ??= new AudioContext()
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
    return ctx
  } catch {
    return null
  }
}

// Chrome may keep audio suspended until the first user gesture.
for (const ev of ['pointerdown', 'keydown'] as const) window.addEventListener(ev, () => void audio(), { once: true })

function tone(a: AudioContext, freq: number, at: number, dur: number, gain: number, type: OscillatorType = 'sine') {
  const o = a.createOscillator()
  const g = a.createGain()
  o.type = type
  o.frequency.value = freq
  g.gain.setValueAtTime(0, at)
  g.gain.linearRampToValueAtTime(gain, at + 0.01)
  g.gain.exponentialRampToValueAtTime(1e-4, at + dur)
  o.connect(g).connect(a.destination)
  o.start(at)
  o.stop(at + dur + 0.05)
}

function noise(a: AudioContext, at: number, dur: number, from: number, to: number, gain: number) {
  const buf = a.createBuffer(1, Math.ceil(a.sampleRate * dur), a.sampleRate)
  const d = buf.getChannelData(0)
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
  const src = a.createBufferSource()
  src.buffer = buf
  const f = a.createBiquadFilter()
  f.type = 'bandpass'
  f.Q.value = 1.4
  f.frequency.setValueAtTime(from, at)
  f.frequency.exponentialRampToValueAtTime(to, at + dur)
  const g = a.createGain()
  g.gain.setValueAtTime(0, at)
  g.gain.linearRampToValueAtTime(gain, at + dur * 0.3)
  g.gain.exponentialRampToValueAtTime(1e-4, at + dur)
  src.connect(f).connect(g).connect(a.destination)
  src.start(at)
}

export const sfx = {
  /** a sketch became a real object */
  chime() {
    const a = audio()
    if (!a) return
    const t = a.currentTime + 0.02
    ;[1318.5, 1760, 2637].forEach((f, i) => tone(a, f, t + i * 0.07, 1.1, 0.06))
  },
  /** picked something up / grabbed it */
  pick() {
    const a = audio()
    if (!a) return
    const t = a.currentTime + 0.01
    tone(a, 660, t, 0.12, 0.05, 'triangle')
    tone(a, 990, t + 0.05, 0.16, 0.04, 'triangle')
  },
  /** put something down */
  place() {
    const a = audio()
    if (!a) return
    const t = a.currentTime + 0.01
    tone(a, 523, t, 0.25, 0.05, 'triangle')
    tone(a, 392, t + 0.06, 0.3, 0.04, 'triangle')
  },
  whoosh(dur = 0.6) {
    const a = audio()
    if (a) noise(a, a.currentTime + 0.01, dur, 400, 2400, 0.18)
  },
  /** thrown out of the frame */
  poof() {
    const a = audio()
    if (!a) return
    const t = a.currentTime + 0.01
    noise(a, t, 0.35, 3000, 600, 0.12)
    tone(a, 880, t, 0.2, 0.03)
  },
}
