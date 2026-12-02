/**
 * Local rule-based command parser. Used when Claude is unavailable or disabled. Produces the same tool calls as
 * the Claude agent (see backend/app/agent/tools.py), so both paths share one executor.
 */
import { COLOR_NAMES } from '../color'
import type { Action, ParseContext, ParseResult } from './types'

const NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, half: 0.5, twice: 2, double: 2, triple: 3, thrice: 3 }

const NOUN_SYNONYMS: Record<string, string[]> = {
  mug: ['mug', 'cup', 'coffee mug', 'coffee cup', 'tea cup'],
  cup: ['cup', 'mug', 'coffee mug'],
  phone: ['phone', 'cell phone', 'smartphone', 'iphone'],
  laptop: ['laptop', 'computer', 'macbook', 'notebook'],
  bottle: ['bottle', 'water bottle'],
  remote: ['remote', 'controller'],
  scissors: ['scissors'],
  book: ['book', 'notebook'],
  orange: ['orange'],
  'teddy bear': ['teddy bear', 'teddy', 'bear', 'plush'],
}

const KNOWN_NOUNS = [
  'banana', 'apple', 'orange', 'mug', 'cup', 'coffee mug', 'bottle', 'water bottle', 'laptop', 'computer', 'phone',
  'cell phone', 'book', 'keyboard', 'mouse', 'remote', 'scissors', 'vase', 'bowl', 'spoon', 'fork', 'knife',
  'teddy bear', 'clock', 'plant', 'potted plant', 'glass', 'wine glass', 'pen', 'pencil', 'toy', 'ball',
  'sports ball', 'sandwich', 'carrot', 'broccoli', 'donut', 'cake', 'pizza', 'hot dog', 'box', 'can', 'candle',
  'lamp', 'monitor', 'tv', 'backpack', 'handbag', 'umbrella', 'tie', 'hat', 'cap', 'shoe', 'headphones',
  'controller', 'notebook', 'stapler', 'tape', 'rubik', 'lemon', 'lime', 'pear', 'avocado', 'tomato', 'egg',
  'object', 'thing', 'item', 'person', 'me', 'hand',
]

const VERB_SPLIT =
  /\s*(?:[,;]|\.\s|\bthen\b|\balso\b|\band then\b|\band\b(?=\s+(?:please\s+)?(?:make|turn|set|put|give|add|remove|freeze|unfreeze|let|have|change|paint|colou?r|light|ignite|shrink|grow|enlarge|lift|levitate|float|select|track|delete|hide|bring|restore|stop|undo|redo|reset|the|that|this)\b))\s*/

const METALS: [RegExp, string][] = [
  [/\brose ?gold\b/, 'rose_gold'], [/\bgold(en)?\b/, 'gold'], [/\bsilver\b/, 'silver'],
  [/\b(chrome|mirror(ed)?|reflective|liquid metal)\b/, 'chrome'], [/\bcopper\b/, 'copper'], [/\bbronze\b/, 'bronze'],
  [/\b(metal(lic)?|steel|iron|alumin(i)?um|titanium|platinum)\b/, 'metal'],
]
const STYLES: [RegExp, string][] = [
  [/\b(cartoon|toon|anime|cel[- ]?shad(ed|ing))\b/, 'cartoon'], [/\b(sketch|pencil|drawing|drawn)\b/, 'sketch'],
  [/\b(pixel(ated)?( art)?|8[- ]?bit|minecraft|retro game)\b/, 'pixel'], [/\b(halftone|dots|dotted)\b/, 'halftone'],
  [/\b(comic( book)?|pop art)\b/, 'comic'], [/\b(posteri[sz]ed?|poster)\b/, 'posterize'],
]

