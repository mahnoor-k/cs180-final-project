import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react'
import { describeEffect } from '../engine/effects'
import { live, useLive } from '../engine/live'
import { currentCaption, recorder } from '../engine/recorder'
import { sceneNow, useScene } from '../engine/scene'
import { useSettings } from '../engine/settings'
import { studio } from '../engine/studio'
import type { Vec2 } from '../engine/types'
import { addInteractiveImage, drawInteractiveObjects, getInteractiveObjects, getSelectedObjectId, pointerDown, pointerMove, pointerUp, removeInteractiveObject, selectInteractiveObject, subscribeInteractiveObjects, updateHandObjects } from '../engine/interactiveObjects'
import { Camera as CamIcon, Video } from './icons'
import { cx, Dot } from './primitives'

export function Stage({ presentation }: { presentation: boolean }) {
  const wrap = useRef<HTMLDivElement>(null)
  const glRef = useRef<HTMLCanvasElement>(null)
  const ovRef = useRef<HTMLCanvasElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const cam = useLive((l) => ({ ...l.camera }), 6)
  const fatal = useLive(() => studio.ui.fatal, 4)
  const reselect = useLive(() => studio.ui.reselectId, 6)
  const annotating = useLive(() => studio.ui.annotating, 6)
  const mirror = useSettings((s) => s.mirror)

  useEffect(() => {
    if (glRef.current) void studio.init(glRef.current)
  }, [])

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const aspect = cam.width && cam.height ? cam.width / cam.height : 16 / 9
  const dw = Math.min(box.w, box.h * aspect)
  const dh = dw / aspect

  useEffect(() => overlayLoop(ovRef), [])
  useEffect(() => { if (ovRef.current) recorder.attachOverlay(ovRef.current) }, [])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const requestedOrigin = params.get('from')
    const allowed = new Set(['http://localhost:8002', 'http://127.0.0.1:8002'])
    const openerOrigin = requestedOrigin && allowed.has(requestedOrigin) ? requestedOrigin : null
    if (openerOrigin && window.opener) window.opener.postMessage({ type: 'reality:ready' }, openerOrigin)
    const receive = (event: MessageEvent) => {
      if (!openerOrigin || event.origin !== openerOrigin || event.source !== window.opener) return
      if (event.data?.type !== 'airpen:asset' || !(event.data.blob instanceof Blob)) return
      void addInteractiveImage(event.data.blob, String(event.data.name || 'AirPen object'), !!event.data.removeWhite)
        .then(() => window.opener?.postMessage({ type: 'reality:object-ready' }, openerOrigin))
        .catch((error: Error) => window.opener?.postMessage({ type: 'reality:error', message: error.message }, openerOrigin))
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [])

  const toImage = (e: MouseEvent): Vec2 => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const u = (e.clientX - r.left) / r.width
    const v = (e.clientY - r.top) / r.height
    return [mirror ? 1 - u : u, v]
  }

  return (
    <div ref={wrap} className="relative flex h-full w-full items-center justify-center">
      <div
        className={cx('relative overflow-hidden bg-black transition-[border-radius] duration-500', presentation ? 'rounded-none' : 'rounded-[22px] shadow-[0_40px_120px_-40px_rgba(0,0,0,.9)] ring-1 ring-white/[0.06]')}
        style={{ width: dw || '100%', height: dh || '100%' }}
      >
        <canvas
          ref={glRef}
          className={cx('absolute inset-0 h-full w-full', reselect || annotating ? 'cursor-crosshair' : 'cursor-pointer')}
          onPointerDown={(e) => {
            const point = toImage(e)
            if (pointerDown(point, aspect)) { e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault() }
            else void studio.selectAt(point, { source: 'click' })
          }}
          onPointerMove={(e) => pointerMove(toImage(e))}
          onPointerUp={() => pointerUp()}
          onPointerCancel={() => pointerUp()}
          onContextMenu={(e) => {
            e.preventDefault()
            const id = studio.objectAt(toImage(e))
            if (id) useScene.getState().select(id)
          }}
        />
        <canvas ref={ovRef} className="pointer-events-none absolute inset-0 h-full w-full" />
        {!presentation && <InteractiveObjectsPanel />}
        {!cam.active && <EmptyState error={cam.error} />}
        {fatal && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/80 p-10 text-center">
            <div className="max-w-lg">
              <div className="label mb-2 text-alert">Renderer error</div>
              <pre className="mono whitespace-pre-wrap text-left text-[11.5px] text-ink-300">{fatal}</pre>
            </div>
          </div>
        )}
        {!presentation && <Indicators />}
        {presentation && <PresentationChrome />}
        <Toast />
      </div>
    </div>
  )
}

