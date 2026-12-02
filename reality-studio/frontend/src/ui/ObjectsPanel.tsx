import { useState } from 'react'
import { forgetObject } from '../engine/commands/executor'
import { describeEffect, EFFECT_LABEL } from '../engine/effects'
import { useLive } from '../engine/live'
import { useScene, WORLD_ID, type SceneObject } from '../engine/scene'
import { studio } from '../engine/studio'
import { vision } from '../engine/vision'
import { Pause, Play, Reset, Target, Trash, X } from './icons'
import { cx, IconButton, Panel } from './primitives'

export function ObjectsPanel() {
  const order = useScene((s) => s.order)
  const objects = useScene((s) => s.objects)
  const selectedId = useScene((s) => s.selectedId)
  const list = order.map((id) => objects[id]).filter(Boolean)
  return (
    <Panel title="Objects" right={<span className="mono text-[11px] text-ink-500">{list.length}</span>} className="max-h-[46%] shrink-0">
      <div className="min-h-0 space-y-1.5 overflow-y-auto px-3 pb-3">
        {list.length === 0 && (
          <p className="px-1 pb-1 text-[12.5px] leading-relaxed text-ink-400">
            Click an object in the feed, point at it, or name it (“select the mug”). Selected objects are tracked and keep their effects as they move.
          </p>
        )}
        {list.map((o) => <ObjectRow key={o.id} o={o} selected={o.id === selectedId} />)}
      </div>
    </Panel>
  )
}

function ObjectRow({ o, selected }: { o: SceneObject; selected: boolean }) {
  const st = useLive((l) => {
    const x = l.objects.get(o.id)?.info
    return x ? `${x.state}|${x.conf.toFixed(2)}` : 'lost|0'
  }, 3)
  const [state, conf] = st.split('|')
  const isWorld = o.id === WORLD_ID
  const isPart = o.id.startsWith('part_')
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(o.name)
  const S = useScene.getState

  const commitName = () => {
    setEditing(false)
    const n = name.trim()
    if (n && n !== o.name) {
      S().checkpoint()
      S().renameObject(o.id, n)
      vision.rename(o.id, n)
    } else setName(o.name)
  }

  return (
    <div
      onClick={() => S().select(o.id, true)}
      className={cx('group cursor-pointer rounded-2xl p-2 ring-1 transition-colors',
        selected ? 'bg-aurum/[0.07] ring-aurum/30' : 'bg-white/[0.025] ring-white/[0.04] hover:bg-white/[0.05]')}
    >
      <div className="flex items-center gap-2.5">
        <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl bg-[repeating-conic-gradient(#1b1c21_0_25%,#141519_0_50%)] bg-[length:10px_10px] ring-1 ring-white/10">
          {o.thumbnail && <img src={o.thumbnail} alt="" className="h-full w-full object-contain" />}
          {isWorld && <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_25%,#c9b6ff_0,#6d5bd0_35%,#1b1640_80%)] opacity-80" />}
          <span className={cx('absolute bottom-1 right-1 h-2 w-2 rounded-full ring-2 ring-ink-900',
            isWorld ? 'bg-violet-glow' : state === 'tracking' ? 'bg-signal' : state === 'occluded' ? 'bg-aurum' : 'bg-alert')} />
        </div>
        <div className="min-w-0 flex-1">
          {editing ? (
            <input
              autoFocus
              value={name}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setName(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => { if (e.key === 'Enter') commitName(); if (e.key === 'Escape') { setName(o.name); setEditing(false) } }}
              className="w-full rounded bg-black/40 px-1 text-[13.5px] font-medium text-ink-100 outline-none ring-1 ring-aurum/40"
            />
          ) : (
            <div onDoubleClick={(e) => { e.stopPropagation(); setName(o.name); setEditing(true) }} className="truncate text-[13.5px] font-medium text-ink-100" title="Double-click to rename">
              {o.name}
            </div>
          )}
          <div className="mono text-[10.5px] text-ink-500">
            {isWorld ? `scene · ${o.effects.length} edit${o.effects.length === 1 ? '' : 's'}`
              : `${isPart ? 'you' : o.id.replace('obj_', '#')} · ${state === 'tracking' ? `tracking ${Math.round(+conf * 100)}%` : state}`}
            {o.paused ? ' · paused' : ''}
          </div>
        </div>
        <div className="flex opacity-60 transition-opacity group-hover:opacity-100" onClick={(e) => e.stopPropagation()}>
          <IconButton title={o.paused ? 'Resume effects' : 'Pause effects'} onClick={() => { S().checkpoint(); S().togglePause(o.id) }}>
            {o.paused ? <Play size={14} /> : <Pause size={14} />}
          </IconButton>
          {!isWorld && !isPart && <IconButton title="Re-select (click the object again)" onClick={() => studio.startReselect(o.id)}><Target size={14} /></IconButton>}
          <IconButton title="Clear effects" disabled={!o.effects.length} onClick={() => { S().checkpoint(); S().clearEffects(o.id) }}><Reset size={14} /></IconButton>
          <IconButton title="Stop tracking" tone="danger" onClick={() => forgetObject(o.id)}><Trash size={14} /></IconButton>
        </div>
      </div>
      {o.effects.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1 pl-[54px]">
          {o.effects.map((e) => (
            <span key={e.id} title={EFFECT_LABEL[e.kind]} className={cx('inline-flex items-center gap-1 rounded-full py-0.5 pl-2 pr-1 text-[11px] ring-1',
              (e.kind === 'generate' || e.kind === 'scene') && e.params.status === 'pending' ? 'animate-breathe bg-violet-glow/10 text-violet-glow ring-violet-glow/25'
                : (e.kind === 'generate' || e.kind === 'scene') && e.params.status === 'failed' ? 'bg-alert/10 text-alert ring-alert/25'
                : 'bg-white/[0.05] text-ink-200 ring-white/[0.07]')}>
              {describeEffect(e)}
              <button
                title="Remove effect"
                onClick={(ev) => { ev.stopPropagation(); S().checkpoint(); S().removeEffect(o.id, e.id) }}
                className="rounded-full p-0.5 text-ink-400 hover:bg-white/10 hover:text-ink-100"
              >
                <X size={10} />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
