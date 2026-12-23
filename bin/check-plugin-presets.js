// bin/check-plugin-presets.js
//
// A plugin's presets, and A and B, in a real Chrome, by hand and by ear, over the browser's own IndexedDB: a Boost that silences what is playing is put on B
// and gone to and fro with real presses, which is heard and leaves one step in the history; it is kept as a preset, which is there on the next visit for a
// person and for an agent; and the bar fits a phone. (The bundled tunes are called presets as well, and are not this.)
//
//   npm run check:plugin-presets [wide.png] [phone.png]   exit 0 all of that holds, 1 it does not or the page failed, 3 Chrome is not available
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { withChrome, waitFor } from './chrome-session.js'

const result = await withChrome(async ({ base, send, session, evaluate }) => {
  const press = async selector => {
    const at = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); const p = { x: b.x + b.width / 2, y: b.y + b.height / 2 }; const top = document.elementFromPoint(p.x, p.y); return { ...p, reached: e === top || e.contains(top) } })()`)
    assert.ok(at.reached, `${selector} can be pressed`)
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 }, session)
  }
  const key = async (name, code, text) => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code, ...(type === 'keyDown' && text ? { text } : {}) }, session)
  }
  const drawn = selector => evaluate(`(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length ?? 0) > 0`)
  const shot = async path => { const { data } = await send('Page.captureScreenshot', {}, session); await writeFile(path, Buffer.from(data, 'base64')) }
  const lit = () => evaluate('document.querySelectorAll("#meter .on, #meter .hot").length')
  const loudest = async () => { let most = 0; for (let i = 0; i < 12; i++) { most = Math.max(most, await lit()); await new Promise(resolve => setTimeout(resolve, 50)) } return most }
  const hears = (what, wanted) => waitFor(what, async () => ((await loudest()) > 1) === wanted, 12000)
  const did = async (what, expression) => { const r = await evaluate(expression, { gesture: true }); assert.equal(r.ok, true, `${what}: ${r.message ?? r.error}`); return r }
  const apply = changes => did(changes[0].op, `window.__jigdaw.dispatcher.apply(${JSON.stringify(changes)})`)
  const steps = () => evaluate('window.__jigdaw.dispatcher.history().done')
  const pressed = side => evaluate(`document.querySelector('#${bar}-compare-${side}').getAttribute('aria-pressed') === 'true'`)
  const load = (name, options = {}) => did(name, `window.__jigdaw.dispatcher.addPlugin(new URL('plugins/${name}/', document.baseURI).href, ${JSON.stringify(options)}).then(({ ok, message, trackId, nodeId }) => ({ ok, message, trackId, nodeId }))`)
  const open = async () => {
    await send('Page.navigate', { url: `${base}/?blank&studio` }, session)
    await waitFor('the studio', () => evaluate('!!window.jigdaw?.mcp && !!document.querySelector("#tab-mixer")'))
  }
  const tool = (name, args = {}) => did(name, `window.jigdaw.mcp.tools.find(t => t.name === ${JSON.stringify(name)}).handler(${JSON.stringify(args)})`)
  let bar

  await send('Page.bringToFront', {}, session)
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, session)
  await open()
  await evaluate('window.__jigdawLoad("plugins/pulse/")', { gesture: true })
  await waitFor('Pulse', () => evaluate('window.__jigdaw.dispatcher.project.nodes.length === 1'), 30000)
  const synth = await evaluate('window.__jigdaw.dispatcher.project.nodes.map(n => ({ trackId: n.track, nodeId: n.id }))[0]')
  const boost = await load('boost', { track: synth.trackId })
  await apply([
    { op: 'addConnection', from: { node: synth.nodeId, portIndex: 0 }, to: { node: boost.nodeId, portIndex: 0 }, signalKind: 'http://purl.org/stuff/transmissions/Audio' },
    { op: 'addClip', track: synth.trackId, kind: 'midi', startBeat: 0, lengthBeats: 256, notes: Array.from({ length: 256 }, (_, i) => ({ startBeat: i, lengthBeats: 0.9, pitch: 48, velocity: 110 })) }
  ])
  bar = `panel-${boost.nodeId}`
  await evaluate('document.querySelector("#tab-tracks").click()')
  await waitFor('the bar', () => drawn(`#${bar}-compare-B`))
  assert.deepEqual([await drawn(`#${bar}-preset`), await drawn(`#${bar}-preset-delete`), await drawn(`#${bar}-compare-copy`)], [false, false, false], 'nothing is offered that can do nothing')

  // B is silence. To and fro is heard while it plays, and is one step.
  await evaluate('document.querySelector("#play").click()', { gesture: true })
  await hears('A', true)
  await press(`#${bar}-compare-B`)
  await waitFor('B', () => pressed('B'))
  await did('gain', `window.__jigdaw.dispatcher.setParameter(${JSON.stringify(boost.nodeId)}, 'gain', 0)`)
  await hears('silence on B', false)
  const before = (await steps()).length
  for (const [side, sound] of [['A', true], ['B', false], ['A', true]]) {
    await press(`#${bar}-compare-${side}`)
    await waitFor(side, () => pressed(side))
    await hears(`${side} to be ${sound ? 'heard' : 'silent'}`, sound)
    assert.equal(await evaluate('document.activeElement.id'), `${bar}-compare-${side}`, 'the focus stays on the side pressed')
  }
  assert.equal((await steps()).length, before + 1, 'to and fro is one step')
  assert.equal(await evaluate('document.querySelector("#play").getAttribute("aria-pressed")'), 'true', 'it plays on')
  // By keyboard, from A to B and back.
  await key('Tab', 9)
  assert.equal(await evaluate('document.activeElement.id'), `${bar}-compare-B`)
  await key('Enter', 13, '\r')
  await waitFor('B by keyboard', () => pressed('B'))
  await evaluate('document.querySelector("#undo").click()')
  await waitFor('Undo to take back the gain, on B', () => evaluate(`window.__jigdaw.dispatcher.project.node(${JSON.stringify(boost.nodeId)}).settings.get('gain') === undefined`))
  assert.equal(await pressed('B'), true)
  await evaluate('document.querySelector("#redo").click()')
  await hears('silence again', false)
  await evaluate('document.querySelector("#stop").click()')

  // Kept, by typing.
  await press(`#${bar}-preset-save`)
  assert.equal(await evaluate('document.activeElement.id'), `${bar}-preset-name`)
  await send('Input.insertText', { text: 'Hush' }, session)
  await key('Enter', 13, '\r')
  await waitFor('it to be the preset shown', () => evaluate(`document.querySelector('#${bar}-preset').selectedOptions[0]?.textContent === 'Hush'`))
  assert.ok(await drawn(`#${bar}-preset`) && await drawn(`#${bar}-preset-delete`) && !(await drawn(`#${bar}-preset-name`)))
  assert.equal(await evaluate('document.activeElement.id'), `${bar}-preset-save`, 'the focus is not lost with the form')
  if (process.argv[2]) await shot(process.argv[2])

  // Another visit, another Boost, in the FX window.
  await open()
  await evaluate('window.__jigdawLoad("plugins/boost/")', { gesture: true })
  await waitFor('Boost', () => evaluate('window.__jigdaw?.dispatcher?.project.nodes.length === 1'), 30000)
  const again = await evaluate('window.__jigdaw.dispatcher.project.nodes.map(n => ({ trackId: n.track, nodeId: n.id }))[0]')
  const gain = () => evaluate(`window.__jigdaw.dispatcher.project.node(${JSON.stringify(again.nodeId)}).settings.get('gain') ?? null`)
  await evaluate('document.querySelector("#tab-mixer").click()')
  await waitFor('the FX button', () => drawn(`#strip-${again.trackId}-fx`))
  await press(`#strip-${again.trackId}-fx`)
  await waitFor('the FX window', () => drawn('.fx-editor .fx-chain li button'))
  await evaluate(`[...document.querySelectorAll('.fx-editor .fx-chain li button')].find(b => /Boost/.test(b.getAttribute('aria-label') ?? b.textContent) && /control/i.test((b.getAttribute('aria-label') ?? '') + b.title + b.textContent)).click()`)
  bar = `fx-panel-${again.nodeId}`
  await waitFor('the preset to be offered', () => drawn(`#${bar}-preset`))
  assert.equal(await gain(), null)
  // Chosen from the keyboard, as a closed menu is on Linux and Windows.
  await evaluate(`document.querySelector('#${bar}-preset').focus()`)
  await key('ArrowDown', 40)
  await waitFor('Hush to be used', async () => (await gain()) === 0)
  assert.deepEqual((await steps()).slice(1), ['Use preset Hush'], 'one step after the one that loaded it')
  // Escape gives up naming, and does not shut the window.
  await press(`#${bar}-preset-save`)
  await key('Escape', 27)
  assert.deepEqual([await drawn(`#${bar}-preset-name`), await drawn('.fx-editor')], [false, true])

  // The same, for an agent, and its own idea on B for the person to press.
  assert.deepEqual((await tool('preset_list', { nodeId: again.nodeId })).presets.map(p => [p.name, p.settings.gain, p.by]), [['Hush', 0, null]])
  assert.equal((await tool('plugin_compare', { nodeId: again.nodeId, to: 'B' })).side, 'B')
  await tool('parameter_set', { nodeId: again.nodeId, symbol: 'gain', value: 1.5 })
  await waitFor('the page to say B', () => pressed('B'))
  await press(`#${bar}-compare-A`)
  await waitFor('A', async () => (await gain()) === 0)

  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 1, mobile: true }, session)
  await press(`#${bar}-preset-save`)
  const phone = await evaluate(`(() => {
    const bar = document.querySelector('.fx-editor .preset-bar')
    const seen = [...bar.querySelectorAll('button, input, select')].filter(e => e.getClientRects().length)
    const box = document.querySelector('.fx-editor').getBoundingClientRect()
    return { page: document.documentElement.scrollWidth, count: seen.length, low: Math.min(...seen.map(e => Math.min(e.getBoundingClientRect().height, e.getBoundingClientRect().width))),
      text: parseFloat(getComputedStyle(bar.querySelector('input')).fontSize), out: seen.filter(e => { const b = e.getBoundingClientRect(); return b.left < box.left || b.right > box.right }).length }
  })()`)
  assert.ok(phone.page <= 360 && phone.count >= 7 && phone.low >= 44 && phone.text >= 16 && phone.out === 0, JSON.stringify(phone))
  if (process.argv[3]) await shot(process.argv[3])
  await press(`#${bar}-preset-cancel`)
  await press(`#${bar}-preset-delete`)
  await waitFor('it to be deleted', async () => !(await drawn(`#${bar}-preset`)))
  assert.equal((await tool('preset_list', { nodeId: again.nodeId })).presets.length, 0)
  return { code: 0, lines: ['Two settings of a plugin were heard to and fro, by hand and by keyboard, for one step in the history, and one was there as a preset on the next visit, for the person and for an agent'] }
})
for (const line of result.lines) console.log(line)
process.exitCode = result.code