function EmptyState({ error }: { error: string | null }) {
  const fileRef = useRef<HTMLInputElement>(null)
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-5 bg-[radial-gradient(circle_at_50%_40%,#17181d,#08090b)] text-center animate-fade-in">
      <div className="text-[28px] font-semibold tracking-tight text-ink-100">Reality Studio</div>
      <p className="max-w-sm text-[13.5px] leading-relaxed text-ink-400">
        {error ?? 'Point at something. Say what it should become.'}
      </p>
      <div className="flex gap-2">
        <button onClick={() => void studio.startCamera()} className="inline-flex items-center gap-2 rounded-full bg-aurum px-4 py-2 text-[13px] font-semibold text-ink-950 transition hover:brightness-110">
          <CamIcon size={15} /> Start camera
        </button>
        <button onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-2 rounded-full bg-white/[0.06] px-4 py-2 text-[13px] font-medium text-ink-200 ring-1 ring-white/10 transition hover:bg-white/10">
          <Video size={15} /> Use a video file
        </button>
        <input ref={fileRef} type="file" accept="video/*" hidden onChange={(e) => e.target.files?.[0] && void studio.startVideoFile(e.target.files[0])} />
      </div>
    </div>
  )
}

function InteractiveObjectsPanel() {
  const objects = useSyncExternalStore(subscribeInteractiveObjects, getInteractiveObjects)
  const selected = getSelectedObjectId()
  const file = useRef<HTMLInputElement>(null)
  const [removeWhite, setRemoveWhite] = useState(true)
  const [error, setError] = useState('')
  const importFile = async (image?: File) => {
    if (!image) return
    try { setError(''); await addInteractiveImage(image, image.name, removeWhite) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not import image.') }
    finally { if (file.current) file.current.value = '' }
  }
  return (
    <div className="absolute bottom-3 left-3 z-10 w-64 rounded-2xl border border-white/10 bg-black/65 p-3 text-white shadow-xl backdrop-blur-xl" onPointerDown={(e) => e.stopPropagation()}>
      <div className="flex items-center justify-between gap-2">
        <strong className="text-xs">AirPen objects</strong>
        <button className="rounded-lg bg-white/10 px-2 py-1 text-[11px] hover:bg-white/15" onClick={() => file.current?.click()}>Import PNG</button>
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => void importFile(e.target.files?.[0])} />
      </div>
      <label className="mt-2 flex items-center gap-2 text-[10px] text-white/70">
        <input type="checkbox" checked={removeWhite} onChange={(e) => setRemoveWhite(e.target.checked)} /> Remove white background
      </label>
      <div className="mt-2 max-h-24 space-y-1 overflow-y-auto">
        {objects.map((o) => <div key={o.id} className={`flex items-center gap-2 rounded-lg px-2 py-1 ${selected === o.id ? 'bg-violet-500/30' : 'bg-white/5'}`}>
          <button className="min-w-0 flex-1 truncate text-left text-[11px]" onClick={() => selectInteractiveObject(o.id)}>{o.name}</button>
          <button aria-label={`Remove ${o.name}`} className="px-1 text-white/60 hover:text-white" onClick={() => removeInteractiveObject(o.id)}>×</button>
        </div>)}
        {!objects.length && <p className="text-[10px] leading-relaxed text-white/55">Import an image or send a transparent PNG from AirPen. Pinch an object to move; pinch with both hands to resize and rotate.</p>}
      </div>
      {error && <p role="alert" className="mt-1 text-[10px] text-rose-300">{error}</p>}
      <a href="/" target="_blank" rel="noreferrer" className="mt-2 inline-block text-[10px] text-violet-200 underline">Talk to Reality (voice generation)</a>
    </div>
  )
}

function Pill({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cx('flex items-center gap-1.5 rounded-full bg-black/45 px-2.5 py-1 text-[11px] font-medium text-ink-200 ring-1 ring-white/[0.07] backdrop-blur-md', className)}>
      {children}
    </div>
  )
}

