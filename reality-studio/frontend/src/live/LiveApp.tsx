import { useEffect, useRef, useState } from 'react'
import { airdraw, useDraw } from './airdraw'
import { session, useLive } from './session'

const EXAMPLES = [
  'make my hair blonde',
  'put a golden crown on my head',
  'put a fireball in my hand',
  'let me draw',
  'turn the wall behind me into a starry night sky',
  'turn my phone into a Spider-Man figure',
  'make my hoodie shiny gold',
  'undo everything',
]

function Video({ stream, mirrored, className }: { stream: MediaStream | null; mirrored?: boolean; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const v = ref.current
    if (!v) return
    setReady(false)
    v.srcObject = stream
    if (stream) v.play().catch(() => {})
  }, [stream])
  return (
    <video
      ref={ref}
      muted
      playsInline
      autoPlay
      onPlaying={() => setReady(true)}
      className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-700 ${ready && stream ? 'opacity-100' : 'opacity-0'} ${className ?? ''}`}
      style={mirrored ? { transform: 'scaleX(-1)' } : undefined}
    />
  )
}

function Dot({ on, color }: { on: boolean; color: string }) {
  return <span className={`inline-block h-1.5 w-1.5 rounded-full ${on ? color : 'bg-ink-500'} ${on ? 'animate-breathe' : ''}`} />
}

export default function LiveApp() {
  const s = useLive()
  const draw = useDraw()
  const [text, setText] = useState('')
  const [hint, setHint] = useState(0)

  useEffect(() => { void session.start() }, [])
  useEffect(() => {
    const t = setInterval(() => setHint((h) => (h + 1) % EXAMPLES.length), 3200)
    return () => clearInterval(t)
  }, [])

  const last = s.turns.filter((t) => !t.ignored).at(-1)
  const caption = s.interim || (last && !last.sketch ? last.said : '')
  const pending = s.edits.length > 0 && !s.remote && s.available !== false
  const status =
    s.waiting ? 'Waiting for a GPU…'
      : s.phase === 'connecting' ? (s.edits.length ? 'Rendering reality…' : 'Warming up')
      : s.phase === 'live' ? 'Live'
        : s.phase === 'camera' ? 'Camera'
          : s.phase === 'error' ? 'Error' : 'Starting'

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-black font-sans text-ink-100 select-none">
      {/* raw camera underneath, edited stream fades in on top */}
      <Video stream={s.local} mirrored />
      <Video stream={s.remote} mirrored />
      <canvas
        ref={(c) => airdraw.attachOverlay(c)}
        className="pointer-events-none absolute inset-0 h-full w-full object-cover"
        style={{ transform: 'scaleX(-1)' }}
      />
      {pending && (
        <div className="pointer-events-none absolute inset-0 animate-fade-in bg-[radial-gradient(ellipse_at_center,transparent_40%,rgba(180,140,255,0.18))]" />
      )}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-black/60 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-72 bg-gradient-to-t from-black/80 via-black/40 to-transparent" />

      {/* top bar */}
      <div className="absolute inset-x-0 top-0 flex items-center justify-between px-6 py-5">
        <div className="flex items-center gap-3">
          <span className="text-[15px] font-semibold tracking-tight">Reality Studio</span>
          <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-ink-300">live</span>
        </div>
        <div className="flex items-center gap-4 text-[12px] text-ink-300">
          <span className="flex items-center gap-1.5"><Dot on={s.phase === 'live' || s.connected} color="bg-signal" />{status}</span>
          <button onClick={() => session.toggleMic()} className="flex items-center gap-1.5 hover:text-ink-100">
            <Dot on={s.listening} color="bg-alert" />{s.listening ? 'Listening' : 'Mic off'}
          </button>
          {s.seconds > 0 && <span className="font-mono text-ink-400">{Math.round(s.seconds)} s · ${(s.seconds * s.usdPerSec).toFixed(2)}</span>}
          <span className="font-mono text-ink-500">{s.modelName.replace(/^reactor\//, '')}</span>
          <a href="/studio.html" className="text-ink-500 hover:text-ink-200">Studio →</a>
        </div>
      </div>

      {(draw.mode || draw.materializing || draw.carrying || draw.tip) && (
        <div className="absolute right-6 top-20 flex animate-rise items-center gap-2 rounded-xl border border-aurum/30 bg-black/45 px-3 py-2 text-[12.5px] text-ink-100 backdrop-blur-md">
          <span className="h-1.5 w-1.5 animate-breathe rounded-full bg-aurum" />
          {draw.materializing ? 'Making it real…'
            : draw.carrying ? 'Let go to place it · keep still to hold it · flick to throw'
              : draw.mode ? (!draw.handReady ? 'Loading hand tracking…'
                : draw.strokes ? 'Release the pinch to lift the pen · open your hand to make it real'
                  : 'Pinch thumb and index finger to draw')
                : draw.tip}
        </div>
      )}

      {/* active edits */}
      {s.edits.length > 0 && (
        <div className="absolute left-6 top-20 flex max-w-[40vw] flex-col gap-2">
          {s.edits.map((e, i) => (
            <div key={e.label + i} title={e.text} className="group flex animate-rise items-start gap-2 rounded-xl border border-white/10 bg-black/45 px-3 py-2 text-[12.5px] leading-snug text-ink-100 backdrop-blur-md">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-aurum" />
              <span className="flex-1">{e.label}</span>
              <button onClick={() => session.removeEdit(i)} className="text-ink-500 opacity-0 transition group-hover:opacity-100 hover:text-ink-100" title="Remove">×</button>
            </div>
          ))}
        </div>
      )}

      {/* caption + reply */}
      <div className="absolute inset-x-0 bottom-24 flex flex-col items-center gap-3 px-8 text-center">
        {last?.sketch && !s.interim ? (
          <div className="animate-fade-in text-[15px] tracking-wide text-ink-300">✦ from your sketch</div>
        ) : caption ? (
          <div key={caption} className="max-w-3xl animate-fade-in text-[26px] font-medium leading-tight tracking-tight text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.7)]">
            “{caption}”
          </div>
        ) : (
          <div key={hint} className="animate-fade-in text-[22px] font-medium tracking-tight text-white/70">
            Just say <span className="text-white">“{EXAMPLES[hint]}”</span>
          </div>
        )}
        <div className="h-6 text-[14px] text-aurum">
          {s.busy ? <span className="animate-breathe text-ink-300">thinking…</span> : !s.interim && last?.reply}
          {pending && !s.busy && <span className="ml-2 animate-breathe text-violet-glow">{s.waiting ? 'waiting for a free GPU…' : 'rendering…'}</span>}
        </div>
      </div>

      {/* errors */}
      {(s.error || s.micError) && (
        <div className="absolute inset-x-0 top-20 flex justify-center px-6">
          <div className="max-w-xl animate-rise rounded-xl border border-alert/30 bg-black/70 px-4 py-2.5 text-[13px] text-alert backdrop-blur">
            {s.error ?? s.micError}
          </div>
        </div>
      )}

      {/* typed fallback */}
      <form
        className="absolute inset-x-0 bottom-6 flex justify-center px-6"
        onSubmit={(e) => { e.preventDefault(); session.say(text); setText('') }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="…or type an edit"
          className="w-full max-w-md rounded-full border border-white/10 bg-black/40 px-5 py-2.5 text-[14px] text-ink-100 placeholder-ink-500 outline-none backdrop-blur-md focus:border-white/25"
        />
      </form>
    </div>
  )
}
