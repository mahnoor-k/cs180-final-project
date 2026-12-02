import { useEffect, useRef, useState } from 'react'
import { useLive } from '../engine/live'
import { useScene, type CommandEntry } from '../engine/scene'
import { useSettings, type VoiceMode } from '../engine/settings'
import { studio } from '../engine/studio'
import { voice } from '../engine/voice'
import { Mic, MicOff, Redo, Reset, Send, Undo } from './icons'
import { cx, IconButton, Panel, Segmented } from './primitives'

const EXAMPLES = [
  'Turn this into gold', 'Make the mug float', 'Set the apple on fire', 'Make the banana twice as large',
  'Make it glow purple', 'Turn that into glass', 'Freeze this in time', 'Make this a cartoon',
  'Make everything except the laptop disappear', 'Undo everything',
]

export function VoicePanel() {
  const mic = useLive((l) => ({ ...l.mic }), 12)
  const mode = useSettings((s) => s.voiceMode)
  const wake = useSettings((s) => s.wakeWord)
  const set = useSettings((s) => s.set)
  const log = useScene((s) => s.log)
  const canUndo = useScene((s) => s.past.length > 0)
  const canRedo = useScene((s) => s.future.length > 0)
  const [text, setText] = useState('')
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
  }, [log.length, log[log.length - 1]?.status])

  const changeMode = (m: VoiceMode) => {
    const was = mic.listening
    voice.stop()
    set({ voiceMode: m })
    if (was && m !== 'push') setTimeout(() => voice.start(), 50)
  }

  const submit = () => {
    const t = text.trim()
    if (!t) return
    setText('')
    void studio.command(t, 'typed')
  }

  const micProps = mode === 'push'
    ? {
        onPointerDown: (e: React.PointerEvent) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); voice.pushDown() },
        onPointerUp: () => voice.pushUp(),
        onPointerCancel: () => voice.pushUp(),
      }
    : { onClick: () => voice.toggle() }

  return (
    <Panel
      title="Voice"
      className="min-h-0 flex-1"
      right={
        <>
          <IconButton title="Undo (⌘Z)" disabled={!canUndo} onClick={() => void studio.command('undo', 'ui')}><Undo size={15} /></IconButton>
          <IconButton title="Redo (⇧⌘Z)" disabled={!canRedo} onClick={() => void studio.command('redo', 'ui')}><Redo size={15} /></IconButton>
          <IconButton title="Reset reality" onClick={() => void studio.command('reset reality', 'ui')}><Reset size={15} /></IconButton>
        </>
      }
    >
      <div className="flex items-center gap-3 px-4 pb-3">
        <button
          {...micProps}
          title={mode === 'push' ? 'Hold to talk (or hold Space)' : 'Toggle listening'}
          className={cx(
            'relative flex h-12 w-12 shrink-0 select-none items-center justify-center rounded-full transition-all duration-200 active:scale-95',
            mic.listening ? 'bg-alert text-white' : 'bg-white/[0.07] text-ink-200 ring-1 ring-white/10 hover:bg-white/10',
          )}
          style={mic.listening ? { boxShadow: `0 0 0 ${3 + mic.level * 14}px rgba(255,122,107,.18)` } : undefined}
        >
          {mic.supported || mic.engine !== 'none' ? <Mic size={20} /> : <MicOff size={20} />}
        </button>
        <div className="min-w-0 flex-1">
          <Segmented<VoiceMode>
            size="sm"
            value={mode}
            onChange={changeMode}
            options={[{ value: 'push', label: 'Push' }, { value: 'continuous', label: 'Always on' }, { value: 'wake', label: `“${titleCase(wake)}”` }]}
          />
          <div className="mt-1.5 truncate text-[11.5px] text-ink-400">
            {mic.error ? <span className="text-aurum">{mic.error}</span>
              : mic.listening ? (mode === 'wake' ? `Say “${titleCase(wake)}, …”` : 'Listening for commands')
              : mode === 'push' ? 'Hold the mic or Space to speak' : 'Mic is off'}
            <span className="mono ml-1.5 text-ink-500">{mic.engine === 'whisper' ? 'whisper' : mic.engine === 'webspeech' ? 'web speech' : ''}</span>
          </div>
        </div>
      </div>

      <div className="mx-4 mb-2 min-h-[40px] rounded-xl bg-black/25 px-3 py-2 ring-1 ring-white/[0.04]">
        {mic.interim
          ? <p className="text-[14px] leading-snug text-ink-100 animate-fade-in">{mic.interim}<span className="ml-0.5 inline-block h-3.5 w-[2px] translate-y-0.5 animate-breathe bg-aurum" /></p>
          : <p className="text-[13px] text-ink-500">{mic.listening ? '…' : 'Live transcript appears here'}</p>}
      </div>

      <div ref={listRef} className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-4 py-1">
        {log.length === 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {EXAMPLES.map((e) => (
              <button key={e} onClick={() => setText(e)} className="rounded-full bg-white/[0.04] px-2.5 py-1 text-[11.5px] text-ink-300 ring-1 ring-white/[0.06] transition hover:bg-white/[0.08] hover:text-ink-100">
                {e}
              </button>
            ))}
          </div>
        )}
        {log.slice(-25).map((c) => <LogRow key={c.id} c={c} />)}
      </div>

      <form className="m-3 mt-2 flex items-center gap-2 rounded-xl bg-black/30 p-1 pl-3 ring-1 ring-white/[0.06] focus-within:ring-aurum/40" onSubmit={(e) => { e.preventDefault(); submit() }}>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Type a command…"
          className="min-w-0 flex-1 bg-transparent text-[13.5px] text-ink-100 outline-none placeholder:text-ink-500"
        />
        <button type="submit" disabled={!text.trim()} className="flex h-8 w-8 items-center justify-center rounded-lg bg-aurum text-ink-950 transition disabled:bg-white/5 disabled:text-ink-500">
          <Send size={15} />
        </button>
      </form>
    </Panel>
  )
}

function LogRow({ c }: { c: CommandEntry }) {
  const [main, note] = c.reply.split(' · ')
  return (
    <div className="rounded-xl px-2.5 py-2 transition-colors animate-rise hover:bg-white/[0.03]">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[13px] leading-snug text-ink-100">{c.text}</p>
        <span className={cx('mono mt-0.5 shrink-0 rounded px-1 text-[9.5px] uppercase tracking-wider',
          c.engine === 'claude' ? 'bg-violet-glow/15 text-violet-glow' : c.engine === 'local' ? 'bg-white/[0.06] text-ink-300' : 'text-ink-500')}>
          {c.status === 'thinking' ? '…' : c.engine === 'claude' ? 'Claude' : c.engine === 'local' ? 'Local' : ''}
        </span>
      </div>
      {c.status === 'thinking'
        ? <p className="mt-0.5 text-[12px] text-ink-400 animate-breathe">Thinking…</p>
        : (
          <p className={cx('mt-0.5 text-[12px]', c.status === 'error' ? 'text-alert/90' : c.status === 'ignored' ? 'text-ink-400' : 'text-aurum/90')}>
            {main}
            {c.latencyMs !== undefined && <span className="mono ml-2 text-[10.5px] text-ink-500">{c.latencyMs} ms{c.effectLatencyMs ? ` · fx ${c.effectLatencyMs} ms` : ''}</span>}
          </p>
        )}
      {note && <p className="mt-0.5 text-[11px] leading-snug text-ink-500">{note}</p>}
    </div>
  )
}

function titleCase(s: string) {
  return s.replace(/\b\w/g, (c) => c.toUpperCase())
}