function Indicators() {
  const s = useLive((l) => ({
    cam: l.camera.active, mic: l.mic.listening, applying: l.applying > 0, backend: l.backendState,
    tracking: [...l.objects.values()].some((o) => o.info.state === 'tracking'), n: l.objects.size,
    fps: l.fps.render, device: l.health?.device.device ?? null, hands: l.hands.pointing,
    bg: l.backgroundReady, synced: l.fps.tracks,
  }), 4)
  const selected = useScene((sc) => (sc.selectedId ? sc.objects[sc.selectedId]?.name : null))
  const dev = s.device === 'cuda' ? 'CUDA' : s.device === 'mps' ? 'Metal' : s.device === 'cpu' ? 'CPU' : '—'
  return (
    <>
      <div className="pointer-events-none absolute left-3 top-3 flex flex-wrap gap-1.5 animate-fade-in">
        <Pill><Dot on={s.cam} pulse /> Camera</Pill>
        <Pill><Dot on={s.mic} color="alert" pulse /> {s.mic ? 'Listening' : 'Mic off'}</Pill>
        <Pill>
          <Dot on={s.backend === 'ready' && (s.n === 0 || s.tracking)} color={s.backend === 'ready' ? 'signal' : 'aurum'} pulse={s.backend !== 'ready'} />
          {s.backend === 'ready' ? (s.n ? `Tracking ${s.n}` : 'Vision ready') : s.backend === 'loading' ? 'Loading models' : s.backend === 'connecting' ? 'Connecting' : 'Vision offline'}
        </Pill>
        {selected && <Pill className="text-aurum"><Dot on color="aurum" /> {selected}</Pill>}
        {s.applying && <Pill className="text-violet-glow"><Dot on color="violet" pulse /> Applying</Pill>}
        {s.hands && <Pill>Pointing</Pill>}
      </div>
      <div className="pointer-events-none absolute right-3 top-3 flex gap-1.5">
        <Pill className="mono text-ink-300">{dev}</Pill>
        <Pill className="mono text-ink-300">{s.fps} fps</Pill>
      </div>
    </>
  )
}

function PresentationChrome() {
  const cap = useLive(() => currentCaption(), 10)
  const mic = useLive((l) => ({ on: l.mic.listening, level: l.mic.level }), 12)
  const subtitles = useSettings((s) => s.subtitles)
  return (
    <>
      <div className="pointer-events-none absolute left-5 top-5 flex items-center gap-2 text-[12px] font-semibold tracking-[0.28em] text-white/85">
        <span className="h-2 w-2 rounded-full bg-gradient-to-b from-[#ffe6a8] to-[#c8913f] shadow-[0_0_12px_rgba(242,200,121,.8)]" />
        REALITY STUDIO
      </div>
      <div className="pointer-events-none absolute right-5 top-5">
        <span
          className={cx('block h-2.5 w-2.5 rounded-full transition-all duration-150', mic.on ? 'bg-alert' : 'bg-white/25')}
          style={{ boxShadow: mic.on ? `0 0 ${6 + mic.level * 30}px rgba(255,122,107,${0.4 + mic.level})` : undefined }}
        />
      </div>
      {subtitles && cap && (
        <div key={cap.text} className="pointer-events-none absolute inset-x-0 bottom-10 flex flex-col items-center gap-2 animate-rise">
          {cap.reply && <div className="text-[14px] font-medium text-aurum/95 drop-shadow">{cap.reply}</div>}
          <div className={cx('max-w-[80%] rounded-full bg-black/50 px-6 py-2.5 text-center text-[22px] font-medium backdrop-blur-md', cap.live ? 'text-white/70' : 'text-white')}>
            “{cap.text}”
          </div>
        </div>
      )}
    </>
  )
}

