/**
 * Executes tool calls (from Claude or the local parser) against the scene graph. One undo checkpoint per command.
 */
import type { EffectKind, EffectParams } from '../effects'
import { pointedTarget, hands } from '../hands'
import { bump, live } from '../live'
import { partFor, parts } from '../parts'
import { runtime } from '../runtime'
import { useScene, WORLD_ID } from '../scene'
import { sfx } from '../sounds'
import { vision } from '../vision'
import type { Action } from './types'

const MUTATING = new Set([
  'apply_color', 'apply_material', 'add_fire', 'add_glow', 'remove_object', 'restore_object', 'levitate_object',
  'resize_object', 'freeze_object', 'unfreeze_object', 'apply_stylization', 'make_transparent', 'generate_object_edit',
  'modify_effect', 'remove_effect', 'rename_object', 'reset_scene',
])

export interface ExecResult { applied: number; errors: string[]; touched: string[] }

const S = () => useScene.getState()

function handsPayload() {
  return hands.raw3d.length ? hands.raw3d : undefined
}

/** Resolve a target reference to tracked object ids, segmenting/finding on demand. */
export async function resolveTarget(t: string): Promise<{ ids: string[]; error?: string }> {
  const sc = S()
  const known = (id: string) => !!sc.objects[id] || live.objects.has(id)
  if (/^obj_\d+$/.test(t)) return known(t) ? { ids: [t] } : { ids: [], error: `${t} is no longer tracked` }
  if (/^det_\d+$/.test(t)) {
    const r = await vision.selectDetection(t)
    return r.ok ? { ids: [adopt(r.id, r.label)] } : { ids: [], error: r.error }
  }
  if (t === 'pointed') {
    const p = pointedTarget()
    if (p) {
      if (p.id && /^obj_/.test(p.id) && known(p.id)) return { ids: [p.id] }
      if (p.id && /^det_/.test(p.id)) return resolveTarget(p.id)
      const r = await vision.select(p.target, { hands: handsPayload() })
      return r.ok ? { ids: [adopt(r.id, r.label)] } : { ids: [], error: r.error ?? 'nothing there' }
    }
    t = 'selected'
  }
  if (t === 'it' || t === 'selected') {
    const id = (t === 'it' ? sc.lastRefId ?? sc.selectedId : sc.selectedId ?? sc.lastRefId)
    if (id && known(id)) return { ids: [id] }
    if (sc.order.length === 1) return { ids: [sc.order[0]] }
    return { ids: [], error: 'Point at an object or click it first' }
  }
  const part = partFor(t)
  if (part) {
    if (!(await parts.init())) return { ids: [], error: `person segmenter unavailable (${parts.error ?? 'load failed'})` }
    const id = await parts.ensure(part, runtime.source)
    if (!id) return { ids: [], error: part === 'person' ? "I can't see you in the frame" : `I can't see your ${part}` }
    S().ensureObject(id, part === 'person' ? 'You' : `Your ${part}`)
    return { ids: [id] }
  }
  if (t.startsWith('name:')) {
    const name = t.slice(5).trim().toLowerCase()
    if (name === '*' || name === 'everything') {
      const r = await vision.find('', true)
      return r.ok ? { ids: r.ids.map((id, i) => adopt(id, r.labels[i])) } : { ids: [], error: r.error }
    }
    const mine = sc.order.filter((id) => {
      const o = sc.objects[id]
      return o.name.toLowerCase().replace(/ \d+$/, '') === name || o.label.toLowerCase() === name
    })
    if (mine.length) return { ids: mine }
    const r = await vision.find(name, false)
    return r.ok ? { ids: r.ids.map((id, i) => adopt(id, r.labels[i])) } : { ids: [], error: r.error ?? `couldn't find ${name}` }
  }
  return { ids: [], error: `unknown target ${t}` }
}

function adopt(id: string, label: string): string {
  S().ensureObject(id, label || 'object')
  return id
}

