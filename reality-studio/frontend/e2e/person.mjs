// End-to-end test of person parts + generative scene edits (needs Claude + GEMINI_API_KEY on the backend).
//   RS_FAKE_VIDEO=/tmp/rs_person.y4m node e2e/person.mjs   (app on :5180)
// Build the fake camera from any 16:9 photo of a person, e.g. ultralytics' zidane.jpg, as a Y4M (see README).
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

const URL = process.env.RS_URL ?? 'http://localhost:5180/studio.html'
const OUT = process.env.RS_OUT ?? '/tmp/rs_person_shots'
const video = process.env.RS_FAKE_VIDEO
mkdirSync(OUT, { recursive: true })

const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
if (video) args.push(`--use-file-for-fake-video-capture=${video}`)
const browser = await chromium.launch({ channel: process.env.RS_CHANNEL ?? 'chrome', headless: !process.env.HEADED, args })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 })
page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) || /\[scene\]|\[gen\]/.test(m.text())) console.log(`[${m.type()}] ${m.text()}`) })
page.on('pageerror', (e) => console.log('[pageerror]', e.message))
await page.addInitScript(() => localStorage.setItem('reality-studio-settings', JSON.stringify({ state: { mirror: false, sounds: false, useClaude: true }, version: 0 })))
await page.goto(URL)
const sleep = (ms) => page.waitForTimeout(ms)
const shot = async (name) => { await page.screenshot({ path: `${OUT}/${name}.png` }); console.log('shot', name) }

await page.waitForFunction(() => window.__rs?.live.camera.active, null, { timeout: 20000 })
await page.waitForFunction(() => window.__rs?.live.backendState === 'ready', null, { timeout: 60000 })
await sleep(3500)
await shot('01-start')

const state = () => page.evaluate(() => {
  const { live, useScene, studio } = window.__rs
  const sc = useScene.getState()
  return {
    fps: live.fps.render,
    person: live.person ? { head: live.person.head?.map((v) => +v.toFixed(2)), v: live.person.version } : null,
    scene: sc.order.map((id) => `${id}:${sc.objects[id].effects.map((e) => `${e.kind}/${e.params.status ?? ''}${e.params.error ? `(${e.params.error})` : ''}`).join(',')}`),
    log: sc.log.slice(-1).map((c) => `${c.text} → ${c.reply} [${c.engine}/${c.status} ${c.latencyMs}ms]`)[0],
    fatal: studio.ui.fatal,
  }
})

async function command(text, waitMs = 0) {
  await page.evaluate((t) => window.__rs.studio.command(t, 'typed'), text)
  for (let i = 0; i < 100; i++) {
    const st = await state()
    if (st.log && !/thinking/.test(st.log) && st.log.startsWith(text)) break
    await sleep(150)
  }
  // generative edits: wait until nothing is pending
  const t0 = Date.now()
  while (Date.now() - t0 < waitMs) {
    const st = await state()
    if (!st.scene.some((s) => s.includes('/pending'))) break
    await sleep(500)
  }
  await sleep(1800)
  const st = await state()
  console.log(st.log, '\n   ', st.scene.join(' | '), '| person', JSON.stringify(st.person), 'fps', st.fps)
}

await command('make my hair blonde')
await shot('02-hair')
await command('make my shirt gold')
await shot('03-shirt')
await command('put a crown on me', 45000)
await shot('04-crown')
await sleep(1500)
await shot('05-crown-moved')
await command('turn the wall behind me into a starry night sky', 45000)
await shot('06-sky')
await command('turn my phone into a Spider-Man figure', 5000)
await command('undo everything')
await shot('07-undo')
console.log(JSON.stringify(await state()))
await browser.close()
