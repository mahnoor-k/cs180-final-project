// End-to-end smoke test: fake camera (Y4M) → click-select → typed demo commands → screenshots.
//   RS_FAKE_VIDEO=/tmp/rs_fake.y4m node e2e/smoke.mjs   (dev server on :5173, backend on :8765)
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

const URL = process.env.RS_URL ?? 'http://localhost:5191/studio.html'
const OUT = process.env.RS_OUT ?? '/tmp/rs_shots'
const video = process.env.RS_FAKE_VIDEO
mkdirSync(OUT, { recursive: true })

const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
if (video) args.push(`--use-file-for-fake-video-capture=${video}`)
const browser = await chromium.launch({ channel: process.env.RS_CHANNEL ?? 'chrome', headless: process.env.HEADED ? false : true, args })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 })
const logs = []
page.on('console', (m) => { const t = `[${m.type()}] ${m.text()}`; logs.push(t); if (m.type() === 'error' || m.type() === 'warning') console.log(t) })
page.on('pageerror', (e) => console.log('[pageerror]', e.message))
await page.addInitScript(() => localStorage.setItem('reality-studio-settings', JSON.stringify({ state: { mirror: false, sounds: false, useClaude: false }, version: 0 })))
await page.goto(URL)
const sleep = (ms) => page.waitForTimeout(ms)
const shot = async (name) => { await page.screenshot({ path: `${OUT}/${name}.png` }); console.log('shot', name) }

await page.waitForFunction(() => window.__rs?.live.camera.active, null, { timeout: 20000 })
await page.waitForFunction(() => window.__rs?.live.backendState === 'ready', null, { timeout: 60000 })
await sleep(1500)
await shot('01-start')

const state = () => page.evaluate(() => {
  const { live, useScene, studio } = window.__rs
  const sc = useScene.getState()
  return {
    fps: live.fps, objects: [...live.objects.values()].map((o) => ({ id: o.info.id, label: o.info.label, state: o.info.state, conf: +o.info.conf.toFixed(2), box: o.box.map((v) => +v.toFixed(2)) })),
    scene: sc.order.map((id) => ({ id, name: sc.objects[id].name, fx: sc.objects[id].effects.map((e) => e.kind) })),
    log: sc.log.slice(-3).map((c) => `${c.text} → ${c.reply} [${c.engine}/${c.status}]`), fatal: studio.ui.fatal, toast: studio.ui.toast?.text,
  }
})

async function selectNear(name) {
  const before = (await state()).scene.length
  // locate the synthetic object by colour in the *displayed* frame and click it in the same JS task, as a real
  // click would (a separate evaluate lets the display advance between locating and clicking)
  const p = await page.evaluate(async (name) => {
    const src = window.__rs.studio.renderer.source
    const W = 160, H = 90
    const c = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true })
    c.drawImage(src, 0, 0, W, H)
    const d = c.getImageData(0, 0, W, H).data
    let sx = 0, sy = 0, n = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2]
      const hit = name === 'apple' ? r > 140 && g < 70 && b < 70
        : name === 'banana' ? r > 150 && g > 140 && b < 80
        : x < W * 0.68 && r > 175 && g > 175 && b > 175 && Math.abs(r - b) < 25
      if (hit) { sx += x; sy += y; n++ }
    }
    if (!n) return null
    // snap to the hit pixel nearest the centroid (a curved banana's centroid lies outside the fruit)
    const cx = sx / n, cy = sy / n
    let best = [cx, cy], bd = Infinity
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2]
      const hit = name === 'apple' ? r > 140 && g < 70 && b < 70
        : name === 'banana' ? r > 150 && g > 140 && b < 80
        : x < W * 0.68 && r > 175 && g > 175 && b > 175 && Math.abs(r - b) < 25
      const dd = (x - cx) ** 2 + (y - cy) ** 2
      if (hit && dd < bd) { bd = dd; best = [x, y] }
    }
    const p = [(best[0] + 0.5) / W, (best[1] + 0.5) / H]
    await window.__rs.studio.selectAt(p, { source: 'click' })
    return p
  }, name)
  if (!p) { console.log('could not locate', name); return }
  for (let i = 0; i < 30 && (await state()).scene.length <= before && !(await state()).toast; i++) await sleep(100)
  const st = await state()
  const last = st.scene[st.scene.length - 1]
  // only rename a newly registered object (a failed selection must not rename the previous one)
  if (st.scene.length > before && last.name !== name) await page.evaluate(([id, n]) => { window.__rs.useScene.getState().renameObject(id, n) }, [last.id, name])
  console.log('selected', name, p.map((v) => v.toFixed(2)), st.scene.length > before ? last.id : 'FAILED', st.toast ?? '')
}