async function resolveAll(input: Record<string, unknown>): Promise<{ ids: string[]; errors: string[] }> {
  const raw = (input.targets as string[] | undefined) ?? (input.target ? [input.target as string] : ['it'])
  const ids: string[] = []
  const errors: string[] = []
  for (const t of raw) {
    const r = await resolveTarget(String(t))
    ids.push(...r.ids)
    if (r.error) errors.push(r.error)
  }
  return { ids: [...new Set(ids)], errors }
}

function current(id: string, kind: EffectKind) {
  return S().objects[id]?.effects.find((e) => e.kind === kind)
}

const SOUND: Partial<Record<string, () => void>> = {
  apply_material: sfx.shimmer, apply_color: sfx.shimmer, add_fire: sfx.ignite, add_glow: sfx.zap,
  remove_object: () => sfx.whoosh(false), levitate_object: () => sfx.whoosh(true), resize_object: sfx.pop,
  freeze_object: sfx.freeze, make_transparent: sfx.shimmer, apply_stylization: sfx.pop, undo: sfx.rewind,
  reset_scene: sfx.rewind, generate_object_edit: sfx.shimmer,
}

export async function execute(actions: Action[]): Promise<ExecResult> {
  const res: ExecResult = { applied: 0, errors: [], touched: [] }
  if (!actions.length) return res
  live.applying++
  bump()
  try {
    let checkpointed = false
    const checkpoint = () => {
      if (!checkpointed) {
        S().checkpoint()
        checkpointed = true
      }
    }
    for (const a of actions) {
      const ok = await runOne(a, res, checkpoint)
      if (ok) {
        res.applied++
        SOUND[a.tool]?.()
      }
    }
    if (res.touched.length) S().setRef(res.touched[res.touched.length - 1])
  } finally {
    live.applying--
    bump()
  }
  return res
}

async function runOne(a: Action, res: ExecResult, checkpoint: () => void): Promise<boolean> {
  const i = a.input ?? {}
  const sc = S()
  switch (a.tool) {
    case 'undo': {
      const steps = i.steps === 'all' ? 1e9 : Math.max(1, parseInt(String(i.steps ?? '1')) || 1)
      return sc.undo(steps) > 0 || (res.errors.push('Nothing to undo'), false)
    }
    case 'redo':
      return sc.redo(1) > 0 || (res.errors.push('Nothing to redo'), false)
    case 'reset_scene':
      checkpoint()
      sc.clearEffects()
      return true
    case 'select_object': {
      const { ids, errors } = await resolveAll(i)
      res.errors.push(...errors)
      if (!ids.length) return false
      S().select(ids[0])
      res.touched.push(ids[0])
      return true
    }
    case 'select_objects_by_name': {
      const r = await vision.find(String(i.name ?? ''), !!i.all)
      if (!r.ok) {
        res.errors.push(r.error ?? 'not found')
        return false
      }
      r.ids.forEach((id, k) => adopt(id, r.labels[k]))
      S().select(r.ids[0])
      res.touched.push(...r.ids)
      return true
    }
    case 'edit_scene': {
      const prompt = String(i.prompt ?? '').trim().slice(0, 300)
      if (!prompt) {
        res.errors.push('What should I change?')
        return false
      }
      checkpoint()
      return startSceneEdit(prompt, i.anchor === 'person' ? 'person' : 'room', res)
    }
    case 'rename_object': {
      const { ids, errors } = await resolveAll({ target: i.target })
      res.errors.push(...errors)
      if (!ids.length) return false
      checkpoint()
      S().renameObject(ids[0], String(i.name).slice(0, 40))
      vision.rename(ids[0], String(i.name))
      return true
    }
  }
  if (!MUTATING.has(a.tool)) {
    res.errors.push(`unknown tool ${a.tool}`)
    return false
  }
  const { ids, errors } = await resolveAll(i)
  res.errors.push(...errors)
  if (!ids.length) return false
  checkpoint()
  let any = false
  for (const id of ids) {
    if (applyTool(a.tool, id, i, res)) {
      any = true
      res.touched.push(id)
    }
  }
  return any
}

