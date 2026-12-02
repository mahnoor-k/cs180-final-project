/**
 * Scene graph (reactive, zustand) + undo/redo.
 *
 * Only *user intent* lives here: which objects exist, their names and their effects. Per-frame tracking data
 * (masks, poses, confidences) lives in `live.ts` and is never put into React state.
 */
import { create } from 'zustand'
import { SLOT, type Effect, type EffectKind, type EffectParams, TRANSITION } from './effects'

/** Pseudo-object that owns generated scene edits (not tracked; rendered as full-frame layers). */
export const WORLD_ID = 'world'

export interface SceneObject {
  id: string // obj_N (matches the backend tracker id)
  name: string
  label: string
  effects: Effect[]
  paused: boolean
  createdAt: number
  thumbnail?: string
}

interface ObjSnap { name: string; effects: Effect[]; paused: boolean }
type Snapshot = Record<string, ObjSnap>

export interface CommandEntry {
  id: string
  text: string
  source: 'voice' | 'typed' | 'gesture' | 'ui'
  engine: 'claude' | 'local' | 'none'
  reply: string
  status: 'thinking' | 'done' | 'error' | 'ignored'
  latencyMs?: number
  effectLatencyMs?: number
  actions?: { tool: string; input: Record<string, unknown> }[]
  t: number
}

interface SceneState {
  objects: Record<string, SceneObject>
  order: string[]
  selectedId: string | null
  lastRefId: string | null
  past: Snapshot[]
  future: Snapshot[]
  log: CommandEntry[]
  selectFlash: { id: string; t: number } | null
  /** effects that were removed and are animating out (renderer only) */
  fading: Record<string, Effect[]>

  ensureObject: (id: string, label: string) => SceneObject
  removeObject: (id: string) => void
  renameObject: (id: string, name: string) => void
  setThumbnail: (id: string, url: string) => void
  select: (id: string | null, flash?: boolean) => void
  setRef: (id: string) => void
  togglePause: (id: string) => void

  checkpoint: () => void
  applyEffect: (id: string, kind: EffectKind, params: EffectParams) => Effect | null
  updateEffect: (id: string, effectId: string, params: Partial<EffectParams>, restart?: boolean) => void
  removeEffect: (id: string, kindOrId?: string) => boolean
  clearEffects: (id?: string) => void
  undo: (steps?: number) => number
  redo: (steps?: number) => number

  addLog: (e: Omit<CommandEntry, 'id' | 't'>) => string
  patchLog: (id: string, patch: Partial<CommandEntry>) => void
}

let effSeq = 1
const now = () => performance.now() / 1000

function snap(objects: Record<string, SceneObject>): Snapshot {
  const out: Snapshot = {}
  for (const [id, o] of Object.entries(objects)) out[id] = { name: o.name, effects: o.effects, paused: o.paused }
  return out
}