const cmd = async (text, wait = 1800) => {
  await page.evaluate((t) => window.__rs.studio.command(t, 'typed'), text)
  await sleep(wait)
  const st = await state()
  console.log('>', text, '|', st.log.at(-1))
}

await selectNear('apple')
await selectNear('mug')
await selectNear('banana')
if (process.env.RS_DEBUG) for (let k = 0; k < 10; k++) {
  console.log('T', k, await page.evaluate(() => [...window.__rs.live.objects.values()].map((o) => `${o.info.id}:${o.info.state} c${o.info.conf.toFixed(2)} a${o.info.area.toFixed(4)} ${o.info.bbox?.map((v) => v.toFixed(2)).join(',')}`).join(' | ') + ' fid ' + window.__rs.live.displayFrameId))
  await sleep(600)
}
await shot('02-selected')

if (process.env.RS_LOOKS) {
  // effect look-dev: apply one effect to every object, capture the canvas at full resolution, reset
  const looks = process.env.RS_LOOKS.split(',')
  const phrase = { gold: 'turn the X into gold', chrome: 'make the X chrome', fire: 'set the X on fire', glow: 'make the X glow',
    gone: 'make the X disappear', float: 'make the X float', glass: 'turn the X into glass', blue: 'make the X blue',
    big: 'make the X twice as large', cartoon: 'make the X a cartoon', freeze: 'freeze the X', sketch: 'turn the X into a pencil sketch' }
  for (const l of looks) {
    for (const o of ['apple', 'mug', 'banana']) await cmd((phrase[l] ?? l).replace('X', o), 400)
    await sleep(2200)
    if (process.env.RS_DEBUG) {
      for (const v of ['masks', 'source']) {
        await page.evaluate((v) => window.__rs.useSettings.setState({ devMode: true, devView: v }), v)
        await sleep(300)
        await page.locator('canvas').first().screenshot({ path: `${OUT}/dbg-${l}-${v}.png` })
      }
      await page.evaluate(() => window.__rs.useSettings.setState({ devMode: false, devView: 'final' }))
      await sleep(300)
    }
    if (process.env.RS_DEBUG) console.log(await page.evaluate(() => {
      const r = window.__rs.studio.renderer, sc = window.__rs.useScene.getState()
      return JSON.stringify({ n: r.u.n, ids: r.u.ids, surf: [...r.u.surf.slice(0, 12)].map((v) => +v.toFixed(2)), surfC: [...r.u.surfC.slice(0, 12)].map((v) => +v.toFixed(2)), hide: [...r.u.hide.slice(0, 12)], fx: sc.order.map((id) => [id, sc.objects[id].paused, sc.objects[id].effects.map((e) => e.kind + ':' + e.startedAt?.toFixed?.(1))]), live: [...window.__rs.live.objects.keys()] })
    }))
    await page.locator('canvas').first().screenshot({ path: `${OUT}/look-${l}.png` })
    console.log('look', l)
    await cmd('undo everything', 800)
  }
  await browser.close()
  process.exit(0)
}
console.log(JSON.stringify(await state(), null, 1))

await cmd('turn the banana into gold'); await shot('03-gold')
await cmd('make the mug float', 2200); await shot('04-float')
await cmd('set the apple on fire', 2200); await shot('05-fire')
await cmd('make the banana twice as large', 1800); await shot('06-big')
await cmd('make the apple glow purple'); await shot('07-glow')
await cmd('make everything disappear', 2200); await shot('08-gone')
await cmd('undo'); await shot('09-undo')
await cmd('turn the mug into glass'); await shot('10-glass')
await cmd('make the apple blue'); await shot('11-blue')
await cmd('make the banana a cartoon'); await shot('12-cartoon')
await cmd('freeze the apple'); await sleep(1500); await shot('13-freeze')
await cmd('undo everything', 2000); await shot('14-reset')

for (const v of ['masks', 'depth', 'normals', 'background', 'stages']) {
  await page.evaluate((v) => window.__rs.useSettings.getState().set({ devMode: true, devView: v }), v)
  await sleep(700); await shot(`20-dev-${v}`)
}
await page.evaluate(() => window.__rs.useSettings.getState().set({ devMode: false, devView: 'final' }))
console.log(JSON.stringify(await state(), null, 1))
await browser.close()
