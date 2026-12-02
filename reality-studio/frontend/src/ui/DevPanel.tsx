import { useLive } from '../engine/live'
import { exportCsv, metrics, summary } from '../engine/metrics'
import { useSettings, type DevView, type TrackingMode } from '../engine/settings'
import { studio } from '../engine/studio'
import { Download, X } from './icons'
import { cx, IconButton, Panel, Select, Toggle } from './primitives'
import { Btn } from './SettingsSheet'

const VIEWS: { value: DevView; label: string }[] = [
  { value: 'final', label: 'Final composite' },
  { value: 'source', label: 'Camera (no effects)' },
  { value: 'masks', label: 'Refined masks' },
  { value: 'depth', label: 'Depth (Depth Anything V2)' },
  { value: 'normals', label: 'Surface normals' },
  { value: 'background', label: 'Background model' },
  { value: 'hands', label: 'Hand matte' },
  { value: 'stages', label: 'Compositing stages (2×2)' },
]

const MODES: { value: TrackingMode; label: string }[] = [
  { value: 'flow+sam', label: 'Flow propagation + SAM re-seg (default)' },
  { value: 'flow', label: 'Optical flow only (no re-seg)' },
  { value: 'perframe', label: 'Independent per-frame SAM' },
  { value: 'sam2mem', label: 'SAM 2 memory (CUDA)' },
]

