import { useEffect, useState } from 'react'
import { useLive } from './engine/live'
import { recorder } from './engine/recorder'
import { useScene } from './engine/scene'
import { useSettings } from './engine/settings'
import { studio } from './engine/studio'
import { voice } from './engine/voice'
import { DevPanel } from './ui/DevPanel'
import { Expand, Gauge, ImageIcon, Record, Settings as Gear, Split, Stop } from './ui/icons'
import { ObjectsPanel } from './ui/ObjectsPanel'
import { cx, IconButton } from './ui/primitives'
import { SettingsSheet } from './ui/SettingsSheet'
import { Stage } from './ui/Stage'
import { VoicePanel } from './ui/VoicePanel'

export default function App() {
  const [presentation, setPresentation] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const devMode = useSettings((s) => s.devMode)
  const set = useSettings((s) => s.set)

  useEffect(() => {
    const typing = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
    }
    const down = (e: KeyboardEvent) => {
      if (typing(e)) return
      const mod = e.metaKey || e.ctrlKey
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault()
        if (useSettings.getState().voiceMode === 'push') voice.pushDown()
        else voice.toggle()
      } else if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        void studio.command(e.shiftKey ? 'redo' : 'undo', 'ui')
      } else if (!mod && e.key.toLowerCase() === 'p') {
        setPresentation((p) => !p)
      } else if (!mod && e.key.toLowerCase() === 'd') {
        set({ devMode: !useSettings.getState().devMode })
      } else if (!mod && e.key.toLowerCase() === 'r' && e.shiftKey) {
        recorder.toggle()
      } else if (e.key === 'Escape') {
        if (studio.ui.annotating) studio.cancelAnnotation()
        else if (studio.ui.reselectId) studio.startReselect(null)
        else if (useScene.getState().selectedId) useScene.getState().select(null)
        setSettingsOpen(false)
      }
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space' && useSettings.getState().voiceMode === 'push') voice.pushUp()
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [set])

  // Presentation mode goes fullscreen; leaving fullscreen (Esc) leaves presentation mode.
  useEffect(() => {
    if (presentation && !document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {})
    if (!presentation && document.fullscreenElement) void document.exitFullscreen().catch(() => {})
  }, [presentation])
  useEffect(() => {
    const onFs = () => { if (!document.fullscreenElement) setPresentation(false) }
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-ink-950 text-ink-100">
      {!presentation && <Header onSettings={() => setSettingsOpen(true)} onPresent={() => setPresentation(true)} />}
      <main className={cx('flex min-h-0 flex-1', presentation ? 'p-0' : 'gap-3 px-3 pb-3')}>
        <div className="relative min-w-0 flex-1">
          <Stage presentation={presentation} />
          {presentation && (
            <button onClick={() => setPresentation(false)} className="absolute bottom-4 right-4 rounded-full bg-black/40 px-3 py-1 text-[11px] text-white/40 opacity-0 transition hover:opacity-100">
              Exit (Esc)
            </button>
          )}
        </div>
        {!presentation && devMode && <DevPanel onClose={() => set({ devMode: false })} />}
        {!presentation && (
          <aside className="flex w-[360px] shrink-0 flex-col gap-3 animate-fade-in max-lg:hidden">
            <ObjectsPanel />
            <VoicePanel />
          </aside>
        )}
      </main>
      <SettingsSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  )
}

function Header({ onSettings, onPresent }: { onSettings: () => void; onPresent: () => void }) {
  const rec = useLive(() => ({ ...recorder.state }), 4)
  const devMode = useSettings((s) => s.devMode)
  const set = useSettings((s) => s.set)
  const [, tick] = useState(0)
  useEffect(() => {
    if (!rec.recording) return
    const id = setInterval(() => tick((x) => x + 1), 500)
    return () => clearInterval(id)
  }, [rec.recording])
  const secs = rec.recording ? Math.floor((Date.now() - rec.startedAt) / 1000) : 0

  return (
    <header className="flex h-14 shrink-0 items-center justify-between px-5">
      <div className="flex items-center gap-2.5">
        <span className="h-2.5 w-2.5 rounded-full bg-gradient-to-b from-[#ffe6a8] to-[#c8913f] shadow-[0_0_14px_rgba(242,200,121,.7)]" />
        <span className="text-[13px] font-semibold tracking-[0.26em] text-ink-100">REALITY STUDIO</span>
      </div>
      <div className="flex items-center gap-1">
        <button
          onClick={() => recorder.toggle()}
          title="Record the edited feed with microphone audio (⇧R)"
          className={cx('mr-1 inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[12px] font-medium ring-1 transition',
            rec.recording ? 'bg-alert/15 text-alert ring-alert/40' : 'bg-white/[0.04] text-ink-200 ring-white/10 hover:bg-white/[0.08]')}
        >
          {rec.recording ? <Stop size={13} /> : <Record size={13} />}
          {rec.recording ? <span className="mono">{fmt(secs)}</span> : 'Record'}
        </button>
        <IconButton title="Screenshot" onClick={() => recorder.screenshot()}><ImageIcon size={16} /></IconButton>
        <IconButton title="Before / after" onClick={() => recorder.beforeAfter(studio.renderer?.source ?? null)}><Split size={16} /></IconButton>
        <IconButton title="Developer & evaluation (D)" active={devMode} onClick={() => set({ devMode: !devMode })}><Gauge size={16} /></IconButton>
        <IconButton title="Presentation mode (P)" onClick={onPresent}><Expand size={16} /></IconButton>
        <IconButton title="Settings" onClick={onSettings}><Gear size={16} /></IconButton>
      </div>
      {rec.error && <div className="absolute right-5 top-14 text-[11.5px] text-alert">{rec.error}</div>}
    </header>
  )
}

function fmt(s: number) {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
