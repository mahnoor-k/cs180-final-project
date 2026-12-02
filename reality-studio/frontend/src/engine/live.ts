/**
 * Mutable, non-React state that changes every frame (masks, tracks, hands, metrics). UI components poll it via
 * `useLive(selector)` at a throttled rate so React never re-renders at camera frame rate.
 */
import { useEffect, useRef, useState } from 'react'
import type { BBox, Detection, HandState, HealthInfo, TrackInfo } from './types'

export interface ObjLive {
  info: TrackInfo
  /** full-size soft mask at maskW x maskH */
  mask: Uint8Array
  /** smoothed geometry (normalized) used by the renderer for stable anchors */
  box: [number, number, number, number]
  anchor: [number, number]
  lastSeen: number
  layer: number
}

/** Objects segmented in the browser (person parts) rather than tracked by the backend. */
export const isLocal = (id: string) => id.startsWith('part_') || id === 'world'

export const live = {
  connected: false,
  backendState: 'connecting' as 'connecting' | 'loading' | 'ready' | 'offline' | 'error',
  backendError: null as string | null,
  health: null as HealthInfo | null,
  trackingMode: 'flow+sam',
  maskW: 0,
  maskH: 0,
  tracksFrameId: -1,
  /** id of the frame currently on screen (synced frame, or the newest frame sent while showing live video) */
  displayFrameId: -1,
  sentFrameId: -1,
  objects: new Map<string, ObjLive>(),
  detections: [] as Detection[],
  detectionsAt: 0,
  depth: null as { w: number; h: number; data: Uint8Array; frameId: number } | null,
  depthVersion: 0,
  masksVersion: 0,
  /** browser-side person matte (selfie segmenter) + smoothed head / body boxes, used by scene edits */
  person: null as null | { mask: Uint8Array; w: number; h: number; head: BBox | null; body: BBox | null; version: number },
  hands: { hands: [], pointing: false, target: null, tip: null, targetId: null, dwell: 0, pinch: false, ts: 0 } as HandState,
  /** last confident pointing target, held briefly so "this" still works after the hand drops */
  pointedHold: null as { target: [number, number]; id: string | null; t: number } | null,
  handsReady: false,
  handsError: null as string | null,
  camera: { active: false, label: '', width: 0, height: 0, error: null as string | null, source: 'none' as 'webcam' | 'video' | 'none' },
  mic: { listening: false, supported: true, engine: 'webspeech' as 'webspeech' | 'whisper' | 'none', interim: '', speaking: false, error: null as string | null, level: 0 },
  applying: 0,
  backgroundReady: false,
  backgroundCalibratedAt: 0,
  gpu: '',
  debugImages: {} as Record<string, string>,
  timings: {} as Record<string, number>,
  fps: { render: 0, camera: 0, tracks: 0, hands: 0 },
  rttMs: 0,
}

type Listener = () => void
const listeners = new Set<Listener>()
let version = 0
export function bump() {
  version++
  for (const l of listeners) l()
}
export function subscribe(l: Listener) {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** Re-render at most `hz` times per second with the selected projection of `live`. */
export function useLive<T>(select: (l: typeof live) => T, hz = 8): T {
  const [val, setVal] = useState(() => select(live))
  const selRef = useRef(select)
  selRef.current = select
  useEffect(() => {
    let last = ''
    const id = setInterval(() => {
      const v = selRef.current(live)
      const key = JSON.stringify(v)
      if (key !== last) {
        last = key
        setVal(v)
      }
    }, 1000 / hz)
    return () => clearInterval(id)
  }, [hz])
  return val
}

export const liveVersion = () => version