function applyTool(tool: string, id: string, i: Record<string, unknown>, res: ExecResult): boolean {
  const sc = S()
  const put = (kind: EffectKind, params: EffectParams) => !!sc.applyEffect(id, kind, params)
  const num = (v: unknown, d: number, lo: number, hi: number) => {
    const n = typeof v === 'number' ? v : parseFloat(String(v))
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d
  }
  switch (tool) {
    case 'apply_color':
      return put('color', { color: String(i.color ?? 'red'), saturation: num(i.saturation, 1, 0, 2) })
    case 'apply_material':
      return put('material', { material: (i.material as EffectParams['material']) ?? 'gold', tint: (i.tint as string) ?? null })
    case 'add_fire':
      return put('fire', { intensity: num(i.intensity, 1, 0.2, 2), color: String(i.color ?? 'natural'), smoke: !!i.smoke })
    case 'add_glow':
      return put('glow', { style: (i.style as EffectParams['style']) ?? 'glow', color: String(i.color ?? '#ffd27a'), intensity: num(i.intensity, 1, 0.2, 2) })
    case 'remove_object':
      return put('remove', {})
    case 'restore_object':
      return sc.removeEffect(id, 'remove')
    case 'levitate_object': {
      const cur = current(id, 'levitate')?.params.height ?? 0
      const h = num(i.height, 0.4, -2, 3)
      const target = Math.min(1.5, Math.max(0, i.relative ? cur + h : h))
      if (target < 0.02) return sc.removeEffect(id, 'levitate')
      const e = current(id, 'levitate')
      if (e) {
        sc.updateEffect(id, e.id, { height: target, amount: cur })
        return true
      }
      return put('levitate', { height: target, amount: 0 })
    }
    case 'resize_object': {
      const cur = current(id, 'resize')?.params.scale ?? 1
      const s = num(i.scale, 1.5, 0.15, 4)
      const target = Math.min(4, Math.max(0.15, i.relative === false ? s : cur * s))
      if (Math.abs(target - 1) < 0.03) return sc.removeEffect(id, 'resize')
      const e = current(id, 'resize')
      if (e) {
        sc.updateEffect(id, e.id, { scale: target, amount: cur }, true)
        return true
      }
      return put('resize', { scale: target, amount: 1 })
    }
    case 'freeze_object': {
      const e = sc.applyEffect(id, 'freeze', { frozenAt: Date.now() })
      if (!e) return false
      if (!runtime.captureFreeze(id, e.id)) {
        res.errors.push('could not capture a frozen copy')
      }
      return true
    }
    case 'unfreeze_object':
      return sc.removeEffect(id, 'freeze')
    case 'apply_stylization':
      return put('stylize', { style: (i.style as EffectParams['style']) ?? 'cartoon' })
    case 'make_transparent':
      return put('glass', { tint: (i.tint as string) ?? '#dfefff', amount: num(i.clarity, 0.85, 0, 1) })
    case 'generate_object_edit':
      return startGeneration(id, String(i.prompt ?? '').slice(0, 200), res)
    case 'modify_effect': {
      const kind = String(i.effect) as EffectKind
      const e = current(id, kind)
      const params = (i.params ?? {}) as EffectParams
      if (!e) {
        // modifying something that isn't there yet: apply it
        return put(kind, params)
      }
      sc.updateEffect(id, e.id, params, kind === 'resize' || kind === 'levitate')
      return true
    }
    case 'remove_effect': {
      const eff = String(i.effect ?? 'all')
      if (eff === 'all') {
        const had = (sc.objects[id]?.effects.length ?? 0) > 0
        sc.clearEffects(id)
        return had
      }
      return sc.removeEffect(id, eff)
    }
  }
  return false
}

const GEN_OFF = 'Generative edits need GEMINI_API_KEY in backend/.env'

async function apiError(r: Response): Promise<string> {
  const j = await r.json().catch(() => null)
  return String(j?.detail ?? j?.error ?? `HTTP ${r.status}`).slice(0, 160)
}