export function DevPanel({ onClose }: { onClose: () => void }) {
  const s = useSettings()
  const m = useLive((l) => ({
    fps: { ...l.fps }, rtt: l.rttMs, timings: { ...l.timings }, imgs: { ...l.debugImages },
    objs: [...l.objects.values()].map((o) => o.info), renderMs: metrics.renderMs, stab: metrics.stability,
  }), 3)
  const sum = useLive(() => summary(), 1)
  const ann = useLive(() => ({ on: studio.ui.annotating, n: studio.ui.annotation.length, done: metrics.annotations.length }), 6)
  const cmp = s.compare
  const setCmp = (k: keyof typeof cmp, v: boolean) => s.set({ compare: { ...cmp, [k]: v } })

  return (
    <Panel
      title="Developer & evaluation"
      className="w-[340px] shrink-0 animate-fade-in"
      right={<IconButton onClick={onClose} title="Close"><X size={14} /></IconButton>}
    >
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pb-4 text-[12px]">
        <Block title="View">
          <Select value={s.devView} onChange={(v) => s.set({ devView: v })} options={VIEWS} className="w-full" />
          <Toggle on={s.splitView} onChange={(v) => s.set({ splitView: v })} label="Split: original | edited" />
        </Block>

        <Block title="Tracking method">
          <Select value={s.trackingMode} onChange={(v) => s.set({ trackingMode: v })} options={MODES} className="w-full" />
        </Block>

        <Block title="Ablations">
          <Toggle on={cmp.naiveColor} onChange={(v) => setCmp('naiveColor', v)} label="Naive color overlay" hint="vs. luminance-preserving recolor" />
          <Toggle on={cmp.flatMetal} onChange={(v) => setCmp('flatMetal', v)} label="Flat metallic tint" hint="vs. normal-mapped environment reflections" />
          <Toggle on={cmp.noDepth} onChange={(v) => setCmp('noDepth', v)} label="Gradient normals only" hint="disable depth-derived normals" />
          <Toggle on={cmp.hardMask} onChange={(v) => setCmp('hardMask', v)} label="Hard mask edges" hint="vs. refined + feathered" />
          <Toggle on={cmp.naiveRemoval} onChange={(v) => setCmp('naiveRemoval', v)} label="Naive removal (blur fill)" hint="vs. background-aware removal" />
        </Block>

        <Block title="Performance">
          <Grid rows={[
            ['render fps', m.fps.render], ['camera fps', m.fps.camera], ['tracks fps', m.fps.tracks], ['hands fps', m.fps.hands],
            ['ws rtt ms', Math.round(m.rtt)], ['gpu render ms', m.renderMs.toFixed(1)], ['stability', m.stab.toFixed(3)],
            ...Object.entries(m.timings).map(([k, v]) => [`${k} ms`, typeof v === 'number' ? v.toFixed(1) : v] as [string, string | number]),
          ]} />
        </Block>

        <Block title="Session summary">
          <Grid rows={[
            ['mean temporal IoU', sum.meanTiou.toFixed(3)], ['median Claude ms', sum.medianAgentMs ?? '—'], ['median cmd→fx ms', sum.medianTotalMs ?? '—'],
            ['recoveries', sum.recoveries], ['median recovery ms', sum.medianRecoveryMs ? Math.round(sum.medianRecoveryMs) : '—'],
            ['annotated IoU', sum.meanAnnotIou !== null ? sum.meanAnnotIou.toFixed(3) : '—'],
          ]} />
        </Block>

        {m.objs.length > 0 && (
          <Block title="Tracks">
            <table className="mono w-full text-[10.5px]">
              <thead className="text-ink-500"><tr><td>id</td><td>state</td><td>conf</td><td>tIoU</td><td>inl</td><td>z</td><td>reseg</td></tr></thead>
              <tbody className="text-ink-200">
                {m.objs.map((o) => (
                  <tr key={o.id}>
                    <td>{o.id.replace('obj_', '#')}</td>
                    <td className={cx(o.state === 'tracking' ? 'text-signal' : o.state === 'occluded' ? 'text-aurum' : 'text-alert')}>{o.state}</td>
                    <td>{o.conf.toFixed(2)}</td><td>{o.tiou.toFixed(2)}</td><td>{o.inliers}</td>
                    <td>{o.depth !== null ? o.depth.toFixed(2) : '—'}</td><td>{o.resegs.join('/')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Block>
        )}

        <Block title="Backend debug images">
          {Object.keys(m.imgs).length === 0 && <p className="text-ink-500">Appear once an object is tracked.</p>}
          <div className="grid grid-cols-2 gap-1.5">
            {Object.entries(m.imgs).map(([k, url]) => (
              <figure key={k} className="overflow-hidden rounded-lg ring-1 ring-white/10">
                <img src={url} alt={k} className="w-full" />
                <figcaption className="mono bg-black/40 px-1.5 py-0.5 text-[10px] text-ink-400">{k.replace('_', ' ')}</figcaption>
              </figure>
            ))}
          </div>
        </Block>

        <Block title="Ground-truth IoU">
          <p className="leading-relaxed text-ink-400">Freeze nothing — just click points around an object's true outline on the live frame, then finish. The polygon is compared with the tracker's mask for that frame.</p>
          <div className="flex gap-2">
            {ann.on
              ? <><Btn tone="gold" onClick={() => { const iou = studio.finishAnnotation(); if (iou !== null) studio.toast(`IoU ${iou.toFixed(3)}`) }}>Finish ({ann.n} pts)</Btn><Btn onClick={() => studio.cancelAnnotation()}>Cancel</Btn></>
              : <Btn onClick={() => studio.startAnnotation()}>Annotate frame</Btn>}
          </div>
          {ann.done > 0 && <p className="mono text-[11px] text-ink-500">{ann.done} annotation(s)</p>}
        </Block>

        <Block title="Export CSV">
          <div className="flex flex-wrap gap-1.5">
            {(['performance', 'commands', 'recoveries', 'annotations'] as const).map((k) => (
              <Btn key={k} onClick={() => exportCsv(k)}><Download size={13} /> {k}</Btn>
            ))}
          </div>
        </Block>
      </div>
    </Panel>
  )
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="label">{title}</div>
      {children}
    </section>
  )
}

function Grid({ rows }: { rows: [string, string | number][] }) {
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-2">
          <span className="truncate text-ink-400">{k}</span>
          <span className="mono text-ink-100">{v}</span>
        </div>
      ))}
    </div>
  )
}
