/** Performance + evaluation measurements, exportable as CSV. */
import { live } from './live'

export interface Sample {
  t: number
  renderFps: number; cameraFps: number; tracksFps: number; handsFps: number
  rttMs: number; trackMs: number; segMs: number; depthMs: number; detectMs: number; renderMs: number
  objects: number; meanTiou: number; meanConf: number; stability: number
}
export interface CommandMetric {
  t: number; text: string; source: string; engine: string; tools: string
  transcribeMs: number | null; agentMs: number | null; executeMs: number | null; effectMs: number | null; totalMs: number | null
}
export interface RecoveryEvent { t: number; id: string; from: string; durationMs: number }
export interface Annotation { t: number; id: string; frameId: number; iou: number; maskPx: number; gtPx: number }

export const metrics = {
  samples: [] as Sample[],
  commands: [] as CommandMetric[],
  recoveries: [] as RecoveryEvent[],
  annotations: [] as Annotation[],
  renderMs: 0,
  stability: 0,
  private_lost: new Map<string, { t: number; from: string }>(),
}

/** Called once per tracks message to detect occlusion/loss → recovery transitions. */
export function observeStates() {
  const now = performance.now()
  for (const [id, o] of live.objects) {
    const st = o.info.state
    const lost = metrics.private_lost.get(id)
    if (st !== 'tracking' && !lost) metrics.private_lost.set(id, { t: now, from: st })
    if (st === 'tracking' && lost) {
      metrics.recoveries.push({ t: Date.now(), id, from: lost.from, durationMs: Math.round(now - lost.t) })
      metrics.private_lost.delete(id)
    }
  }
}

export function sample(renderFps: number) {
  const objs = [...live.objects.values()]
  const tm = live.timings
  const mean = (f: (o: (typeof objs)[number]) => number) => (objs.length ? objs.reduce((a, o) => a + f(o), 0) / objs.length : 0)
  metrics.samples.push({
    t: Date.now(), renderFps, cameraFps: live.fps.camera, tracksFps: live.fps.tracks, handsFps: live.fps.hands,
    rttMs: Math.round(live.rttMs), trackMs: tm.track_ms ?? tm.step_ms ?? 0, segMs: tm.sam_ms ?? tm.reseg_ms ?? tm.select_ms ?? 0,
    depthMs: tm.depth_ms ?? 0, detectMs: tm.detect_ms ?? 0, renderMs: +metrics.renderMs.toFixed(2),
    objects: objs.length, meanTiou: +mean((o) => o.info.tiou).toFixed(4), meanConf: +mean((o) => o.info.conf).toFixed(4),
    stability: +metrics.stability.toFixed(4),
  })
  if (metrics.samples.length > 3600) metrics.samples.shift()
}

function csv(rows: object[]): string {
  if (!rows.length) return ''
  const keys = Object.keys(rows[0])
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return [keys.join(','), ...rows.map((r) => keys.map((k) => esc((r as Record<string, unknown>)[k])).join(','))].join('\n')
}

export function download(name: string, data: Blob | string, type = 'text/csv') {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

export function exportCsv(kind: 'performance' | 'commands' | 'recoveries' | 'annotations') {
  const rows = { performance: metrics.samples, commands: metrics.commands, recoveries: metrics.recoveries, annotations: metrics.annotations }[kind]
  download(`reality-studio-${kind}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`, csv(rows))
}

export function summary() {
  const s = metrics.samples.slice(-30)
  const avg = (k: keyof Sample) => (s.length ? s.reduce((a, x) => a + (x[k] as number), 0) / s.length : 0)
  const c = metrics.commands.filter((x) => x.totalMs !== null)
  const med = (arr: number[]) => (arr.length ? [...arr].sort((a, b) => a - b)[Math.floor(arr.length / 2)] : null)
  return {
    renderFps: avg('renderFps'), tracksFps: avg('tracksFps'), rttMs: avg('rttMs'), meanTiou: avg('meanTiou'),
    stability: avg('stability'),
    medianAgentMs: med(c.map((x) => x.agentMs ?? 0).filter(Boolean)),
    medianTotalMs: med(c.map((x) => x.totalMs ?? 0).filter(Boolean)),
    recoveries: metrics.recoveries.length,
    medianRecoveryMs: med(metrics.recoveries.map((r) => r.durationMs)),
    meanAnnotIou: metrics.annotations.length ? metrics.annotations.reduce((a, x) => a + x.iou, 0) / metrics.annotations.length : null,
  }
}