function Toast() {
  const t = useLive(() => studio.ui.toast, 6)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(id)
  }, [])
  if (!t || now - t.t > 4000) return null
  return (
    <div key={t.t} className="pointer-events-none absolute inset-x-0 top-14 flex justify-center animate-rise">
      <div className={cx('rounded-full bg-black/65 px-4 py-1.5 text-[12.5px] ring-1 backdrop-blur-md', t.tone === 'info' ? 'text-ink-100 ring-white/10' : 'text-aurum ring-aurum/30')}>
        {t.text}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ per-frame 2D overlay */
function overlayLoop(ref: React.RefObject<HTMLCanvasElement | null>) {
  let raf = 0
  const draw = () => {
    raf = requestAnimationFrame(draw)
    const cv = ref.current
    if (!cv) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr)
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H }
    const ctx = cv.getContext('2d')!
    ctx.clearRect(0, 0, W, H)
    if (!live.camera.active) return
    const s = useSettings.getState()
    const sc = useScene.getState()
    const X = (x: number) => (s.mirror ? 1 - x : x) * W
    const Y = (y: number) => y * H
    const k = H / 720
    const t = sceneNow()

    // ---- pointing reticle
    const hs = live.hands
    updateHandObjects(hs.hands, s.mirror, W / Math.max(1, H))
    if (s.gestures && hs.pointing && hs.target && hs.tip) {
      const [tx, ty] = [X(hs.target[0]), Y(hs.target[1])]
      ctx.save()
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'
      ctx.setLineDash([3 * k, 6 * k])
      ctx.lineWidth = 1.2 * k
      ctx.beginPath()
      ctx.moveTo(X(hs.tip[0]), Y(hs.tip[1]))
      ctx.lineTo(tx, ty)
      ctx.stroke()
      ctx.setLineDash([])
      const r = 14 * k
      ctx.strokeStyle = 'rgba(255,255,255,0.55)'
      ctx.lineWidth = 1.5 * k
      ctx.beginPath(); ctx.arc(tx, ty, r, 0, Math.PI * 2); ctx.stroke()
      ctx.strokeStyle = '#f2c879'
      ctx.lineWidth = 2.5 * k
      ctx.beginPath(); ctx.arc(tx, ty, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * hs.dwell); ctx.stroke()
      ctx.fillStyle = hs.dwell >= 1 ? '#f2c879' : 'rgba(255,255,255,0.8)'
      ctx.beginPath(); ctx.arc(tx, ty, 2.5 * k, 0, Math.PI * 2); ctx.fill()
      ctx.restore()
    }

    // ---- effect name tags (briefly, when an effect is applied)
    if (s.showEffectNames) {
      for (const [id, o] of live.objects) {
        const so = sc.objects[id]
        if (!so) continue
        const fresh = so.effects.filter((e) => t - e.startedAt < 2.6 || (e.kind === 'generate' && e.params.status === 'pending'))
        if (!fresh.length) continue
        const label = fresh.map(describeEffect).join('  ·  ')
        const age = Math.min(...fresh.map((e) => t - e.startedAt))
        const a = Math.min(1, age * 4) * (fresh.some((e) => e.kind === 'generate' && e.params.status === 'pending') ? 1 : Math.min(1, (2.6 - age) * 2))
        const cxp = X((o.box[0] + o.box[2]) / 2), top = Y(o.box[1]) - 16 * k - (1 - Math.min(1, age * 3)) * 6 * k
        ctx.save()
        ctx.globalAlpha = Math.max(0, a)
        ctx.font = `600 ${11.5 * k}px "Inter Variable", system-ui`
        ctx.letterSpacing = `${1.4 * k}px`
        const txt = label.toUpperCase()
        const tw = ctx.measureText(txt).width
        ctx.fillStyle = 'rgba(8,9,11,0.55)'
        ctx.beginPath(); ctx.roundRect(cxp - tw / 2 - 10 * k, top - 11 * k, tw + 20 * k, 22 * k, 11 * k); ctx.fill()
        ctx.fillStyle = '#f7dca4'
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
        ctx.fillText(txt, cxp, top + 0.5 * k)
        ctx.restore()
      }
    }

    // ---- developer overlays: boxes, ids, trajectories, detector proposals
    if (s.devMode) {
      ctx.save()
      ctx.font = `500 ${10.5 * k}px "JetBrains Mono Variable", monospace`
      for (const d of live.detections) {
        const [x0, y0, x1, y1] = d.bbox
        ctx.strokeStyle = 'rgba(160,170,190,0.45)'
        ctx.setLineDash([4 * k, 4 * k])
        ctx.strokeRect(Math.min(X(x0), X(x1)), Y(y0), Math.abs(X(x1) - X(x0)), Y(y1) - Y(y0))
        ctx.setLineDash([])
        ctx.fillStyle = 'rgba(160,170,190,0.75)'
        ctx.fillText(`${d.label} ${(d.score * 100) | 0}%`, Math.min(X(x0), X(x1)) + 3 * k, Y(y1) - 4 * k)
      }
      for (const [id, o] of live.objects) {
        const i = o.info
        const col = i.state === 'tracking' ? '124,242,196' : i.state === 'occluded' ? '242,200,121' : '255,122,107'
        if (i.bbox) {
          const [x0, y0, x1, y1] = i.bbox
          ctx.strokeStyle = `rgba(${col},0.85)`
          ctx.lineWidth = 1.2 * k
          ctx.strokeRect(Math.min(X(x0), X(x1)), Y(y0), Math.abs(X(x1) - X(x0)), Y(y1) - Y(y0))
          ctx.fillStyle = `rgba(${col},0.95)`
          ctx.fillText(`${id} ${i.label} ${i.state} c${i.conf.toFixed(2)} t${i.tiou.toFixed(2)}`, Math.min(X(x0), X(x1)), Y(y0) - 5 * k)
        }
        const tr = i.trail
        if (tr && tr.length > 1) {
          ctx.strokeStyle = `rgba(${col},0.6)`
          ctx.lineWidth = 1.5 * k
          ctx.beginPath()
          tr.forEach(([x, y], n) => (n ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))))
          ctx.stroke()
        }
        ctx.fillStyle = '#fff'
        ctx.beginPath(); ctx.arc(X(o.anchor[0]), Y(o.anchor[1]), 2.5 * k, 0, Math.PI * 2); ctx.fill()
      }
      ctx.restore()
    }

    // ---- IoU annotation polygon
    const poly = studio.ui.annotation
    if (studio.ui.annotating && poly.length) {
      ctx.save()
      ctx.strokeStyle = '#7cf2c4'
      ctx.fillStyle = 'rgba(124,242,196,0.15)'
      ctx.lineWidth = 2 * k
      ctx.beginPath()
      poly.forEach(([x, y], n) => (n ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))))
      ctx.closePath()
      ctx.fill(); ctx.stroke()
      for (const [x, y] of poly) { ctx.beginPath(); ctx.arc(X(x), Y(y), 3 * k, 0, Math.PI * 2); ctx.fillStyle = '#7cf2c4'; ctx.fill() }
      ctx.restore()
    }
    drawInteractiveObjects(ctx, W, H)
  }
  raf = requestAnimationFrame(draw)
  return () => cancelAnimationFrame(raf)
}
