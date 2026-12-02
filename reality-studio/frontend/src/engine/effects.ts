/** Effect model. Effects are plain data; the renderer turns them into per-object uniforms every frame. */

export type EffectKind =
  | 'color' | 'material' | 'fire' | 'glow' | 'remove' | 'levitate' | 'resize' | 'freeze' | 'stylize' | 'glass'
  | 'generate' | 'scene'

export type Metal = 'gold' | 'silver' | 'chrome' | 'copper' | 'bronze' | 'rose_gold' | 'metal'
export type GlowStyle = 'glow' | 'neon' | 'electric' | 'aura' | 'energy'
export type Style = 'cartoon' | 'sketch' | 'pixel' | 'halftone' | 'comic' | 'posterize'

export interface EffectParams {
  color?: string
  saturation?: number
  material?: Metal
  tint?: string | null
  intensity?: number
  smoke?: boolean
  style?: GlowStyle | Style
  height?: number
  scale?: number
  amount?: number
  prompt?: string
  sprite?: string // data URL of generated RGBA sprite
  spriteBox?: [number, number, number, number]
  spritePose?: [number[], number[]]
  status?: 'pending' | 'ready' | 'failed'
  error?: string
  frozenAt?: number
  /** scene edits: pinned to the room, or following the person's head */
  anchor?: 'room' | 'person'
  anchorBox?: [number, number, number, number]
}

export interface Effect {
  id: string
  kind: EffectKind
  params: EffectParams
  startedAt: number
  /** effects being removed animate out before they disappear */
  endingAt?: number
}

export const EFFECT_LABEL: Record<EffectKind, string> = {
  color: 'Color', material: 'Metal', fire: 'Fire', glow: 'Glow', remove: 'Invisible', levitate: 'Levitate',
  resize: 'Resize', freeze: 'Frozen', stylize: 'Stylize', glass: 'Glass', generate: 'Generated', scene: 'Scene edit',
}

export function describeEffect(e: Effect): string {
  const p = e.params
  switch (e.kind) {
    case 'color': return p.color === 'grayscale' ? 'Black & white' : p.color === 'rainbow' ? 'Rainbow' : `Color · ${p.color}`
    case 'material': return `${(p.material ?? 'metal').replace('_', ' ')}`.replace(/^./, (c) => c.toUpperCase())
    case 'fire': return 'On fire'
    case 'glow': return ({ glow: 'Glow', neon: 'Neon', electric: 'Electric', aura: 'Aura', energy: 'Energy' } as Record<string, string>)[p.style ?? 'glow']
    case 'remove': return 'Invisible'
    case 'levitate': return `Floating ${Math.round((p.height ?? 0.12) * 100)}%`
    case 'resize': return `Scale ×${(p.scale ?? 1).toFixed(2).replace(/\.?0+$/, '')}`
    case 'freeze': return 'Frozen in time'
    case 'stylize': return `${p.style}`.replace(/^./, (c) => c.toUpperCase())
    case 'glass': return 'Glass'
    case 'generate':
    case 'scene': return p.status === 'ready' ? `“${p.prompt}”` : p.status === 'failed' ? `Failed: ${p.error ?? p.prompt}`.slice(0, 80) : `Generating “${p.prompt}”…`
  }
}

/** Effects of the same "slot" replace each other (e.g. gold -> silver). Scene edits stack instead. */
export const SLOT: Record<EffectKind, string> = {
  color: 'surface', material: 'surface', stylize: 'surface', glass: 'surface', generate: 'surface', scene: 'scene',
  fire: 'fire', glow: 'glow', remove: 'visibility', levitate: 'levitate', resize: 'resize', freeze: 'freeze',
}

export const METAL_F0: Record<Metal, [number, number, number]> = {
  gold: [1.0, 0.76, 0.33],
  silver: [0.95, 0.93, 0.88],
  chrome: [0.78, 0.8, 0.84],
  copper: [0.96, 0.58, 0.42],
  bronze: [0.8, 0.55, 0.3],
  rose_gold: [0.98, 0.7, 0.62],
  metal: [0.75, 0.76, 0.78],
}

export const STYLE_ID: Record<Style, number> = { cartoon: 1, sketch: 2, pixel: 3, halftone: 4, comic: 5, posterize: 6 }
export const GLOW_ID: Record<GlowStyle, number> = { glow: 1, neon: 2, electric: 3, aura: 4, energy: 5 }

/** Transition durations (seconds) */
export const TRANSITION = { scene: 1.6, surface: 1.1, remove: 1.3, fire: 1.6, glow: 0.8, move: 1.2, freeze: 0.7 }
