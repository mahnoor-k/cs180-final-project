/**
 * Where did X2.1 actually draw an object? Its placement only roughly follows the prompt's "56-71% of the width",
 * so before dragging a creature the app looks for it: the edited stream is differenced against the raw camera at
 * low resolution, thin lag edges (the stream is ~0.5 s behind) are eroded away, and the changed blob that best
 * trades size against distance from where the object should be is taken as the object. Coordinates are percent of
 * the raw (unmirrored) camera frame, the same frame X2.1 sees and draws in.
 */
const W = 96
const H = 54

const videos = new WeakMap<MediaStream, HTMLVideoElement>()
function video(s: MediaStream) {
  let v = videos.get(s)
  if (!v) {
    v = document.createElement('video')
    v.muted = true
    v.playsInline = true
    v.srcObject = s
    void v.play().catch(() => {})
    videos.set(s, v)
  }
  return v
}

const canvas = document.createElement('canvas')
canvas.width = W
canvas.height = H * 2
const ctx = canvas.getContext('2d', { willReadFrequently: true })!

export type Found = { x: number; y: number; w: number; h: number }

export function locate(local: MediaStream, remote: MediaStream, near: [number, number]): Found | null {
  const a = video(local), b = video(remote)
  if (a.readyState < 2 || b.readyState < 2) return null
  ctx.drawImage(a, 0, 0, W, H)
  ctx.drawImage(b, 0, H, W, H)
  const px = ctx.getImageData(0, 0, W, H * 2).data
  const n = W * H, off = n * 4
  // the re-render shifts the overall tone a little; take that out first
  const mean = [0, 0, 0]
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) mean[c] += px[off + i * 4 + c] - px[i * 4 + c]
  for (let c = 0; c < 3; c++) mean[c] /= n
  const d = new Float32Array(n)
  let sum = 0, sq = 0
  for (let i = 0; i < n; i++) {
    let v = 0
    for (let c = 0; c < 3; c++) v += Math.abs(px[off + i * 4 + c] - px[i * 4 + c] - mean[c])
    d[i] = v; sum += v; sq += v * v
  }
  const mu = sum / n, sd = Math.sqrt(Math.max(0, sq / n - mu * mu))
  const thr = Math.max(70, mu + 2.5 * sd)
  const mask = new Uint8Array(n)
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x
    if (d[i] > thr && d[i - 1] > thr && d[i + 1] > thr && d[i - W] > thr && d[i + W] > thr) mask[i] = 1
  }
  let best: Found | null = null, bestScore = 0
  const stack: number[] = []
  for (let s = 0; s < n; s++) {
    if (mask[s] !== 1) continue
    let area = 0, sx = 0, sy = 0, x0 = W, x1 = 0, y0 = H, y1 = 0
    mask[s] = 2
    stack.push(s)
    while (stack.length) {
      const i = stack.pop()!, x = i % W, y = (i / W) | 0
      area++; sx += x; sy += y
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
      for (const j of [i - 1, i + 1, i - W, i + W]) if (j >= 0 && j < n && mask[j] === 1) { mask[j] = 2; stack.push(j) }
    }
    if (area < 6) continue
    const f = { x: (sx / area + 0.5) / W * 100, y: (sy / area + 0.5) / H * 100, w: (x1 - x0 + 3) / W * 100, h: (y1 - y0 + 3) / H * 100 }
    const dist = Math.hypot(f.x - near[0], (f.y - near[1]) * 9 / 16)
    const score = area / (1 + (dist / 30) ** 2)
    if (score > bestScore) { bestScore = score; best = f }
  }
  return best
}