export function parseCommand(raw: string, ctx: ParseContext): ParseResult {
  let text = ` ${raw.toLowerCase().replace(/[“”"!?]/g, ' ').replace(/[’']/g, "'")} `.replace(/\s+/g, ' ')
  text = text.replace(/\b(hey|hi|ok|okay) reality( studio)?\b/g, ' ').replace(/\bplease\b/g, ' ').replace(/\bcan you\b|\bcould you\b/g, ' ')
  text = text.trim()
  if (!text) return { actions: [], reply: '' }

  // global commands
  if (/^(undo|reset|restore) (everything|all|it all|all of it|reality|the scene|the world)\b|\breset reality\b|\bback to (normal|reality)\b.*\b(everything|all)\b|^(reality|everything) back to normal/.test(text)) {
    if (/\breset\b/.test(text) && !/\bundo\b/.test(text)) return { actions: [{ tool: 'reset_scene', input: {} }], reply: 'Restoring reality.' }
    return { actions: [{ tool: 'undo', input: { steps: 'all' } }], reply: 'Restoring the original scene.' }
  }
  const undoM = text.match(/^(undo|go back|take that back|revert)( that| it| the last( one| change)?)?( (\w+) (times|steps|changes))?$/)
  if (undoM) {
    const n = undoM[5] ? (NUM[undoM[5]] ?? (parseInt(undoM[5]) || 1)) : 1
    return { actions: [{ tool: 'undo', input: { steps: String(n) } }], reply: 'Undone.' }
  }
  if (/^redo\b/.test(text)) return { actions: [{ tool: 'redo', input: {} }], reply: 'Redone.' }

  const actions: Action[] = []
  const clauses = text.split(VERB_SPLIT).map((c) => c.trim()).filter(Boolean)
  let lastTargets: string[] | null = null
  for (const clause of clauses) {
    const res = parseClause(clause, ctx, lastTargets)
    if (res.length) {
      actions.push(...res)
      lastTargets = (res[res.length - 1].input.targets as string[]) ?? lastTargets
    }
  }
  return { actions, reply: replyFor(actions) }
}

function nounsIn(text: string, ctx: ParseContext): { noun: string; ids: string[] }[] {
  const out: { noun: string; ids: string[]; at: number }[] = []
  const names = new Set<string>([...KNOWN_NOUNS, ...ctx.objects.flatMap((o) => [o.name.toLowerCase(), o.label.toLowerCase()]),
    ...ctx.detections.map((d) => d.label.toLowerCase())])
  const sorted = [...names].filter((n) => n.length > 1).sort((a, b) => b.length - a.length)
  let rest = ` ${text} `
  for (const n of sorted) {
    const re = new RegExp(`\\b${escape(n)}(e?s)?\\b`)
    const m = rest.match(re)
    if (!m) continue
    out.push({ noun: n, ids: resolveNoun(n, ctx), at: m.index ?? 0 })
    rest = rest.replace(re, ' '.repeat(m[0].length))
  }
  return out.sort((a, b) => a.at - b.at)
}

function resolveNoun(noun: string, ctx: ParseContext): string[] {
  const syn = NOUN_SYNONYMS[noun] ?? [noun]
  const matches = (s: string) => syn.some((x) => s.toLowerCase() === x || s.toLowerCase().replace(/ \d+$/, '') === x)
  const objs = ctx.objects.filter((o) => matches(o.name) || matches(o.label)).map((o) => o.id)
  if (objs.length) return objs
  return ctx.detections.filter((d) => matches(d.label)).map((d) => d.id)
}

const IGNORE_FOR_ALL = new Set(['person', 'dining table', 'chair', 'couch', 'bed'])

function everything(ctx: ParseContext, exclude: string[]): string[] {
  const ex = new Set(exclude)
  const tracked = ctx.objects.filter((o) => !ex.has(o.id)).map((o) => o.id)
  const dets = ctx.detections.filter((d) => !IGNORE_FOR_ALL.has(d.label) && !ex.has(d.id)).map((d) => d.id)
  const out = [...tracked, ...dets]
  return out.length ? out : ['name:*']
}

