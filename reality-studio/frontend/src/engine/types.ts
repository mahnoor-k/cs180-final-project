export type Vec2 = [number, number]
export type BBox = [number, number, number, number] // normalized x0,y0,x1,y1

export interface TrackInfo {
  id: string
  num: number
  label: string
  state: 'tracking' | 'occluded' | 'lost'
  conf: number
  area: number
  depth: number | null
  meanColor: [number, number, number]
  tiou: number
  inliers: number
  motion: number
  pose: [number[], number[]] // 2x3 normalized similarity: current <- registration
  resegs: [number, number]
  bbox?: BBox
  centroid?: Vec2
  crop?: [number, number, number, number]
  offset?: number
  length?: number
  trail?: Vec2[]
}

export interface TracksMessage {
  type: 'tracks'
  frameId: number
  ts: number
  maskW: number
  maskH: number
  objects: TrackInfo[]
  timings: Record<string, number>
}

export interface Detection {
  id: string
  label: string
  score: number
  bbox: BBox
}

export interface HealthInfo {
  ok: boolean
  device: { device: string; name: string; vram_gb: number | null; fp16: boolean; platform: string }
  models: {
    state: string
    error: string | null
    segmenter: string | null
    segmenter_deep: boolean | null
    depth: string | null
    detector: string | null
    sam2_memory: boolean | null
    latencies: Record<string, number>
  }
  claude: { available: boolean; model: string | null; snapshots: boolean }
  genedit: { available: boolean; model: string | null; error: string | null }
  whisper: { available: boolean; model: string | null; error: string | null }
}

export type Landmarks = Vec2[] // 21 normalized image-space points (not mirrored)

export interface HandState {
  hands: Landmarks[]
  pointing: boolean
  /** normalized image-space point the user is pointing at */
  target: Vec2 | null
  tip: Vec2 | null
  /** tracked object or detection id under the pointing ray */
  targetId: string | null
  dwell: number // 0..1
  pinch: boolean
  ts: number
}
