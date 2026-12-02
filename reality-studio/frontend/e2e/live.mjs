// Live-mode test: types a spoken-style command sequence and checks the edit list after each step.
// With REACTOR_API_KEY set it also waits for SANA-Streaming's edited stream, then undoes everything and closes.
//   node e2e/live.mjs   (./start.sh running; optional RS_FAKE_VIDEO=/path/person.y4m)
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

const URL = process.env.RS_URL ?? 'http://localhost:5180/'
const OUT = process.env.RS_OUT ?? '/tmp/rs_live'
mkdirSync(OUT, { recursive: true })
const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required']
if (process.env.RS_FAKE_VIDEO) args.push(`--use-file-for-fake-video-capture=${process.env.RS_FAKE_VIDEO}`)
const browser = await chromium.launch({ channel: process.env.RS_CHANNEL ?? 'chrome', headless: !process.env.HEADED, args })
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } })
page.on('pageerror', (e) => console.log('[pageerror]', e.message))
await page.goto(URL)
await page.waitForFunction(() => window.__live?.useLive.getState().local, null, { timeout: 20000 })
const state = () => page.evaluate(() => window.__live.useLive.getState())
const hasKey = (await state()).available

let failed = 0
const L = (e) => e.map((x) => `${x.label} ${x.text}`)
const steps = [
  ['make my hair blonde', (e) => e.length === 1 && /blond/i.test(L(e)[0])],
  ['what should we get for lunch', (e) => e.length === 1],
  ['put a crown on my head', (e) => e.length === 2 && /crown/i.test(L(e)[1])],
  ['actually make the crown silver', (e) => e.length === 2 && /silver/i.test(L(e).join(' '))],
  ['undo that', (e) => e.length === 1],
  ['undo everything', (e) => e.length === 0],
]
for (const [i, [said, ok]] of steps.entries()) {
  await page.fill('input', said)
  await page.press('input', 'Enter')
  await page.waitForFunction((n) => {
    const st = window.__live.useLive.getState()
    return st.turns.length && st.turns.at(-1).said === n && st.turns.at(-1).reply !== '…' && !st.busy
  }, said, { timeout: 30000 })
  await page.waitForTimeout(300)
  const s = await state()
  const pass = ok(s.edits)
  if (!pass) failed++
  console.log(`${pass ? 'ok  ' : 'FAIL'} "${said}" → ${JSON.stringify(s.edits.map((x) => x.label))} ${s.error ? `(error: ${s.error})` : ''}`)
  if (i === 0 && hasKey) {
    await page.waitForFunction(() => window.__live.useLive.getState().remote, null, { timeout: 120000 }).catch(() => {})
    await page.waitForTimeout(6000)
    const r = await state()
    console.log(`reactor: phase=${r.phase} connected=${r.connected} remote=${!!r.remote} open=${r.seconds.toFixed(1)}s ${r.error ?? ''}`)
    if (!r.remote) failed++
  }
  await page.screenshot({ path: `${OUT}/${String(i + 1).padStart(2, '0')}.png` })
}
const end = await state()
if (hasKey && end.remote) { failed++; console.log('FAIL edited stream still shown after "undo everything"') }
await page.evaluate(() => window.__live.session.close?.())
console.log(hasKey ? `billed ≈ $${(end.seconds * end.usdPerSec).toFixed(3)}` : 'no REACTOR_API_KEY: streaming skipped')
await browser.close()
process.exit(failed ? 1 : 0)