function targetsOf(clause: string, ctx: ParseContext, prev: string[] | null): string[] {
  let main = clause
  let exclude: string[] = []
  const ex = clause.match(/\b(?:except(?: for)?|but not|other than|apart from|besides|excluding)\s+(.+)$/)
  if (ex) {
    main = clause.slice(0, ex.index)
    exclude = nounsIn(ex[1], ctx).flatMap((n) => n.ids)
    if (/\b(me|myself|my hands?)\b/.test(ex[1])) exclude.push('person')
  }
  // "turn this into glass": words after "into" describe the result, not the target
  main = main.replace(/\b(into|to look like|look like|made of)\b.*$/, ' ')
  if (/\b(everything|every ?thing|all objects|all the objects|every object|all of (them|it)|the whole (desk|table|scene)|all items|all things)\b/.test(main)) {
    return everything(ctx, exclude)
  }
  const allOf = main.match(/\b(?:all (?:the |of the )?|every )([a-z ]+?)s?\b(?= |$)/)
  if (allOf) {
    const ns = nounsIn(allOf[1], ctx)
    if (ns.length) {
      const ids = ns.flatMap((n) => n.ids)
      return ids.length ? ids : [`name:${ns[0].noun}`]
    }
  }
  // the user's own hair / face / clothes are segmented in the browser (see engine/parts.ts)
  const mine = [...main.matchAll(/\b(?:my|his|her)\s+(hair|beard|face|skin|shirt|t-?shirt|hoodie|sweater|jacket|top|clothes|outfit)\b/g)]
  if (mine.length) return [...new Set(mine.map((m) => `name:${m[1]}`))]
  const nouns = nounsIn(main, ctx).filter((n) => !['object', 'thing', 'item', 'me', 'hand'].includes(n.noun))
  // "this banana" while pointing -> pointed, but "the banana" -> by name
  if (/\b(this|that|these|those|here|there)\b/.test(main) && (ctx.pointing || !nouns.length)) return ['pointed']
  if (nouns.length) {
    const ids = nouns.flatMap((n) => (n.ids.length ? [n.ids[0]] : [`name:${n.noun}`]))
    return [...new Set(ids)]
  }
  if (/\b(it|its|them|they|one)\b/.test(main)) return prev ?? ['it']
  return prev ?? (ctx.lastRefId ? ['it'] : ctx.pointing ? ['pointed'] : ['selected'])
}

function colorIn(text: string): string | null {
  if (/\b(black and white|grayscale|greyscale|monochrome|b ?& ?w|colorless|colourless)\b/.test(text)) return 'grayscale'
  if (/\b(rainbow|multicolou?r(ed)?|psychedelic)\b/.test(text)) return 'rainbow'
  for (const c of COLOR_NAMES) if (new RegExp(`\\b${escape(c)}\\b`).test(text)) return c
  return null
}

function scaleIn(text: string): { scale: number; relative: boolean } | null {
  const times = text.match(/\b(\d+(?:\.\d+)?|two|three|four|five|twice|double|triple|thrice)\s*(?:times|x)?\s*(?:as )?(?:large|big|bigger|larger|the size)\b/)
  if (times) return { scale: NUM[times[1]] ?? parseFloat(times[1]), relative: true }
  if (/\b(twice|double)\b/.test(text)) return { scale: 2, relative: true }
  if (/\b(triple|thrice)\b/.test(text)) return { scale: 3, relative: true }
  if (/\bhalf (the|its|as)\b|\bhalf size\b/.test(text)) return { scale: 0.5, relative: true }
  const pct = text.match(/\b(\d+)\s*(%|percent)\s*(bigger|larger)\b/)
  if (pct) return { scale: 1 + parseInt(pct[1]) / 100, relative: true }
  if (/\b(huge|giant|gigantic|enormous|massive)\b/.test(text)) return { scale: 2.5, relative: false }
  if (/\b(tiny|mini(ature)?|teeny)\b/.test(text)) return { scale: 0.4, relative: false }
  if (/\b(shrink|smaller|small|little)\b/.test(text)) return { scale: 0.6, relative: true }
  if (/\b(bigger|larger|grow|enlarge|big|large|expand)\b/.test(text)) return { scale: 1.5, relative: true }
  return null
}

