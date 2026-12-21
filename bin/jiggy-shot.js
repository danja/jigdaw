// bin/jiggy-shot.js
//
// Screenshot Jiggy in a headless Chrome, at a desktop size by default, to .screenshots/ (ignored by git), for comparing
// it with a reference DAW captured by bin/screenshot.js. Serves the working tree, so rebuild web/app.bundle.js first.
//
//   node bin/jiggy-shot.js [--preset <label>] [--tab <name>] [--width 1920] [--height 1008] [--eval <script>] [label]
//
// --preset opens one of web/presets by its menu label, --tab clicks the tab with that name (Mixer, ...), and --eval runs a
// script in the page afterwards, awaited, with a user gesture so audio may start. Prints the path written.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { withChrome, sleep, waitFor } from './chrome-session.js'
import { isMain } from './is-main.js'
import { OUT_DIR, fileName } from './screenshot.js'

const USAGE = 'usage: node bin/jiggy-shot.js [--preset <label>] [--tab <name>] [--width <px>] [--height <px>] [--eval <script>] [label]'
const VALUED = new Set(['--preset', '--tab', '--width', '--height', '--eval'])

export function parseArgs (argv) {
  const options = { width: 1920, height: 1008, label: 'jiggy' }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (VALUED.has(arg)) {
      const value = argv[++i]
      if (value === undefined) throw new Error(USAGE)
      options[arg.slice(2)] = value
    } else if (arg.startsWith('--')) throw new Error(USAGE)
    else options.label = arg
  }
  for (const key of ['width', 'height']) {
    options[key] = Number(options[key])
    if (!Number.isInteger(options[key]) || options[key] < 200) throw new Error(`${key} must be a whole number of pixels, at least 200`)
  }
  return options
}

// Run in the page. Each returns a string when it could not do what it was asked, so the caller can refuse.
const openPreset = label => `(async () => {
  const named = () => [...document.querySelectorAll('button, #preset option')].some(e => e.textContent.trim() === ${JSON.stringify(label)})
  for (let i = 0; i < 100 && !named(); i++) await new Promise(r => setTimeout(r, 100))
  // A narrow page opens on a start screen with a button per preset; a wide one has the menu.
  const button = [...document.querySelectorAll('button')].find(b => b.getClientRects().length && b.textContent.trim() === ${JSON.stringify(label)})
  const option = [...document.querySelectorAll('#preset option')].find(o => o.textContent.trim() === ${JSON.stringify(label)})
  if (button) button.click()
  else if (option) {
    document.getElementById('preset').value = option.value
    document.getElementById('presetbar').requestSubmit()
  } else return 'no preset called ' + ${JSON.stringify(label)} + '; have ' + [...document.querySelectorAll('#preset option')].map(o => o.textContent.trim()).join(', ')
  for (let i = 0; i < 300 && !window.__jigdaw?.dispatcher; i++) await new Promise(r => setTimeout(r, 100))
  return window.__jigdaw?.dispatcher ? '' : 'the preset did not start the audio runtime'
})()`

const clickTab = name => `(() => {
  const tab = [...document.querySelectorAll('[role=tab]')].find(t => t.textContent.trim() === ${JSON.stringify(name)})
  if (!tab) return 'no tab called ' + ${JSON.stringify(name)} + '; have ' + [...document.querySelectorAll('[role=tab]')].map(t => t.textContent.trim()).join(', ')
  tab.click()
  return ''
})()`

export async function shoot (options, date = new Date()) {
  const result = await withChrome(async ({ base, send, session, evaluate }) => {
    await send('Emulation.setDeviceMetricsOverride', { width: options.width, height: options.height, deviceScaleFactor: 1, mobile: options.width < 720 }, session)
    await send('Page.navigate', { url: `${base}/` }, session)
    await waitFor('the page', () => evaluate('document.readyState === "complete"'))
    const steps = []
    if (options.preset) steps.push(openPreset(options.preset))
    if (options.tab) steps.push(clickTab(options.tab))
    for (const step of steps) {
      const refusal = await evaluate(step, { gesture: true })
      if (refusal) return { code: 1, lines: [refusal] }
      await sleep(500)
    }
    if (options.eval) await evaluate(`(async () => { ${options.eval} })()`, { gesture: true })
    await sleep(1000)
    const { data } = await send('Page.captureScreenshot', { format: 'png' }, session)
    mkdirSync(OUT_DIR, { recursive: true })
    const file = join(OUT_DIR, fileName(options.label, date))
    writeFileSync(file, Buffer.from(data, 'base64'))
    return { code: 0, lines: [relative(process.cwd(), file)] }
  })
  return result
}

if (isMain(import.meta.url)) {
  let options
  try { options = parseArgs(process.argv.slice(2)) } catch (e) { console.error(e.message); process.exit(1) }
  const { code, lines } = await shoot(options)
  for (const line of lines) (code === 0 ? console.log : console.error)(line)
  process.exit(code)
}
