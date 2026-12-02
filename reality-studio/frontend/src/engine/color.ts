/** CSS color parsing and OkLab conversion (Björn Ottosson's OkLab). */

const NAMED: Record<string, string> = {
  red: '#e0262b', blue: '#2563eb', green: '#22a34a', yellow: '#f5d020', orange: '#f97316', purple: '#8b3fd9',
  violet: '#7c3aed', pink: '#f05aa6', magenta: '#d926c4', cyan: '#06b6d4', teal: '#0d9488', turquoise: '#1fc7b6',
  white: '#f4f4f4', black: '#141414', gray: '#808080', grey: '#808080', brown: '#7a4a24', gold: '#e0b040',
  silver: '#c8c8cc', navy: '#1e2a78', lime: '#84cc16', indigo: '#4f46e5', crimson: '#c2183b', maroon: '#7f1d1d',
  beige: '#e8d9b5', mint: '#7ee2b8', lavender: '#b9a2ef', coral: '#ff7a59', salmon: '#fa8072', olive: '#6b7a1f',
  'sky blue': '#38bdf8', 'light blue': '#7cc4fa', 'dark blue': '#1e3a8a', 'dark green': '#14532d',
  'light green': '#86efac', 'hot pink': '#ff3e9d', 'neon green': '#39ff14', amber: '#f59e0b', emerald: '#10b981',
  ruby: '#c0112f', sapphire: '#1d4ed8', aqua: '#22d3ee', fuchsia: '#e11ae0', peach: '#ffb38a', mustard: '#d4a72c',
}

export const COLOR_NAMES = Object.keys(NAMED).sort((a, b) => b.length - a.length)

export function parseColor(input: string | null | undefined): [number, number, number] | null {
  if (!input) return null
  const s = input.trim().toLowerCase()
  const hex = NAMED[s] ?? (s.startsWith('#') ? s : null)
  if (hex) {
    const h = hex.slice(1)
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
    const n = parseInt(full, 16)
    if (Number.isNaN(n)) return null
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
  }
  // let the browser parse anything else (rgb(), hsl(), other css names)
  if (typeof document !== 'undefined') {
    const ctx = document.createElement('canvas').getContext('2d')
    if (ctx) {
      ctx.fillStyle = '#010203'
      ctx.fillStyle = s
      const v = String(ctx.fillStyle)
      if (v !== '#010203' && v.startsWith('#')) return parseColor(v)
    }
  }
  return null
}

const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)

export function srgbToOklab([r, g, b]: [number, number, number]): [number, number, number] {
  const R = toLin(r), G = toLin(g), B = toLin(b)
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B)
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B)
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

export function rgbCss([r, g, b]: [number, number, number], a = 1): string {
  return `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${a})`
}