/** Grayscale PNG (base64) of the person matte at w×h: pixels the model must leave alone in room edits. */
async function personKeep(w: number, h: number): Promise<string | undefined> {
  const ps = live.person
  if (!ps) return undefined
  const small = new OffscreenCanvas(ps.w, ps.h)
  const img = new ImageData(ps.w, ps.h)
  for (let k = 0; k < ps.mask.length; k++) {
    const v = ps.mask[k]
    img.data.set([v, v, v, 255], k * 4)
  }
  small.getContext('2d')!.putImageData(img, 0, 0)
  const cv = new OffscreenCanvas(w, h)
  const ctx = cv.getContext('2d')!
  ctx.filter = 'blur(3px)'
  ctx.drawImage(small, 0, 0, w, h)
  const blob = await cv.convertToBlob({ type: 'image/png' })
  const buf = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  for (let k = 0; k < buf.length; k += 0x8000) bin += String.fromCharCode(...buf.subarray(k, k + 0x8000))
  return btoa(bin)
}

/** Generative edit of the whole frame ("put a crown on me", "turn the wall into a starry sky"): Gemini edits one
 * snapshot once; only the changed pixels become a layer that stays pinned to the room or follows your head. */
function startSceneEdit(prompt: string, anchor: 'room' | 'person', res: ExecResult): boolean {
  if (!live.health?.genedit?.available) {
    res.errors.push(GEN_OFF)
    return false
  }
  const sc = S()
  sc.ensureObject(WORLD_ID, 'Scene')
  const anchorBox = live.person?.head ?? undefined
  const e = S().applyEffect(WORLD_ID, 'scene', { prompt, status: 'pending', anchor: anchorBox || anchor === 'room' ? anchor : 'room', anchorBox })
  if (!e) return false
  res.touched.push(WORLD_ID)
  void (async () => {
    try {
      await parts.init()
      const cap = await runtime.captureFrame(1024)
      if (!cap) throw new Error('camera not ready')
      const keep = anchor === 'room' ? await personKeep(cap.w, cap.h) : undefined
      const r = await fetch('/api/edit', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ image: cap.image, prompt, keep }),
      })
      if (!r.ok) throw new Error(await apiError(r))
      const j = await r.json()
      if (!j.changed || j.changed < 0.0005) throw new Error('the model returned no visible change')
      const ok = await runtime.setSprite(e.id, j.image, [0, 0, 1, 1])
      S().updateEffect(WORLD_ID, e.id, { status: ok ? 'ready' : 'failed', error: ok ? undefined : 'out of layers' }, true)
      sfx.shimmer()
      console.info(`[scene] ${prompt}: ${j.latency_ms} ms, ${(j.changed * 100).toFixed(1)}% changed`)
    } catch (err) {
      S().updateEffect(WORLD_ID, e.id, { status: 'failed', error: String((err as Error).message ?? err) }, true)
    }
  })()
  return true
}

function startGeneration(id: string, prompt: string, res: ExecResult): boolean {
  if (!live.health?.genedit?.available) {
    res.errors.push(GEN_OFF)
    return false
  }
  const e = S().applyEffect(id, 'generate', { prompt, status: 'pending' })
  if (!e) return false
  void (async () => {
    try {
      const cap = await runtime.captureObject(id)
      if (!cap) throw new Error('object not visible')
      const t0 = performance.now()
      const r = await fetch('/api/generate', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ image: cap.image, prompt, label: S().objects[id]?.name ?? 'object' }),
      })
      if (!r.ok) throw new Error(await apiError(r))
      const j = await r.json()
      const ok = await runtime.setSprite(e.id, j.image, cap.box)
      const pose = live.objects.get(id)?.info.pose
      S().updateEffect(id, e.id, {
        status: ok ? 'ready' : 'failed', spriteBox: cap.box, spritePose: pose,
        error: ok ? undefined : 'sprite upload failed',
      }, true)
      console.info(`[gen] ${prompt}: ${Math.round(performance.now() - t0)} ms`)
    } catch (err) {
      S().updateEffect(id, e.id, { status: 'failed', error: String((err as Error).message ?? err) })
    }
  })()
  return true
}

/** Remove tracking for an object entirely (UI action). */
export function forgetObject(id: string) {
  vision.removeObject(id)
  S().removeObject(id)
}
