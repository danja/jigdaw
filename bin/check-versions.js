// bin/check-versions.js
//
// Versions of a piece, in a real Chrome and by ear: two are kept, one with the track sounding and one with it muted and Sam saying something
// else, and the piece goes between them while it plays. What comes out changes each time, the playing does not stop, Sam has its words back,
// and Undo returns.
//
//   npm run check:versions [screenshot.png]   exit 0 all of that holds, 1 it does not or the page failed, 3 Chrome is not available
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { withChrome, waitFor } from './chrome-session.js'

const result = await withChrome(async ({ base, send, session, evaluate }) => {
  const pointer = async selector => {
    const at = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 } })()`)
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 }, session)
  }
  const status = () => evaluate('document.querySelector("#versions-status").textContent')
  const lit = () => evaluate('document.querySelectorAll("#meter .on, #meter .hot").length')
  const position = () => evaluate('document.querySelector("#clock").textContent')
  const said = () => evaluate(`window.__jigdaw.dispatcher.getNodeState(window.__sam).then(s => new TextDecoder().decode(s.text))`)
  const say = words => evaluate(`window.__jigdaw.dispatcher.loadAsset(window.__sam, 'text', new TextEncoder().encode(${JSON.stringify(words)}).buffer).ok`)
  const edit = changes => evaluate(`window.__jigdaw.dispatcher.apply(${JSON.stringify(changes)})`)
  const did = async changes => { const r = await edit(changes); assert.equal(r.ok, true, r.message) }
  // The loudest the meter has been over half a second or so, since a note comes and goes.
  const loudest = async () => { let most = 0; for (let i = 0; i < 12; i++) { most = Math.max(most, await lit()); await new Promise(resolve => setTimeout(resolve, 50)) } return most }

  await send('Page.bringToFront', {}, session)
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, session)
  await send('Page.navigate', { url: `${base}/?blank&studio` }, session)
  await waitFor('the studio', () => evaluate('!!window.jigdaw?.mcp'))
  await evaluate('window.__jigdawLoad("plugins/pulse/")', { gesture: true })
  await waitFor('Pulse', () => evaluate('window.__jigdaw.dispatcher.project.nodes.length === 1'), 30000)
  const track = await evaluate('window.__jigdaw.dispatcher.project.tracks[0].id')
  await evaluate('window.__jigdaw.dispatcher.addPlugin(new URL("plugins/sam/", document.baseURI).href).then(r => { window.__sam = r.nodeId; return r.ok })')
  await waitFor('Sam', () => evaluate('!!window.__sam'), 30000)
  await did([{ op: 'addClip', track, kind: 'midi', startBeat: 0, lengthBeats: 64, notes: Array.from({ length: 64 }, (_, i) => ({ startBeat: i, lengthBeats: 0.9, pitch: 48, velocity: 110 })) }])
  assert.equal(await say('one'), true)
  await evaluate('document.querySelector("#play").click()', { gesture: true })
  await waitFor('sound', async () => (await lit()) > 1, 15000)

  await evaluate('document.querySelector("#versions summary").click()')
  await pointer('#versions-name')
  await send('Input.insertText', { text: 'Sounding' }, session)
  await pointer('#versions-keep')
  await waitFor('it to be kept', async () => (await status()) === 'Kept as Sounding.')
  await did([{ op: 'setTrackChannel', track, muted: true }])
  assert.equal(await say('two'), true)
  await pointer('#versions-keep')
  await waitFor('the other', async () => (await status()) === 'Kept as Version 2.')
  await waitFor('quiet', async () => (await loudest()) === 0, 10000)

  for (const [name, id, words, heard] of [['Sounding', 'version-1', 'one', true], ['Version 2', 'version-2', 'two', false], ['Sounding', 'version-1', 'one', true]]) {
    const before = await position()
    await pointer(`#${id}-open`)
    await waitFor(`the piece to be ${name}`, async () => (await status()) === `The piece is ${name}. Undo goes back.`, 30000)
    await waitFor(heard ? 'sound' : 'quiet', async () => ((await loudest()) > 1) === heard, 10000)
    assert.equal(await said(), words, `${name}: what Sam says`)
    assert.notEqual(await position(), before, 'it plays on')
    assert.equal(await evaluate('document.querySelector("#play").getAttribute("aria-pressed")'), 'true')
    assert.equal(await evaluate('document.activeElement.id'), `${id}-open`, 'the focus stays on the button that was pressed')
    assert.equal(await evaluate('document.querySelector("#versions-list [aria-current] button").getAttribute("aria-label")'), `Go to ${name}`)
  }
  if (process.argv[2]) { const { data } = await send('Page.captureScreenshot', {}, session); await writeFile(process.argv[2], Buffer.from(data, 'base64')) }
  await evaluate('document.querySelector("#undo").click()')
  await waitFor('Undo to go back', async () => (await said()) === 'two', 30000)
  await waitFor('quiet', async () => (await loudest()) === 0, 10000)

  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 1, mobile: true }, session)
  const phone = await evaluate(`({ page: document.documentElement.scrollWidth, low: Math.min(...[...document.querySelectorAll('#versions button, #versions input:not(.visually-hidden)')].map(e => e.getBoundingClientRect().height)) })`)
  assert.ok(phone.page <= 360 && phone.low >= 44, JSON.stringify(phone))
  return { code: 0, lines: ['Two versions were kept and gone between while the piece played: what was heard changed, a plugin had its own words back, and Undo returned'] }
})
for (const line of result.lines) console.log(line)
process.exitCode = result.code