function parseClause(c: string, ctx: ParseContext, prev: string[] | null): Action[] {
  const T = () => targetsOf(c, ctx, prev)
  const one = (tool: string, input: Record<string, unknown> = {}) => [{ tool, input: { targets: T(), ...input } }]

  const rename = c.match(/\b(?:call|name|rename)\s+(?:this|it|that|the \w+)(?: object)?\s+(?:as\s+|to\s+)?["']?([a-z][a-z ]{0,30})$/)
  if (rename) return [{ tool: 'rename_object', input: { target: T()[0], name: rename[1].trim() } }]

  if (/\b(put out|extinguish|stop (the )?(burning|fire)|no more fire|remove (the )?(fire|flames)|douse)\b/.test(c)) return one('remove_effect', { effect: 'fire' })
  if (/\b(unfreeze|un-freeze|resume time|unpause)\b/.test(c)) return one('unfreeze_object')
  if (/\b(stop glowing|no (more )?glow|remove (the )?(glow|aura|electricity|sparks))\b/.test(c)) return one('remove_effect', { effect: 'glow' })
  if (/\b(bring (it |them |that |this |the \w+ )?back|reappear|re-appear|unhide|visible again|restore (it|them|this|that|the))\b/.test(c)) return one('restore_object')
  if (/\b((put|set|bring|lower) (it |them |this |that |the \w+ )?(back )?down|land|stop (floating|levitating|hovering)|drop it)\b/.test(c)) return one('levitate_object', { height: 0, relative: false })
  if (/\b(normal|original|regular|usual) size\b/.test(c)) return one('remove_effect', { effect: 'resize' })
  if (/\b(back to normal|make (it|them|this|that) normal|remove (all )?(the )?effects|clear (the )?effects|reset (it|this|that|them))\b/.test(c)) return one('remove_effect', { effect: 'all' })
  if (/\b(disappear|vanish|invisible|remove|delete|hide|erase|get rid of|go away|make .* gone)\b/.test(c)) return one('remove_object', { transition: 'dissolve' })

  const into = c.match(/\b(?:into|to look like|look like|made of)\s+(?:a |an |the )?(.+)$/)
  if (into && into[1].trim().length > 2 && !isEffectPhrase(into[1])) return one('generate_object_edit', { prompt: into[1].trim() })

  if (/\b(on fire|fire|burn(s|ing)?|flames?|flaming|ignite|blaze|blazing|inferno)\b/.test(c)) {
    const color = /\bblue\b/.test(c) ? 'blue' : /\bgreen\b/.test(c) ? 'green' : /\b(purple|violet)\b/.test(c) ? 'purple' : 'natural'
    if (/\b(bigger|more|stronger|larger|intense|hotter)\b/.test(c)) return one('modify_effect', { effect: 'fire', params: { intensity: 1.6 } })
    if (/\b(smaller|less|weaker|calmer)\b/.test(c)) return one('modify_effect', { effect: 'fire', params: { intensity: 0.6 } })
    return one('add_fire', { intensity: 1, color, smoke: /\bsmok(e|y|ing)\b/.test(c) })
  }
  const color = colorIn(c)
  if (/\b(electric(ity)?|lightning|sparks?|sparkling|thunder|tesla|plasma)\b/.test(c)) return one('add_glow', { style: 'electric', color: color ?? '#8fd3ff', intensity: 1 })
  if (/\bneon\b/.test(c)) return one('add_glow', { style: 'neon', color: color ?? '#ff3ea5', intensity: 1 })
  if (/\b(aura|magic(al)?|enchant(ed)?|mystical|spell)\b/.test(c)) return one('add_glow', { style: 'aura', color: color ?? '#b48cff', intensity: 1 })
  if (/\b(energy|particles|orbs?|force field)\b/.test(c)) return one('add_glow', { style: 'energy', color: color ?? '#7cf2c4', intensity: 1 })
  if (/\b(glow(ing|s)?|shine|shining|radiant|radiate|luminous|light up)\b/.test(c)) return one('add_glow', { style: 'glow', color: color ?? '#ffd27a', intensity: 1 })

  if (/\b(float|floating|levitate|levitating|hover|hovering|fly|flying|lift|higher|raise|up in the air|anti ?gravity)\b/.test(c)) {
    if (/\b(higher|more|further|up more)\b/.test(c)) return one('levitate_object', { height: 0.3, relative: true })
    if (/\b(lower|less|a bit down)\b/.test(c)) return one('levitate_object', { height: -0.2, relative: true })
    return one('levitate_object', { height: 0.4, relative: false })
  }
  if (/\b(lower|less high)\b/.test(c)) return one('levitate_object', { height: -0.2, relative: true })
  if (/\b(freeze|frozen|stop time|pause time|still frame)\b/.test(c)) return one('freeze_object')

  const scale = scaleIn(c)
  if (scale && /\b(size|large|big|bigger|larger|small|smaller|tiny|huge|giant|shrink|grow|enlarge|times|twice|double|half|miniature|enormous|massive|expand)\b/.test(c)) {
    return one('resize_object', { ...scale })
  }

  for (const [re, style] of STYLES) if (re.test(c)) return one('apply_stylization', { style })
  if (/\b(glass|transparent|crystal|see[- ]through|translucent|ice|clear)\b/.test(c)) {
    return one('make_transparent', { tint: color && color !== 'grayscale' ? color : '#dfefff', clarity: 0.85 })
  }
  for (const [re, material] of METALS) {
    if (re.test(c)) {
      const tint = material === 'metal' && color && !['gold', 'silver'].includes(color) ? color : undefined
      return one('apply_material', tint ? { material, tint } : { material })
    }
  }
  if (color) {
    const sat = /\b(vivid|bright|neon|saturated|intense)\b/.test(c) ? 1.6 : /\b(pale|pastel|muted|soft|light)\b/.test(c) ? 0.55 : 1
    return one('apply_color', { color, saturation: sat })
  }
  const gen = c.match(/\b(?:turn|make|transform|change|convert)\b.*?\b(?:into|to look like|look like|like)\s+(?:a |an |the )?(.+)$/)
  if (gen && gen[1].trim().length > 2) return one('generate_object_edit', { prompt: gen[1].trim() })

  if (/\b(select|track|pick|choose|focus on|this is|grab)\b/.test(c)) {
    const all = c.match(/\ball (?:the |of the )?([a-z ]+?)s?$/)
    if (all) return [{ tool: 'select_objects_by_name', input: { name: all[1], all: true } }]
    return [{ tool: 'select_object', input: { target: T()[0] } }]
  }
  return []
}

function isEffectPhrase(s: string): boolean {
  if (colorIn(s) || METALS.some(([re]) => re.test(s)) || STYLES.some(([re]) => re.test(s))) return true
  return /\b(glass|transparent|crystal|ice|fire|flames?|glow(ing)?|neon|electric|aura|statue|ghost|invisible)\b/.test(s)
}

export function replyFor(actions: Action[]): string {
  if (!actions.length) return ''
  const a = actions[0]
  const i = a.input
  const many = actions.length > 1 ? ' and more' : ''
  const it = Array.isArray(i.targets) && (i.targets as string[]).length > 1 ? 'them' : 'it'
  const r: Record<string, string> = {
    apply_color: i.color === 'grayscale' ? `Draining the color.` : i.color === 'rainbow' ? 'Going rainbow.' : `Painting ${it} ${i.color}.`,
    apply_material: `Turning ${it} into ${String(i.material).replace('_', ' ')}.`,
    add_fire: `Setting ${it} on fire.`,
    add_glow: `Adding ${i.style}.`,
    remove_object: `Making ${it} disappear.`,
    restore_object: `Bringing ${it} back.`,
    levitate_object: i.height === 0 ? `Putting ${it} down.` : `Making ${it} float.`,
    resize_object: Number(i.scale) >= 1 ? `Growing ${it}.` : `Shrinking ${it}.`,
    freeze_object: 'Freezing time.',
    unfreeze_object: 'Time resumes.',
    apply_stylization: `Going ${i.style}.`,
    make_transparent: `Turning ${it} to glass.`,
    generate_object_edit: `Imagining ${i.prompt}…`,
    edit_scene: 'Reimagining the scene… (a few seconds)',
    modify_effect: 'Adjusting.',
    remove_effect: i.effect === 'all' ? `Back to normal.` : 'Removed.',
    select_object: 'Selected.',
    select_objects_by_name: 'Selecting.',
    rename_object: `Renamed to ${i.name}.`,
  }
  return (r[a.tool] ?? 'Done.').replace(/\.$/, '') + many + '.'
}

function escape(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Heuristic gate for continuous listening: does this sound like an instruction to the app? */
export function looksLikeCommand(text: string): boolean {
  const t = text.toLowerCase().replace(/\b(hey|ok|okay) reality\b/, '').trim()
  if (/^(undo|redo|reset|restore)\b/.test(t)) return true
  const words = t.split(/\s+/).slice(0, 5).join(' ')
  return /\b(make|turn|set|put|give|add|remove|delete|freeze|unfreeze|select|track|change|paint|colou?r|shrink|grow|enlarge|lift|levitate|float|hide|bring|stop|transform|light|ignite|burn|let|convert|surround|extinguish|erase)\b/.test(words)
}
