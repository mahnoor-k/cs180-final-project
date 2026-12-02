import { useEffect, useRef, useState } from 'react'
import { Camera } from '../engine/camera'
import { useLive } from '../engine/live'
import { useSettings } from '../engine/settings'
import { studio } from '../engine/studio'
import { voice } from '../engine/voice'
import { Camera as CamIcon, Layers, Video, X } from './icons'
import { cx, IconButton, Segmented, Select, Toggle } from './primitives'

export function SettingsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useSettings()
  const cam = useLive((l) => ({ ...l.camera }), 4)
  const health = useLive((l) => l.health, 2)
  const backend = useLive((l) => ({ state: l.backendState, err: l.backendError }), 2)
  const bg = useLive((l) => ({ ready: l.backgroundReady, at: l.backgroundCalibratedAt }), 2)
  const hands = useLive((l) => ({ ready: l.handsReady, err: l.handsError }), 2)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) void Camera.devices().then(setDevices).catch(() => setDevices([]))
  }, [open, cam.active])

  return (
    <div className={cx('fixed inset-0 z-40 transition', open ? 'pointer-events-auto' : 'pointer-events-none')}>
      <div onClick={onClose} className={cx('absolute inset-0 bg-black/50 backdrop-blur-[2px] transition-opacity duration-300', open ? 'opacity-100' : 'opacity-0')} />
      <aside className={cx('absolute right-0 top-0 flex h-full w-[380px] max-w-full flex-col bg-ink-900/95 ring-1 ring-white/[0.06] backdrop-blur-xl transition-transform duration-300 ease-out', open ? 'translate-x-0' : 'translate-x-full')}>
        <div className="flex items-center justify-between px-5 py-4">
          <div className="text-[15px] font-semibold text-ink-100">Settings</div>
          <IconButton onClick={onClose} title="Close"><X size={16} /></IconButton>
        </div>
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 pb-8">
          <Section title="Camera">
            <Select
              value={s.cameraId ?? ''}
              onChange={(v) => s.set({ cameraId: v || null })}
              options={[{ value: '', label: 'Default camera' }, ...devices.map((d, i) => ({ value: d.deviceId, label: d.label || `Camera ${i + 1}` }))]}
              className="w-full"
            />
            <div className="flex items-center justify-between">
              <span className="text-[13px] text-ink-300">Resolution</span>
              <Segmented size="sm" value={s.resolution} onChange={(v) => s.set({ resolution: v })} options={[{ value: '480p', label: '480p' }, { value: '720p', label: '720p' }, { value: '1080p', label: '1080p' }]} />
            </div>
            <Toggle on={s.mirror} onChange={(v) => s.set({ mirror: v })} label="Mirror preview" hint="Selfie view. Recordings use the same orientation." />
            <div className="flex gap-2">
              {cam.active
                ? <Btn onClick={() => studio.stopCamera()}><CamIcon size={14} /> Stop camera</Btn>
                : <Btn onClick={() => void studio.startCamera()}><CamIcon size={14} /> Start camera</Btn>}
              <Btn onClick={() => fileRef.current?.click()}><Video size={14} /> Video file</Btn>
              <input ref={fileRef} type="file" accept="video/*" hidden onChange={(e) => e.target.files?.[0] && void studio.startVideoFile(e.target.files[0])} />
            </div>
            {cam.active && <p className="mono text-[11px] text-ink-500">{cam.source} · {cam.label || 'camera'} · {cam.width}×{cam.height}</p>}
            {cam.error && <p className="text-[12px] text-alert">{cam.error}</p>}
          </Section>

          <Section title="Clean background">
            <p className="text-[12.5px] leading-relaxed text-ink-400">
              For the most convincing removal, levitation and resizing: keep the camera still, clear the objects (and yourself) out of view, then capture.
              Without a capture, Reality Studio builds the background from frames where objects have moved away, and inpaints the rest.
            </p>
            <div className="flex gap-2">
              <Btn tone="gold" onClick={() => studio.calibrateBackground()}><Layers size={14} /> Capture empty scene</Btn>
              <Btn onClick={() => studio.resetBackground()}>Reset</Btn>
            </div>
            <p className="mono text-[11px] text-ink-500">{bg.at ? `captured ${new Date(bg.at).toLocaleTimeString()}` : bg.ready ? 'auto-reconstructed' : 'not captured'}</p>
          </Section>

          <Section title="Voice">
            <Segmented value={s.voiceMode} onChange={(v) => { voice.stop(); s.set({ voiceMode: v }) }} options={[{ value: 'push', label: 'Push to talk' }, { value: 'continuous', label: 'Always on' }, { value: 'wake', label: 'Wake word' }]} />
            {s.voiceMode === 'wake' && (
              <input value={s.wakeWord} onChange={(e) => s.set({ wakeWord: e.target.value.toLowerCase() })} className="w-full rounded-lg bg-black/30 px-3 py-1.5 text-[13px] text-ink-100 outline-none ring-1 ring-white/10 focus:ring-aurum/40" />
            )}
            <Toggle on={s.speakReplies} onChange={(v) => s.set({ speakReplies: v })} label="Speak replies" hint="The mic ignores its own voice while speaking." />
            <Toggle on={s.sounds} onChange={(v) => s.set({ sounds: v })} label="Sound effects" />
          </Section>

          <Section title="Intelligence">
            <Toggle on={s.useClaude} onChange={(v) => s.set({ useClaude: v })} label="Use Claude" hint={health?.claude.available ? `${health.claude.model}` : 'No ANTHROPIC_API_KEY on the backend — the local parser is used.'} />
            <Toggle on={s.allowSnapshots} onChange={(v) => s.set({ allowSnapshots: v })} label="Send snapshots when ambiguous" hint="A single compressed frame is sent to Claude only to resolve unclear references." />
            <Toggle on={s.gestures} onChange={(v) => s.set({ gestures: v })} label="Pointing & pinch selection" hint={hands.err ?? (hands.ready ? 'MediaPipe hands ready' : 'loading hand tracker…')} />
          </Section>

          <Section title="Presentation & recording">
            <Toggle on={s.subtitles} onChange={(v) => s.set({ subtitles: v })} label="Command subtitles" />
            <Toggle on={s.watermark} onChange={(v) => s.set({ watermark: v })} label="Watermark" />
            <Toggle on={s.showEffectNames} onChange={(v) => s.set({ showEffectNames: v })} label="Effect name tags" />
            <Toggle on={s.lowLatency} onChange={(v) => s.set({ lowLatency: v })} label="Lowest latency" hint="Always show the newest camera frame (masks are motion-compensated) instead of the frame the masks were computed on." />
          </Section>

          <Section title="System">
            <Row k="Vision backend" v={backend.state} warn={backend.state !== 'ready'} />
            {backend.err && <p className="text-[11.5px] text-alert">{backend.err}</p>}
            {health && (
              <>
                <Row k="Device" v={`${health.device.device} · ${health.device.name}${health.device.vram_gb ? ` · ${health.device.vram_gb} GB` : ''}`} />
                <Row k="Segmenter" v={health.models.segmenter ?? '—'} />
                <Row k="SAM 2 memory" v={health.models.sam2_memory ? 'available' : 'not loaded'} />
                <Row k="Depth" v={health.models.depth ?? '—'} />
                <Row k="Detector" v={health.models.detector ?? '—'} />
                <Row k="Claude" v={health.claude.available ? health.claude.model ?? 'yes' : 'not configured'} warn={!health.claude.available} />
                <Row k="Generative edit" v={health.genedit.available ? health.genedit.model ?? 'yes' : health.genedit.error ?? 'not configured'} warn={!health.genedit.available} />
                <Row k="Whisper" v={health.whisper.available ? health.whisper.model ?? 'yes' : 'not configured'} warn={!health.whisper.available} />
              </>
            )}
            <Row k="Browser GPU" v={useLiveGpu()} />
          </Section>
        </div>
      </aside>
    </div>
  )
}

function useLiveGpu() {
  return useLive((l) => l.gpu || '—', 1)
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="label">{title}</div>
      {children}
    </section>
  )
}

function Row({ k, v, warn }: { k: string; v: string; warn?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-[12px]">
      <span className="shrink-0 text-ink-400">{k}</span>
      <span className={cx('mono truncate text-right text-[11px]', warn ? 'text-aurum/80' : 'text-ink-200')} title={v}>{v}</span>
    </div>
  )
}

export function Btn({ children, onClick, tone }: { children: React.ReactNode; onClick: () => void; tone?: 'gold' }) {
  return (
    <button onClick={onClick} className={cx('inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-medium ring-1 transition',
      tone === 'gold' ? 'bg-aurum/15 text-aurum ring-aurum/30 hover:bg-aurum/25' : 'bg-white/[0.05] text-ink-200 ring-white/10 hover:bg-white/10')}>
      {children}
    </button>
  )
}
