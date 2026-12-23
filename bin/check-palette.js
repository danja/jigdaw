// bin/check-palette.js
//
// Find an action, in a real Chrome with real keys: `?` opens it, a few letters and Enter do a thing, the thing last worked on comes first,
// Escape puts the focus back, a plugin is added by its name, and it fits a phone.
//
//   npm run check:palette [screenshot.png]   exit 0 all of that holds, 1 it does not or the page failed, 3 Chrome is not available
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { withChrome, waitFor } from './chrome-session.js'

const result = await withChrome(async ({ base, send, session, evaluate }) => {
  const press = async (key, more = {}) => {
    const code = { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38 }[key]
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, ...(code ? { windowsVirtualKeyCode: code, ...(key === 'Enter' ? { text: '\r' } : {}) } : { text: key }), ...more }, session)
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, ...(code ? { windowsVirtualKeyCode: code } : {}), ...more }, session)
  }
  const type = text => send('Input.insertText', { text }, session)
  const opened = () => evaluate('document.querySelector("dialog.palette")?.open === true')
  const top = () => evaluate('document.querySelector(".palette [aria-selected=true]")?.textContent ?? null')
  const focused = () => evaluate('document.activeElement.id')
  const project = expression => evaluate(`(project => ${expression})(window.__jigdaw.dispatcher.project)`)
  const pointer = async selector => {
    const at = await evaluate(`(() => { const b = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 } })()`)
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 }, session)
  }
  const snap = async (path) => { const { data } = await send('Page.captureScreenshot', {}, session); await writeFile(path, Buffer.from(data, 'base64')) }
  const find = async text => { await press('?', { modifiers: 8 }); await waitFor('the list', opened); if (text) await type(text) }

  await send('Page.bringToFront', {}, session)
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, session)
  await send('Page.navigate', { url: `${base}/?blank&studio` }, session)
  await waitFor('the studio', () => evaluate('!!window.jigdaw?.mcp && document.querySelectorAll(".timeline-tools button").length > 0'))

  // A plugin by its name, with nothing but the keyboard.
  await find()
  await waitFor('the plugins', async () => { await evaluate(`(() => { const f = document.querySelector('#palette-find'); f.value = 'add pulse'; f.dispatchEvent(new Event('input')) })()`); return /^Add Pulse/.test(await top()) })
  await press('Enter')
  await waitFor('the plugin', () => project('project.nodes.length === 1'), 30000)
  assert.equal(await opened(), false)
  assert.equal(await project('project.tracks.length'), 1)

  // The track, then what can be done to it. The menu of what has the focus comes before anything is typed.
  await evaluate('document.querySelector(".show-track").focus()')
  const name = await focused()
  await find()
  assert.match(await top(), /^Rename Pulse$/)
  if (process.argv[2]) await snap(process.argv[2])
  await press('Escape')
  await waitFor('it to go', async () => !(await opened()))
  assert.equal(await focused(), name, 'Escape gives the focus back')
  await find('dupl')
  await press('Enter')
  await waitFor('the copy', () => project('project.tracks.length === 2'), 30000)
  await find('undo')
  await press('Enter')
  await waitFor('one step back', () => project('project.tracks.length === 1'))

  // The same from the button, whose press takes the focus from the track.
  await evaluate('document.querySelector(".show-track").focus()')
  await pointer('#palette-open')
  await waitFor('the list', opened)
  assert.match(await top(), /^Rename/)
  await press('ArrowDown')
  assert.doesNotMatch(await top(), /^Rename/)
  assert.equal(await focused(), 'palette-find', 'the arrows leave the focus in the field')
  await press('Escape')

  // The buttons of a panel behind another tab, and of the piano roll once a clip is open in it.
  assert.equal(await evaluate(`window.__jigdaw.dispatcher.apply([{ op: 'addClip', kind: 'midi', track: window.__jigdaw.dispatcher.project.tracks[0].id, startBeat: 0, lengthBeats: 4, notes: [{ startBeat: 0.1, lengthBeats: 1, pitch: 60, velocity: 100 }] }]).ok`), true)
  await find('quantize')
  assert.doesNotMatch(String(await top()), /piano roll/, 'no clip is open')
  await press('Escape')
  await waitFor('it to go', async () => !(await opened()))
  await waitFor('the clip', () => evaluate('document.querySelector(".clip-midi") !== null'))
  await evaluate('document.querySelector(".clip-midi").focus()')
  await press('Enter')
  await waitFor('the piano roll', () => evaluate('document.querySelector("#roll-quantize")?.getClientRects().length > 0'))
  await find('quantize')
  assert.match(await top(), /^Quantize piano roll/)
  await press('Enter')
  await waitFor('the note on the grid', () => project('project.clips[0].notes[0].startBeat === 0'))
  await find('pan pulse')
  await press('Enter')
  assert.equal(await focused(), await evaluate('document.querySelector("#mixer-panel [id$=-pan]").id'))
  assert.equal(await evaluate('document.activeElement.getClientRects().length > 0'), true)
  await evaluate('document.querySelector("#tab-arrangement").click()')

  // A question mark typed into a field is a question mark.
  await evaluate('document.querySelector("#signature").focus()')
  await press('?', { modifiers: 8 })
  assert.equal(await opened(), false)

  // A field: Enter goes to it.
  await evaluate('document.activeElement.blur()')
  await find('theme')
  await press('Enter')
  assert.equal(await focused(), 'theme-choice')
  assert.equal(await evaluate('document.querySelector("#theme-choice").getClientRects().length > 0'), true)

  // A phone, by touch.
  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 1, mobile: true }, session)
  await pointer('#palette-open')
  await waitFor('the list on a phone', opened)
  await type('mixer')
  const box = await evaluate(`(() => { const d = document.querySelector('.palette'), b = d.getBoundingClientRect(), l = d.querySelector('ul')
    return { left: b.left, right: b.right, page: document.documentElement.scrollWidth, over: l.scrollWidth - l.clientWidth, row: Math.min(...[...d.querySelectorAll('li, button, input')].map(e => e.getBoundingClientRect().height)) } })()`)
  assert.ok(box.left >= 0 && box.right <= 360 && box.page <= 360 && box.over <= 0, JSON.stringify(box))
  assert.ok(box.row >= 44, `a row is ${box.row}px high`)
  if (process.argv[2]) await snap(process.argv[2].replace(/(\.png)?$/, '-phone.png'))
  await pointer('.palette li')
  await waitFor('the mixer', () => evaluate('document.querySelector("#tab-mixer").getAttribute("aria-selected") === "true"'))
  return { code: 0, lines: ['Find an action opens by key and by button, runs what it finds, gives the focus back and fits a phone'] }
})
for (const line of result.lines) console.log(line)
process.exitCode = result.code
