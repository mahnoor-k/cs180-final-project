/**
 * Hand-pose rules for air drawing, on MediaPipe's 21 hand landmarks (0 wrist, 4 thumb tip, 5 index knuckle,
 * 8 index tip, 9 middle knuckle, 12 middle tip). Distances are divided by the wrist→middle-knuckle length so they
 * don't depend on hand size or distance to the camera. Thresholds were picked on real photos of fists, OK signs,
 * pinches with the other fingers curled, open hands, pointing, victory and thumbs-up, each rotated and mirrored
 * (see docs/ARCHITECTURE.md).
 */
export type Landmark = { x: number; y: number; z: number }

/** thumb–index gap (2D) below which a pinch starts, and above which it ends */
const PINCH_ON = 0.3
const PINCH_OFF = 0.42
/**
 * A fist's thumb rests on the curled index, which also looks like a pinch. What tells them apart is how far the index
 * is folded: in a fist its tip tucks back towards the wrist (wrist→tip shorter than wrist→middle joint, 0.68–0.82 on
 * the photos) and its three joints bend 170–250° in total; in a pinch the tip reaches forward to the thumb (0.96–1.19,
 * 90–145°), whether the other three fingers are stretched (OK sign) or curled.
 */
const FOLD_ON = 0.9
const FOLD_OFF = 0.85
const BEND_MAX = 160
/** a thumb seen in front of the index (but far behind it) is not touching it */
const PINCH_3D_MAX = 0.6

/** 3D distance; MediaPipe's z is on roughly the same scale as x */
function d3(h: Landmark[], a: number, b: number, aspect: number) {
  return Math.hypot(h[a].x - h[b].x, (h[a].y - h[b].y) / aspect, h[a].z - h[b].z)
}

/** Total bend (degrees) of the index finger over its three joints. */
function indexBend(h: Landmark[], aspect: number): number {
  const v = (a: number, b: number) => [h[b].x - h[a].x, (h[b].y - h[a].y) / aspect, h[b].z - h[a].z]
  const angle = (u: number[], w: number[]) => {
    const c = (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (Math.hypot(...u) * Math.hypot(...w) || 1)
    return (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI
  }
  return angle(v(0, 5), v(5, 6)) + angle(v(5, 6), v(6, 7)) + angle(v(6, 7), v(7, 8))
}

/** Thumb–index tip gap in the image, relative to palm size. */
export function pinchRatio(h: Landmark[], aspect: number): number {
  const d = (a: number, b: number) => Math.hypot((h[a].x - h[b].x) * aspect, h[a].y - h[b].y)
  return d(4, 8) / Math.max(1e-4, d(0, 9))
}

/**
 * Thumb and index fingertips touching. `was` is the previous answer: starting a pinch is strict, keeping one
 * going is lenient, so tracker jitter mid-stroke doesn't break the line. The other three fingers don't matter.
 */
export function isPinch(h: Landmark[], aspect: number, was = false): boolean {
  if (pinchRatio(h, aspect) >= (was ? PINCH_OFF : PINCH_ON)) return false
  if (d3(h, 0, 8, aspect) < d3(h, 0, 6, aspect) * (was ? FOLD_OFF : FOLD_ON)) return false
  // opening the hand ends the line even if the thumb still sits beside the index
  if (was) return !isOpenPalm(h, aspect)
  const palm = Math.max(1e-4, d3(h, 0, 9, aspect))
  return d3(h, 4, 8, aspect) / palm < PINCH_3D_MAX && indexBend(h, aspect) < BEND_MAX
}

/** All four fingers stretched out: the "done drawing" gesture. 3D, so fingers aimed at the camera still count. */
export function isOpenPalm(h: Landmark[], aspect: number): boolean {
  return [[6, 8], [10, 12], [14, 16], [18, 20]].every(([pip, tip]) => d3(h, 0, tip, aspect) > d3(h, 0, pip, aspect) * 1.15)
}
