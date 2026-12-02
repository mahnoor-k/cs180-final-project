/**
 * Hand-pose rules for air drawing, on MediaPipe's 21 hand landmarks (0 wrist, 4 thumb tip, 5 index knuckle,
 * 8 index tip, 9 middle knuckle, 12 middle tip). Distances are divided by the wrist→middle-knuckle length so they
 * don't depend on hand size or distance to the camera. Thresholds were picked on real photos of fists, OK signs,
 * open hands, pointing, victory and thumbs-up, each rotated and mirrored (see docs/ARCHITECTURE.md).
 */
export type Landmark = { x: number; y: number; z: number }

/** thumb–index gap (2D) below which a pinch starts, and above which it ends */
const PINCH_ON = 0.28
const PINCH_OFF = 0.42
/** a fist's thumb rests on the curled index, which also looks like a pinch: in a real pinch the index stays out */
const INDEX_OUT_ON = 0.55
const INDEX_OUT_OFF = 0.45
/** a thumb seen in front of the index (but far behind it) is not touching it */
const PINCH_3D_MAX = 0.5

/** 3D distance; MediaPipe's z is on roughly the same scale as x */
function d3(h: Landmark[], a: number, b: number, aspect: number) {
  return Math.hypot(h[a].x - h[b].x, (h[a].y - h[b].y) / aspect, h[a].z - h[b].z)
}

/** Thumb–index tip gap in the image, relative to palm size. */
export function pinchRatio(h: Landmark[], aspect: number): number {
  const d = (a: number, b: number) => Math.hypot((h[a].x - h[b].x) * aspect, h[a].y - h[b].y)
  return d(4, 8) / Math.max(1e-4, d(0, 9))
}

/**
 * Thumb and index fingertips touching. `was` is the previous answer: starting a pinch is strict, keeping one
 * going is lenient, so tracker jitter mid-stroke doesn't break the line.
 */
export function isPinch(h: Landmark[], aspect: number, was = false): boolean {
  if (pinchRatio(h, aspect) >= (was ? PINCH_OFF : PINCH_ON)) return false
  const palm = Math.max(1e-4, d3(h, 0, 9, aspect))
  if (d3(h, 5, 8, aspect) / palm < (was ? INDEX_OUT_OFF : INDEX_OUT_ON)) return false
  if (was) return true
  const tipGap = d3(h, 4, 8, aspect)
  // the thumb has to be meeting the index, not the middle finger (or a bunch of fingertips)
  return tipGap / palm < PINCH_3D_MAX && tipGap < d3(h, 4, 12, aspect)
}

/** All four fingers stretched out: the "done drawing" gesture. 3D, so fingers aimed at the camera still count. */
export function isOpenPalm(h: Landmark[], aspect: number): boolean {
  return [[6, 8], [10, 12], [14, 16], [18, 20]].every(([pip, tip]) => d3(h, 0, tip, aspect) > d3(h, 0, pip, aspect) * 1.15)
}
