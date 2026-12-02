import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { session, useLive } from './session'
import { Hands } from '../engine/hands'
import { live } from '../engine/live'
import { addInteractiveImage, drawInteractiveObjects, getInteractiveObjects, getSelectedObjectId, pointerDown, pointerMove, pointerUp, removeInteractiveObject, selectInteractiveObject, subscribeInteractiveObjects, updateHandObjects } from '../engine/interactiveObjects'

const EXAMPLES = [
  'make my hair blonde',
  'put a golden crown on my head',
  'put a fireball in my hand',
  'turn the wall behind me into a starry night sky',
  'turn my phone into a Spider-Man figure',
  'make my hoodie shiny gold',
  'undo everything',
]

function Video({ stream, mirrored, className, onVideo, onReady, onPlaybackError }: { stream: MediaStream | null; mirrored?: boolean; className?: string; onVideo?: (video: HTMLVideoElement | null) => void; onReady?: () => void; onPlaybackError?: (message: string) => void }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const v = ref.current
    if (!v) return
    setReady(false)
    if (!stream) { v.srcObject = null; return }
    v.srcObject = stream
    v.play().catch((error: Error) => onPlaybackError?.(error.message))
  }, [stream])
  return (
    <video
      ref={(node) => { ref.current = node; onVideo?.(node) }}
      muted
      playsInline
      autoPlay
      onPlaying={() => { setReady(true); onReady?.() }}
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
  const localVideo = useRef<HTMLVideoElement | null>(null)
  const [cameraPlaybackError, setCameraPlaybackError] = useState('')
  const [text, setText] = useState('')
  const [hint, setHint] = useState(0)

  useEffect(() => {
    const t = setInterval(() => setHint((h) => (h + 1) % EXAMPLES.length), 3200)
    return () => clearInterval(t)
  }, [])

  const last = s.turns.filter((t) => !t.ignored).at(-1)
  const caption = s.interim || (last ? last.said : '')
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
      <Video stream={s.local} mirrored onVideo={(video) => { localVideo.current = video }} onReady={() => setCameraPlaybackError('')} onPlaybackError={setCameraPlaybackError} />
      <Video stream={s.remote} mirrored />
      <AirPenOverlay localVideo={localVideo} />
      {(!s.local || cameraPlaybackError) && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/45 px-6 text-center">
          <div className="max-w-sm rounded-2xl border border-white/10 bg-black/65 p-6 backdrop-blur-xl">
            <div className="text-lg font-semibold text-white">{cameraPlaybackError ? 'Camera preview stopped' : s.error?.startsWith('Camera unavailable:') ? 'Camera unavailable' : 'Start Reality camera'}</div>
            <p className="mt-2 text-sm text-ink-300">{cameraPlaybackError || (s.error?.startsWith('Camera unavailable:') ? s.error.replace('Camera unavailable: ', '') : 'Allow camera access to start the live view and place AirPen objects.')}</p>
            <button onClick={() => {
              if (localVideo.current && s.local) void localVideo.current.play().catch((error: Error) => setCameraPlaybackError(error.message))
              else void session.retryCamera()
            }} className="mt-4 rounded-full bg-aurum px-5 py-2.5 text-sm font-semibold text-black hover:brightness-110">{s.local ? 'Resume camera preview' : s.error ? 'Retry camera' : 'Enable camera'}</button>
          </div>
        </div>
      )}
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
        {caption ? (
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
          <div className="flex max-w-xl animate-rise items-center gap-3 rounded-xl border border-alert/30 bg-black/70 px-4 py-2.5 text-[13px] text-alert backdrop-blur">
            <span>{s.error ?? s.micError}</span>
            {s.phase === 'error' && !s.local && s.error?.startsWith('Camera unavailable:') && (
              <button onClick={() => void session.retryCamera()} className="shrink-0 rounded-full bg-white/10 px-3 py-1 text-white hover:bg-white/15">Retry camera</button>
            )}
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

function AirPenOverlay({ localVideo }: { localVideo: { current: HTMLVideoElement | null } }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const objects = useSyncExternalStore(subscribeInteractiveObjects, getInteractiveObjects)
  const selected = getSelectedObjectId()
  const fileRef = useRef<HTMLInputElement>(null)
  const [removeWhite, setRemoveWhite] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const requestedOrigin = new URLSearchParams(window.location.search).get('from')
    const allowed = new Set(['http://localhost:8002', 'http://127.0.0.1:8002'])
    const openerOrigin = requestedOrigin && allowed.has(requestedOrigin) ? requestedOrigin : null
    if (openerOrigin && window.opener) window.opener.postMessage({ type: 'reality:ready' }, openerOrigin)
    const receive = (event: MessageEvent) => {
      if (!openerOrigin || event.origin !== openerOrigin || event.source !== window.opener) return
      if (event.data?.type !== 'airpen:asset' || !(event.data.blob instanceof Blob)) return
      void addInteractiveImage(event.data.blob, String(event.data.name || 'AirPen object'), !!event.data.removeWhite)
        .then(() => window.opener?.postMessage({ type: 'reality:object-ready' }, openerOrigin))
        .catch((reason: Error) => window.opener?.postMessage({ type: 'reality:error', message: reason.message }, openerOrigin))
    }
    window.addEventListener('message', receive)

    let raf = 0
    let active = true
    const tracker = new Hands()
    const draw = () => {
      raf = requestAnimationFrame(draw)
      const cv = canvasRef.current
      const video = localVideo.current
      if (!cv) return
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr)
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h }
      const ctx = cv.getContext('2d')!
      ctx.clearRect(0, 0, w, h)
      if (video && video.readyState >= 2 && video.videoWidth && video.videoHeight) {
        tracker.update(video, true)
        const videoAspect = video.videoWidth / video.videoHeight, stageAspect = w / Math.max(1, h)
        const hands = live.hands.hands.map((hand) => hand.map(([x, y]) => {
          if (videoAspect > stageAspect) {
            const visible = stageAspect / videoAspect
            x = (x - (1 - visible) / 2) / visible
          } else {
            const visible = videoAspect / stageAspect
            y = (y - (1 - visible) / 2) / visible
          }
          return [x, y] as [number, number]
        }))
        updateHandObjects(hands, true, w / Math.max(1, h))
      }
      drawInteractiveObjects(ctx, w, h)
    }
    void tracker.init().then(() => { if (active) draw() })
    return () => {
      active = false
      cancelAnimationFrame(raf)
      window.removeEventListener('message', receive)
    }
  }, [localVideo])

  const importFile = async (image?: File) => {
    if (!image) return
    try { setError(''); await addInteractiveImage(image, image.name, removeWhite) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not import image.') }
    finally { if (fileRef.current) fileRef.current.value = '' }
  }

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return [1 - (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height] as [number, number]
  }

  return (
    <>
      <canvas ref={canvasRef} className="absolute inset-0 pointer-events-auto" onPointerDown={(e) => {
        if (pointerDown(point(e), e.currentTarget.clientWidth / Math.max(1, e.currentTarget.clientHeight))) {
          e.currentTarget.setPointerCapture(e.pointerId)
          e.preventDefault()
        }
      }} onPointerMove={(e) => pointerMove(point(e))} onPointerUp={() => pointerUp()} onPointerCancel={() => pointerUp()} />
      <div className="absolute bottom-24 left-5 z-10 w-64 rounded-2xl border border-white/10 bg-black/65 p-3 text-white shadow-xl backdrop-blur-xl" onPointerDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-2">
          <strong className="text-xs">AirPen objects</strong>
          <button className="rounded-lg bg-white/10 px-2 py-1 text-[11px] hover:bg-white/15" onClick={() => fileRef.current?.click()}>Import image</button>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => void importFile(e.target.files?.[0])} />
        </div>
        <label className="mt-2 flex items-center gap-2 text-[10px] text-white/70">
          <input type="checkbox" checked={removeWhite} onChange={(e) => setRemoveWhite(e.target.checked)} /> Remove white background
        </label>
        <div className="mt-2 max-h-24 space-y-1 overflow-y-auto">
          {objects.map((o) => <div key={o.id} className={`flex items-center gap-2 rounded-lg px-2 py-1 ${selected === o.id ? 'bg-violet-500/30' : 'bg-white/5'}`}>
            <button className="min-w-0 flex-1 truncate text-left text-[11px]" onClick={() => selectInteractiveObject(o.id)}>{o.name}</button>
            <button aria-label={`Remove ${o.name}`} className="px-1 text-white/60 hover:text-white" onClick={() => removeInteractiveObject(o.id)}>×</button>
          </div>)}
          {!objects.length && <p className="text-[10px] leading-relaxed text-white/55">AirPen drawings and generated images appear here. Pinch an object to move; pinch with both hands to resize and rotate.</p>}
        </div>
        {error && <p role="alert" className="mt-1 text-[10px] text-rose-300">{error}</p>}
      </div>
    </>
  )
}
