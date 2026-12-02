/**
 * Command pipeline: instruction text -> (Claude tool calls | local parser) -> executor -> log + metrics.
 * The engine that produced the actions is always recorded and shown to the user (no silent fallbacks).
 */
import { describeEffect } from './effects'
import { execute } from './commands/executor'
import { parseCommand, replyFor } from './commands/parser'
import type { Action, ParseContext } from './commands/types'
import { pointedTarget } from './hands'
import { live } from './live'
import { metrics } from './metrics'
import { runtime } from './runtime'
import { useScene, type CommandEntry } from './scene'
import { useSettings } from './settings'

let busy: Promise<unknown> = Promise.resolve()

function context(): ParseContext {
  const sc = useScene.getState()
  return {
    objects: sc.order.map((id) => {
      const o = sc.objects[id]
      return { id, name: o.name, label: o.label, effects: o.effects.map((e) => e.kind) }
    }),
    detections: live.detections.map((d) => ({ id: d.id, label: d.label })),
    pointing: !!pointedTarget(),
    selectedId: sc.selectedId,
    lastRefId: sc.lastRefId,
  }
}

function claudeRequest(text: string, snapshot: string | null) {
  const sc = useScene.getState()
  const p = pointedTarget()
  const history = sc.log.slice(-6).flatMap((l) => [
    { role: 'user', text: l.text },
    ...(l.reply ? [{ role: 'assistant', text: `${l.reply}${l.actions?.length ? ` [${l.actions.map((a) => a.tool).join(', ')}]` : ''}` }] : []),
  ])
  return {
    instruction: text,
    history,
    objects: sc.order.map((id) => {
      const o = sc.objects[id]
      const lv = live.objects.get(id)
      return {
        id, name: o.name, detector_label: o.label, effects: o.effects.map(describeEffect),
        tracking: lv?.info.state ?? 'unknown',
        position: lv?.info.centroid?.map((v) => +v.toFixed(2)),
        depth_rank: lv?.info.depth ?? null,
        last_referenced: sc.lastRefId === id,
      }
    }),
    candidates: live.detections
      .filter((d) => !live.objects.size || ![...live.objects.values()].some((o) => o.info.bbox && iou(o.info.bbox, d.bbox) > 0.5))
      .map((d) => ({ id: d.id, label: d.label, score: +d.score.toFixed(2), position: [+((d.bbox[0] + d.bbox[2]) / 2).toFixed(2), +((d.bbox[1] + d.bbox[3]) / 2).toFixed(2)] })),
    selected: sc.selectedId,
    pointed: p ? { at: p.target.map((v) => +v.toFixed(3)), object: p.id } : null,
    canUndo: sc.past.length > 0,
    canRedo: sc.future.length > 0,
    backgroundReady: live.backgroundReady,
    ...(snapshot ? { snapshot } : {}),
  }
}

function iou(a: number[], b: number[]) {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]))
  const iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))
  const i = ix * iy
  const u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i
  return u > 0 ? i / u : 0
}

async function askClaude(text: string): Promise<{ actions: Action[]; reply: string } | { unavailable: string }> {
  const s = useSettings.getState()
  if (!s.useClaude) return { unavailable: 'disabled in settings' }
  if (live.health && !live.health.claude.available) return { unavailable: 'no ANTHROPIC_API_KEY on the backend' }
  const snapshot = s.allowSnapshots && live.health?.claude.snapshots ? await runtime.snapshotJpeg(512) : null
  try {
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), 15000)
    const r = await fetch('/api/agent', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(claudeRequest(text, snapshot)), signal: ctl.signal,
    })
    clearTimeout(timer)
    const j = await r.json().catch(() => ({}))
    if (!r.ok) return { unavailable: j.error ?? `HTTP ${r.status}` }
    return { actions: j.actions ?? [], reply: j.reply ?? '' }
  } catch (e) {
    return { unavailable: (e as Error).name === 'AbortError' ? 'timed out' : String(e) }
  }
}

export interface RunOptions { source: CommandEntry['source']; transcribeMs?: number }

/** Run a natural-language instruction. Commands are serialized so "it" references resolve in order. */
export function runCommand(text: string, opts: RunOptions): Promise<void> {
  const p = busy.then(() => runInner(text.trim(), opts)).catch((e) => console.error(e))
  busy = p
  return p
}

async function runInner(text: string, opts: RunOptions) {
  if (!text) return
  const sc = useScene.getState()
  const t0 = performance.now()
  const logId = sc.addLog({ text, source: opts.source, engine: 'none', reply: '', status: 'thinking' })
  live.applying++
  let engine: CommandEntry['engine'] = 'local'
  let actions: Action[]
  let reply: string
  let fallbackNote = ''
  let agentMs: number | null = null
  try {
    const claude = await askClaude(text)
    agentMs = Math.round(performance.now() - t0)
    if ('unavailable' in claude) {
      const local = parseCommand(text, context())
      actions = local.actions
      reply = local.reply
      if (useSettings.getState().useClaude) fallbackNote = `Claude unavailable (${claude.unavailable}) — used local parser`
    } else {
      engine = 'claude'
      actions = claude.actions
      reply = claude.reply
    }
  } finally {
    live.applying--
  }
  const tExec = performance.now()
  const res = await execute(actions)
  const executeMs = Math.round(performance.now() - tExec)
  const status: CommandEntry['status'] = !actions.length ? 'ignored' : res.applied ? 'done' : 'error'
  const finalReply = res.applied
    ? reply || replyFor(actions) || 'Done.'
    : res.errors[0] ?? (actions.length ? 'Nothing changed.' : reply || "I didn't catch an action in that.")
  const total = Math.round(performance.now() - t0)
  useScene.getState().patchLog(logId, {
    engine, actions, status, reply: finalReply + (fallbackNote ? ` · ${fallbackNote}` : ''), latencyMs: total,
  })
  const m = {
    t: Date.now(), text, source: opts.source, engine, tools: actions.map((a) => a.tool).join('|'),
    transcribeMs: opts.transcribeMs ?? null, agentMs, executeMs, effectMs: null as number | null, totalMs: total,
  }
  metrics.commands.push(m)
  if (res.applied) {
    runtime.markEffect(t0, (ms) => {
      m.effectMs = Math.round(ms)
      m.totalMs = Math.round(ms + (opts.transcribeMs ?? 0))
      useScene.getState().patchLog(logId, { effectLatencyMs: Math.round(ms) })
    })
  }
  speak(finalReply, status)
}

let speaking = 0
export function isSpeaking() {
  return speaking > 0 || (typeof speechSynthesis !== 'undefined' && speechSynthesis.speaking)
}

function speak(text: string, status: string) {
  if (!useSettings.getState().speakReplies || status === 'ignored' || typeof speechSynthesis === 'undefined') return
  const u = new SpeechSynthesisUtterance(text.split(' · ')[0])
  u.rate = 1.08
  u.pitch = 0.95
  speaking++
  live.mic.speaking = true
  const done = () => {
    speaking = Math.max(0, speaking - 1)
    // keep the echo-suppression window open briefly after the voice stops
    setTimeout(() => (live.mic.speaking = isSpeaking()), 600)
  }
  u.onend = done
  u.onerror = done
  speechSynthesis.speak(u)
}
