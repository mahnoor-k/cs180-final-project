/** Tiny procedural WebAudio sound design (no assets). */
let ctx: AudioContext | null = null
let enabled = true
export function setSoundsEnabled(v: boolean) { enabled = v }

function ac(): AudioContext | null {
  if (!enabled) return null
  if (!ctx) ctx = new AudioContext()
  if (ctx.state === 'suspended') void ctx.resume()
  return ctx
}

function noise(c: AudioContext, dur: number) {
  const b = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate)
  const d = b.getChannelData(0)
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
  const s = c.createBufferSource()
  s.buffer = b
  return s
}

function env(c: AudioContext, g: GainNode, a: number, peak: number, r: number) {
  const t = c.currentTime
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(peak, t + a)
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + r)
}

export const sfx = {
  shimmer() {
    const c = ac(); if (!c) return
    const out = c.createGain(); out.connect(c.destination); env(c, out, 0.02, 0.12, 1.3)
    ;[880, 1320, 1760, 2640].forEach((f, i) => {
      const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f
      o.frequency.exponentialRampToValueAtTime(f * 1.02, c.currentTime + 1.2)
      const g = c.createGain(); g.gain.value = 0.25 / (i + 1)
      o.connect(g).connect(out); o.start(c.currentTime + i * 0.05); o.stop(c.currentTime + 1.5)
    })
  },
  whoosh(up = true) {
    const c = ac(); if (!c) return
    const n = noise(c, 1.0); const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2
    f.frequency.setValueAtTime(up ? 300 : 2400, c.currentTime)
    f.frequency.exponentialRampToValueAtTime(up ? 2400 : 300, c.currentTime + 0.8)
    const g = c.createGain(); env(c, g, 0.15, 0.25, 0.75)
    n.connect(f).connect(g).connect(c.destination); n.start()
  },
  ignite() {
    const c = ac(); if (!c) return
    const n = noise(c, 1.6); const f = c.createBiquadFilter(); f.type = 'lowpass'
    f.frequency.setValueAtTime(200, c.currentTime); f.frequency.exponentialRampToValueAtTime(3000, c.currentTime + 0.4)
    const g = c.createGain(); env(c, g, 0.08, 0.35, 1.4)
    n.connect(f).connect(g).connect(c.destination); n.start()
  },
  freeze() {
    const c = ac(); if (!c) return
    const o = c.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(2200, c.currentTime)
    o.frequency.exponentialRampToValueAtTime(600, c.currentTime + 0.5)
    const g = c.createGain(); env(c, g, 0.005, 0.15, 0.6); o.connect(g).connect(c.destination); o.start(); o.stop(c.currentTime + 0.7)
  },
  pop() {
    const c = ac(); if (!c) return
    const o = c.createOscillator(); o.frequency.setValueAtTime(520, c.currentTime)
    o.frequency.exponentialRampToValueAtTime(1100, c.currentTime + 0.08)
    const g = c.createGain(); env(c, g, 0.005, 0.12, 0.18); o.connect(g).connect(c.destination); o.start(); o.stop(c.currentTime + 0.25)
  },
  zap() {
    const c = ac(); if (!c) return
    const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 90
    const lfo = c.createOscillator(); lfo.frequency.value = 37; const lg = c.createGain(); lg.gain.value = 60
    lfo.connect(lg).connect(o.frequency)
    const g = c.createGain(); env(c, g, 0.01, 0.12, 0.7); o.connect(g).connect(c.destination)
    o.start(); lfo.start(); o.stop(c.currentTime + 0.8); lfo.stop(c.currentTime + 0.8)
  },
  rewind() {
    const c = ac(); if (!c) return
    const o = c.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(900, c.currentTime)
    o.frequency.exponentialRampToValueAtTime(200, c.currentTime + 0.6)
    const g = c.createGain(); env(c, g, 0.02, 0.12, 0.6); o.connect(g).connect(c.destination); o.start(); o.stop(c.currentTime + 0.7)
  },
}