function uniqueName(objects: Record<string, SceneObject>, base: string): string {
  const names = new Set(Object.values(objects).map((o) => o.name))
  if (!names.has(base)) return base
  for (let i = 2; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`
}

function fadeOut(fading: Record<string, Effect[]>, id: string, effects: Effect[]): Record<string, Effect[]> {
  if (!effects.length) return fading
  const t = now()
  const keep = (fading[id] ?? []).filter((e) => t - (e.endingAt ?? 0) < 2)
  return { ...fading, [id]: [...keep, ...effects.map((e) => ({ ...e, endingAt: t }))] }
}

export const useScene = create<SceneState>((set, get) => ({
  objects: {},
  order: [],
  selectedId: null,
  lastRefId: null,
  past: [],
  future: [],
  log: [],
  selectFlash: null,
  fading: {},

  ensureObject: (id, label) => {
    const existing = get().objects[id]
    if (existing) return existing
    const o: SceneObject = {
      id, label, name: uniqueName(get().objects, label === 'object' ? 'object' : label), effects: [], paused: false,
      createdAt: Date.now(),
    }
    set((s) => ({ objects: { ...s.objects, [id]: o }, order: [...s.order, id] }))
    return o
  },
  removeObject: (id) =>
    set((s) => {
      const objects = { ...s.objects }
      delete objects[id]
      return {
        objects, order: s.order.filter((x) => x !== id),
        selectedId: s.selectedId === id ? null : s.selectedId,
        lastRefId: s.lastRefId === id ? null : s.lastRefId,
      }
    }),
  renameObject: (id, name) =>
    set((s) => (s.objects[id] ? { objects: { ...s.objects, [id]: { ...s.objects[id], name } } } : {})),
  setThumbnail: (id, url) =>
    set((s) => (s.objects[id] ? { objects: { ...s.objects, [id]: { ...s.objects[id], thumbnail: url } } } : {})),
  select: (id, flash = true) =>
    set({ selectedId: id, lastRefId: id ?? get().lastRefId, selectFlash: id && flash ? { id, t: now() } : get().selectFlash }),
  setRef: (id) => set({ lastRefId: id }),
  togglePause: (id) =>
    set((s) => (s.objects[id] ? { objects: { ...s.objects, [id]: { ...s.objects[id], paused: !s.objects[id].paused } } } : {})),

  checkpoint: () => set((s) => ({ past: [...s.past.slice(-60), snap(s.objects)], future: [] })),

  applyEffect: (id, kind, params) => {
    const o = get().objects[id]
    if (!o) return null
    // scene edits stack ("add a crown" then "make it night"); everything else replaces its slot
    const slot = kind === 'scene' ? `scene:${effSeq}` : SLOT[kind]
    const prev = o.effects.find((e) => SLOT[e.kind] === slot)
    const t = now()
    // continuing the same kind keeps the transition finished (e.g. gold -> silver morphs quickly)
    const startedAt = prev && prev.kind === kind && kind !== 'generate' ? t - TRANSITION.surface * 0.55 : t
    const e: Effect = { id: `fx${effSeq++}`, kind, params, startedAt }
    const replaced = o.effects.filter((x) => SLOT[x.kind] === slot)
    set((s) => ({
      objects: { ...s.objects, [id]: { ...o, paused: false, effects: [...o.effects.filter((x) => SLOT[x.kind] !== slot), e] } },
      fading: prev && prev.kind !== kind ? fadeOut(s.fading, id, replaced) : s.fading,
      lastRefId: id,
    }))
    return e
  },
  updateEffect: (id, effectId, params, restart = false) =>
    set((s) => {
      const o = s.objects[id]
      if (!o) return {}
      return {
        objects: {
          ...s.objects,
          [id]: {
            ...o,
            effects: o.effects.map((e) =>
              e.id === effectId ? { ...e, params: { ...e.params, ...params }, startedAt: restart ? now() : e.startedAt } : e),
          },
        },
      }
    }),
  removeEffect: (id, kindOrId) => {
    const o = get().objects[id]
    if (!o) return false
    const gone = o.effects.filter((e) => !kindOrId || e.id === kindOrId || e.kind === kindOrId || SLOT[e.kind] === kindOrId)
    if (!gone.length) return false
    set((s) => ({
      objects: { ...s.objects, [id]: { ...o, effects: o.effects.filter((e) => !gone.includes(e)) } },
      fading: fadeOut(s.fading, id, gone),
    }))
    return true
  },
  clearEffects: (id) =>
    set((s) => {
      const objects = { ...s.objects }
      let fading = s.fading
      for (const oid of id ? [id] : Object.keys(objects)) {
        fading = fadeOut(fading, oid, objects[oid].effects)
        objects[oid] = { ...objects[oid], effects: [] }
      }
      return { objects, fading }
    }),
  undo: (steps = 1) => {
    let n = 0
    for (; n < steps && get().past.length; n++) {
      set((s) => {
        const target = s.past[s.past.length - 1]
        return { ...restore(s, target), past: s.past.slice(0, -1), future: [...s.future, snap(s.objects)] }
      })
    }
    return n
  },
  redo: (steps = 1) => {
    let n = 0
    for (; n < steps && get().future.length; n++) {
      set((s) => {
        const target = s.future[s.future.length - 1]
        return { ...restore(s, target), future: s.future.slice(0, -1), past: [...s.past, snap(s.objects)] }
      })
    }
    return n
  },

  addLog: (e) => {
    const id = `c${effSeq++}`
    set((s) => ({ log: [...s.log.slice(-40), { ...e, id, t: Date.now() }] }))
    return id
  },
  patchLog: (id, patch) => set((s) => ({ log: s.log.map((l) => (l.id === id ? { ...l, ...patch } : l)) })),
}))

function restore(s: SceneState, target: Snapshot): Partial<SceneState> {
  const objects: Record<string, SceneObject> = {}
  let fading = s.fading
  for (const [id, o] of Object.entries(s.objects)) {
    const t = target[id]
    const effects = t ? t.effects : []
    const keepIds = new Set(effects.map((e) => e.id))
    fading = fadeOut(fading, id, o.effects.filter((e) => !keepIds.has(e.id)))
    // effects that come back via undo/redo re-play their transition
    const curIds = new Set(o.effects.map((e) => e.id))
    const t0 = now()
    objects[id] = {
      ...o,
      name: t?.name ?? o.name,
      paused: t?.paused ?? false,
      effects: effects.map((e) => (curIds.has(e.id) ? e : { ...e, startedAt: t0 })),
    }
  }
  return { objects, fading }
}

export const sceneNow = now
