// bin/check-chains.js
//
// Kept chains in a real Chrome, by hand and by ear, over the browser's own IndexedDB: the effects of one track are kept from its FX window and put
// on another that is playing, which falls silent since the kept Boost is turned right down, and Undo brings it back. The page is loaded again, and
// the chains are still there: one is heard in Add a track and added, an agent's tools list and use it, and the window fits a phone.
//
//   npm run check:chains [wide.png] [phone.png]   exit 0 all of that holds, 1 it does not or the page failed, 3 Chrome is not available
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { withChrome, waitFor } from './chrome-session.js'

const result = await withChrome(async ({ base, send, session, evaluate }) => {
  const press = async selector => {
    const at = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); const p = { x: b.x + b.width / 2, y: b.y + b.height / 2 }; const top = document.elementFromPoint(p.x, p.y); return { ...p, reached: e === top || e.contains(top) } })()`)
    assert.ok(at.reached, `${selector} can be pressed`)
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 }, session)
  }
  const drawn = selector => evaluate(`(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length ?? 0) > 0`)
  const says = () => evaluate('document.querySelector(".fx-status").textContent')
  const lit = () => evaluate('document.querySelectorAll("#meter .on, #meter .hot").length')
  const loudest = async () => { let most = 0; for (let i = 0; i < 12; i++) { most = Math.max(most, await lit()); await new Promise(resolve => setTimeout(resolve, 50)) } return most }
  const hears = (what, wanted) => waitFor(what, async () => ((await loudest()) > 1) === wanted, 12000)
  const did = async (what, expression) => { const r = await evaluate(expression, { gesture: true }); assert.equal(r.ok, true, `${what}: ${r.message ?? r.error}`); return r }
  const load = async (name, track) => {
    const { trackId, nodeId } = await did(name, `window.__jigdaw.dispatcher.addPlugin(new URL('plugins/${name}/', document.baseURI).href, ${JSON.stringify(track ? { track } : {})}).then(({ ok, message, trackId, nodeId }) => ({ ok, message, trackId, nodeId }))`)
    return { trackId, nodeId }
  }
  const apply = changes => did(changes[0].op, `window.__jigdaw.dispatcher.apply(${JSON.stringify(changes)})`)
  const plugins = track => evaluate(`window.__jigdaw.dispatcher.project.nodes.filter(n => n.track === ${JSON.stringify(track)}).map(n => n.label)`)
  const fxOf = async (track, kept) => {
    await evaluate('document.querySelector("#tab-mixer").click()')
    await waitFor('the FX button', () => drawn(`#strip-${track}-fx`))
    await press(`#strip-${track}-fx`)
    await waitFor('the FX window', () => drawn('.fx-editor .fx-kept'))
    if (kept > 0) await waitFor('the chains to be listed', () => evaluate(`document.querySelectorAll('#chain-pick option').length === ${kept}`))
  }
  const open = async () => {
    await send('Page.navigate', { url: `${base}/?blank&studio` }, session)
    await waitFor('the studio', () => evaluate('!!window.jigdaw?.mcp && !!document.querySelector("#tab-mixer")'))
  }

  await send('Page.bringToFront', {}, session)
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, session)
  await open()
  await evaluate('window.__jigdawLoad("plugins/pulse/")', { gesture: true })
  await waitFor('Pulse', () => evaluate('window.__jigdaw.dispatcher.project.nodes.length === 1'), 30000)
  const one = await evaluate('window.__jigdaw.dispatcher.project.nodes.map(n => ({ trackId: n.track, nodeId: n.id }))[0]')
  const boost = await load('boost', one.trackId)
  await apply([{ op: 'addConnection', from: { node: one.nodeId, portIndex: 0 }, to: { node: boost.nodeId, portIndex: 0 }, signalKind: 'http://purl.org/stuff/transmissions/Audio' }])
  await did('gain', `window.__jigdaw.dispatcher.setParameter(${JSON.stringify(boost.nodeId)}, 'gain', 0)`)
  const two = await load('pulse')
  await apply([{ op: 'addClip', track: two.trackId, kind: 'midi', startBeat: 0, lengthBeats: 64, notes: Array.from({ length: 64 }, (_, i) => ({ startBeat: i, lengthBeats: 0.9, pitch: 48, velocity: 110 })) }])

  // Keep the effects alone, then the whole track.
  await fxOf(one.trackId, 0)
  assert.equal(await drawn('#chain-after'), false, 'nothing to use before anything is kept')
  await press('#chain-name')
  await send('Input.insertText', { text: 'Hush' }, session)
  await press('#chain-effects-only')
  await press('#chain-keep')
  await waitFor('it to be kept', async () => (await says()) === 'Kept Hush: Boost.')
  assert.equal(await evaluate('document.activeElement.id'), 'chain-name', 'the focus is back on the name')
  await press('#chain-effects-only')
  await send('Input.insertText', { text: 'nothing' }, session)
  await evaluate('document.querySelector("#chain-name").value = "Dusty"')
  await press('#chain-keep')
  await waitFor('the other', async () => (await says()) === 'Kept Dusty: Pulse, Boost.')
  await press('.fx-done')
  await waitFor('the window to shut', async () => !(await drawn('.fx-editor')))

  // Put the effects on the track that is playing: it goes through them, and is silent. Undo, and it is not.
  await evaluate('document.querySelector("#play").click()', { gesture: true })
  await hears('the second track', true)
  await fxOf(two.trackId, 2)
  await evaluate('(() => { const p = document.querySelector("#chain-pick"); p.value = "Hush"; p.dispatchEvent(new Event("change", { bubbles: true })) })()')
  if (process.argv[2]) { const { data } = await send('Page.captureScreenshot', {}, session); await writeFile(process.argv[2], Buffer.from(data, 'base64')) }
  await press('#chain-after')
  await waitFor('Hush to be on the track', async () => /^Hush is on the track/.test(await says()), 30000)
  assert.deepEqual(await plugins(two.trackId), ['Pulse', 'Boost'])
  assert.equal(await evaluate('document.activeElement.id'), 'chain-after', 'the focus stays on the button that was pressed')
  await hears('silence through Hush', false)
  assert.equal(await evaluate('document.querySelector("#play").getAttribute("aria-pressed")'), 'true', 'it plays on')
  await press('.fx-done')
  await evaluate('document.querySelector("#undo").click()')
  await hears('the track without it', true)
  assert.deepEqual(await plugins(two.trackId), ['Pulse'])
  await evaluate('document.querySelector("#stop").click()')

  // Another visit. The chains are there, and the one that plays is a sound.
  await open()
  await evaluate('document.querySelector("#palette-open").click()', { gesture: true })
  await waitFor('the chains in Find an action', () => evaluate('[...document.querySelectorAll("[role=option]")].some(o => o.textContent.includes("Add Dusty"))'), 20000).catch(async () => {
    await send('Input.insertText', { text: 'dusty' }, session)
    await waitFor('the chain when it is typed', () => evaluate('[...document.querySelectorAll("[role=option]")].some(o => o.textContent.includes("Add Dusty"))'))
  })
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, session)
  await waitFor('it to shut', async () => !(await evaluate('!!document.querySelector("dialog[open]")')))
  await evaluate('document.querySelector("[data-icon=addTrack], #add-track, .timeline-tools button[aria-label*=\'Add track\' i], .timeline-tools button[aria-label*=\'Add a track\' i]").click()', { gesture: true })
  await waitFor('Your chains', () => evaluate('document.querySelector(".chooser h3")?.textContent === "Your chains"'))
  assert.equal(await evaluate('!!document.querySelector("[aria-label=\'Hear Hush\']")'), false, 'a chain with no instrument is not a sound')
  await press('[aria-label="Add Dusty"]')
  await waitFor('Dusty on a track', () => evaluate('window.__jigdaw?.dispatcher?.project.nodes.length === 2'), 30000)
  const added = await evaluate('(() => { const { project } = window.__jigdaw.dispatcher; const [t] = project.tracks; return { label: t.label, plays: project.node(t.midiInput)?.label, gain: project.nodes.find(n => n.label === "Boost").settings.get("gain"), steps: window.__jigdaw.dispatcher.history().done.length } })()')
  assert.deepEqual(added, { label: 'Dusty', plays: 'Pulse', gain: 0, steps: 1 })

  // The same chains, through an agent's tools.
  const tool = (name, args = {}) => evaluate(`window.jigdaw.mcp.tools.find(t => t.name === ${JSON.stringify(name)}).handler(${JSON.stringify(args)})`)
  assert.deepEqual((await tool('chain_list')).chains.map(c => [c.name, c.plugins, c.plays]), [['Dusty', ['Pulse', 'Boost'], true], ['Hush', ['Boost'], false]])
  const used = await tool('chain_use', { name: 'Hush', trackId: 'master' })
  assert.equal(used.ok, true, used.error)
  assert.deepEqual(await plugins('master'), ['Boost'])

  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 1, mobile: true }, session)
  await fxOf(await evaluate('window.__jigdaw.dispatcher.project.tracks[0].id'), 2)
  const phone = await evaluate(`(() => {
    const seen = [...document.querySelectorAll('.fx-kept button, .fx-kept input:not([type=checkbox]), .fx-kept select, .fx-only')].filter(e => e.getClientRects().length)
    const box = document.querySelector('.fx-editor').getBoundingClientRect()
    return { page: document.documentElement.scrollWidth, count: seen.length, low: Math.min(...seen.map(e => e.getBoundingClientRect().height)), out: seen.filter(e => { const b = e.getBoundingClientRect(); return b.left < box.left || b.right > box.right }).length }
  })()`)
  assert.ok(phone.page <= 360 && phone.count >= 6 && phone.low >= 44 && phone.out === 0, JSON.stringify(phone))
  if (process.argv[3]) { const { data } = await send('Page.captureScreenshot', {}, session); await writeFile(process.argv[3], Buffer.from(data, 'base64')) }
  await press('#chain-forget')
  await waitFor('one to be deleted', async () => /^Deleted the kept chain/.test(await says()))
  assert.equal((await tool('chain_list')).chains.length, 1)
  return { code: 0, lines: ['A track\'s effects were kept, heard on another track and undone, and the chains were there on the next visit, for the person and for an agent'] }
})
for (const line of result.lines) console.log(line)
process.exitCode = result.code
