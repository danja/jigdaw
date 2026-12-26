// bin/check-razor.js
//
// The razor area in a real Chrome, drawn with a real press and drag over clips, by touch, and from a track's menu with the keyboard. What the edits
// do to every kind of clip is tests/model/RazorEdit.test.js; this is that a hand can reach them, and that the focus stays.
//
//   RAZOR_SHOT=<file.png> saves a picture of an area over two tracks.
//
//   npm run check:razor     exit 0 all of that holds, 1 it does not or the page failed, 3 Chrome is not available
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { withChrome, waitFor } from './chrome-session.js'

const result = await withChrome(async ({ send, session, evaluate, base }) => {
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false }, session)
  await send('Page.navigate', { url: `${base}/?blank&studio` }, session)
  await waitFor('studio', () => evaluate('!!window.jigdaw?.mcp'))
  await evaluate("window.jigdaw.mcp.call('track_add', {}).then(r => { if (!r.ok) throw new Error(r.error) })", { gesture: true })
  await evaluate(`(() => { const d = window.__jigdaw.dispatcher, t0 = d.project.tracks[0].id
    const notes = [0, 1, 2, 3, 4, 5, 6, 7].map(startBeat => ({ startBeat, lengthBeats: 1, pitch: 60, velocity: 90 }))
    const r = d.apply([
      { op: 'setTrack', id: t0, label: 'One' }, { op: 'addTrack', id: 'two', label: 'Two' }, { op: 'addTrack', id: 'three', label: 'Three' },
      ...[t0, 'two', 'three'].map(track => ({ op: 'addClip', track, kind: 'midi', startBeat: 0, lengthBeats: 8, notes }))
    ])
    if (!r.ok) throw new Error(r.message) })()`)
  const clips = () => evaluate(`(() => { const p = window.__jigdaw.dispatcher.project
    return Object.fromEntries(p.tracks.map(t => [t.label, p.clips.filter(c => c.track === t.id).map(c => [c.startBeat, c.lengthBeats]).sort((a, b) => a[0] - b[0])])) })()`)
  const whole = await clips()
  assert.deepEqual(whole, { One: [[0, 8]], Two: [[0, 8]], Three: [[0, 8]] })
  const label = () => evaluate("document.getElementById('razor-area')?.getAttribute('aria-label') ?? null")
  const focus = () => evaluate('document.activeElement.id')
  /** Where a beat of a track is on the screen, a little under the top of its lane. */
  const at = (track, beat) => evaluate(`(() => { const p = window.__jigdaw.dispatcher.project, id = p.tracks.find(t => t.label === ${JSON.stringify(track)}).id
    const row = document.querySelector('.timeline-row[data-track="' + id + '"]'), lane = row.querySelector('.timeline-lane'), b = lane.getBoundingClientRect()
    const clip = lane.querySelector('.clip:not(.nothing)'), c = p.clips.find(c => 'clip-' + c.id === clip.id), box = clip.getBoundingClientRect()
    return { x: b.left + ${beat} * box.width / c.lengthBeats, y: b.top + Math.min(25, b.height / 2) } })()`)
  const mouse = (type, { x, y }, more = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...more }, session)
  const key = async (name, code, modifiers = 0) => { for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: name, code: name.length === 1 ? `Key${name.toUpperCase()}` : name, windowsVirtualKeyCode: code, modifiers }, session) }
  const drag = async (from, to) => {
    await mouse('mousePressed', from)
    for (const part of [0.3, 0.7, 1]) await mouse('mouseMoved', { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part })
    await mouse('mouseReleased', to)
  }
  const pressTool = () => evaluate("[...document.querySelectorAll('.timeline-tools button')].find(b => b.getAttribute('aria-label') === 'Razor').click()")
  const undo = () => evaluate('window.__jigdaw.dispatcher.undo()')
  // Not where the last test scrolled it.
  await evaluate("document.querySelector('.timeline').scrollIntoView({ block: 'start' }); window.scrollBy(0, -80)")

  await pressTool()
  await drag(await at('One', 2), await at('Two', 5))
  assert.equal(await label(), 'Razor area, bar 1 beat 3 to bar 2 beat 2, on One, Two', 'a drag over clips on two tracks')
  assert.deepEqual(await clips(), whole, 'drawing it changes nothing')
  assert.equal(await focus(), 'razor-area', 'and the keys reach it')
  const drawn = await evaluate("[...document.querySelectorAll('.razor')].map(e => { const b = e.getBoundingClientRect(), l = e.parentElement.getBoundingClientRect(); return Math.round(b.left - l.left) + ' ' + Math.round(b.width) + ' ' + (b.height > 20) })")
  assert.ok(drawn.length === 2 && drawn[0] === drawn[1] && drawn[0].endsWith('true'), `drawn the same on both: ${drawn}`)
  if (process.env.RAZOR_SHOT) writeFileSync(process.env.RAZOR_SHOT, Buffer.from((await send('Page.captureScreenshot', {}, session)).data, 'base64'))

  await key('Delete', 46)
  const gap = { One: [[0, 2], [5, 3]], Two: [[0, 2], [5, 3]], Three: [[0, 8]] }
  assert.deepEqual(await clips(), gap, 'Delete takes the middle out of both')
  assert.equal(await focus(), 'razor-area', 'the redraw keeps the focus')
  await undo()
  assert.deepEqual(await clips(), whole, 'one undo puts it back')
  await key('s', 83)
  assert.deepEqual((await clips()).One, [[0, 2], [2, 3], [5, 3]], 'S cuts at both edges')
  await undo()
  await key('ArrowRight', 39, 8)
  assert.match(await label(), /to bar 2 beat 3, on One, Two/, 'Shift with Right stretches it')
  await key('ArrowLeft', 37, 8)
  await key('x', 88, 2)
  assert.deepEqual(await clips(), gap, 'Ctrl+X cuts')
  await evaluate("document.getElementById('stop')?.click()")
  await key('v', 86, 2)
  assert.deepEqual((await clips()).Two, [[0, 2], [0, 3], [5, 3]], 'Ctrl+V pastes both tracks at the playhead')
  await undo(); await undo()

  // A press on the area opens its actions, and Export starts with its two tracks.
  const middle = await at('One', 3.5)
  await mouse('mousePressed', middle); await mouse('mouseReleased', middle)
  const items = await evaluate("[...document.querySelectorAll('.context-menu button')].map(b => b.textContent)")
  assert.ok(items.some(t => t.startsWith('Split at both edges')) && items.some(t => t.startsWith('Export')), `its actions: ${items}`)
  await evaluate("[...document.querySelectorAll('.context-menu button')].find(b => b.textContent.startsWith('Export')).click()")
  await waitFor('the export dialog', () => evaluate("!!document.querySelector('.render-options[open]')"))
  assert.deepEqual(await evaluate("[...document.querySelectorAll('[name=batch-part]:checked')].map(b => b.value)"), ['area'])
  assert.equal(await evaluate("document.querySelectorAll('[name=batch-part][value=area]').length"), 1)
  await evaluate("[...document.querySelectorAll('.render-options button')].find(b => b.textContent === 'Cancel').click()")

  // A drag on the area takes what is in it along: later and a track down, then a copy with Ctrl, and Escape leaves it.
  await drag(await at('One', 3), await at('Two', 13))
  assert.equal(await label(), 'Razor area, bar 4 beat 1 to bar 4 beat 4, on Two, Three', 'the area goes with it')
  assert.deepEqual(await clips(), { One: gap.One, Two: [...gap.Two, [12, 3]], Three: [[0, 8], [12, 3]] }, 'a drag on the area moves what is in it')
  assert.equal(await evaluate("document.querySelectorAll('.context-menu:not([hidden])').length"), 0, 'and opens no menu')
  await undo()
  assert.deepEqual(await clips(), whole, 'as one undo')
  await pressTool()
  await key('Escape', 27)
  await pressTool()
  await drag(await at('One', 2), await at('Two', 5))
  await pressTool()
  const there = await at('One', 13)
  await mouse('mousePressed', await at('One', 3)); await mouse('mouseMoved', there); await mouse('mouseReleased', there, { modifiers: 2 })
  assert.deepEqual((await clips()).Two, [[0, 8], [12, 3]], 'Ctrl puts a copy there, with the tool off too')
  await undo()
  const back = await at('One', 13)
  await mouse('mousePressed', back); await mouse('mouseMoved', await at('One', 20)); await key('Escape', 27); await mouse('mouseReleased', back)
  assert.match(await label(), /^Razor area, bar 4 beat 1 to/, 'Escape during a move')
  assert.deepEqual(await clips(), whole)
  await pressTool()
  await drag(await at('Three', 2), await at('Three', 5))
  await drag(await at('One', 2), await at('Two', 5))
  await key('Delete', 46, 10)
  assert.deepEqual(await clips(), { One: [[0, 2], [2, 3]], Two: [[0, 2], [2, 3]], Three: [[0, 8]] }, 'Ctrl+Shift+Delete closes the gap')
  await undo()

  // Automation stays until it is asked for, and then goes with a move, in the same undo.
  const { nodeId } = await evaluate(`window.__jigdaw.dispatcher.addPlugin('${base}/plugins/monochord/', { track: window.__jigdaw.dispatcher.project.tracks[0].id })`, { gesture: true })
  assert.ok(nodeId, 'a plugin to automate')
  await evaluate(`(() => { const d = window.__jigdaw.dispatcher, port = d.engineNode(${JSON.stringify(nodeId)}).profile.ports.find(p => p.maximum > p.minimum && !p.enumeration)
    const at = u => port.minimum + u * (port.maximum - port.minimum)
    const r = d.apply([{ op: 'addEnvelope', id: 'env', target: { node: ${JSON.stringify(nodeId)}, symbol: port.symbol }, points: [{ atBeat: 0, value: at(0), curve: 'step' }, { atBeat: 3, value: at(1), curve: 'step' }, { atBeat: 4, value: at(0), curve: 'step' }] }])
    if (!r.ok) throw new Error(r.message) })()`)
  const points = () => evaluate("window.__jigdaw.dispatcher.project.envelopes.find(e => e.id === 'env').points.map(p => p.atBeat)")
  await drag(await at('One', 2), await at('One', 5))
  await drag(await at('One', 3), await at('One', 13))
  assert.deepEqual(await points(), [0, 3, 4], 'automation stays')
  await undo()
  await key('Escape', 27)
  await drag(await at('One', 2), await at('One', 5))
  const press = await at('One', 3)
  await mouse('mousePressed', press); await mouse('mouseReleased', press)
  await evaluate("[...document.querySelectorAll('.context-menu [role=menuitemcheckbox]')].find(b => b.textContent.startsWith('Take automation along')).click()")
  await drag(await at('One', 3), await at('One', 13))
  assert.deepEqual(await points(), [0, 3, 4, 13, 14], 'it goes with the area')
  await undo()
  assert.deepEqual(await points(), [0, 3, 4], 'and comes back in the same undo')
  await key('Escape', 27)
  await drag(await at('One', 2), await at('One', 5))
  await key('c', 67, 2)
  await evaluate("document.getElementById('stop')?.click()")
  await key('v', 86, 2)
  assert.deepEqual(await points(), [0, 1, 2, 3, 4], 'Ctrl+C and Ctrl+V take it to the playhead')
  await undo()
  await key('x', 88, 2)
  await key('v', 86, 2)
  assert.deepEqual(await points(), [0, 1, 2, 3, 4], 'and so does Ctrl+X')
  await undo(); await undo()
  assert.deepEqual(await points(), [0, 3, 4])
  await key('Escape', 27)
  await drag(await at('One', 2), await at('Two', 5))

  // Escape in the middle of a drag puts the old area back; a press beside it lets it go, and opens no clip.
  const three = await at('Three', 1)
  await mouse('mousePressed', three); await mouse('mouseMoved', await at('Three', 6)); await key('Escape', 27); await mouse('mouseReleased', three)
  assert.match(await label(), /on One, Two/, 'Escape during a drag')
  await mouse('mousePressed', three); await mouse('mouseReleased', three)
  assert.equal(await label(), null, 'a press beside it')
  await mouse('mousePressed', three, { clickCount: 2 }); await mouse('mouseReleased', three, { clickCount: 2 })
  assert.deepEqual(await clips(), whole, 'a double click with the tool on adds nothing')

  // By touch.
  // A finger makes the page's controls larger, so where things are is read after.
  await send('Emulation.setTouchEmulationEnabled', { enabled: true }, session)
  const [from, to] = [await at('Two', 1), await at('Three', 3)]
  const swipe = async (from, to) => {
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] }, session)
    for (const part of [0.5, 0.8, 1]) await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part }] }, session)
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, session)
  }
  await swipe(from, to)
  await waitFor('an area by touch', async () => /beat 2 to bar 1 beat 4, on Two, Three/.test(await label() ?? ''))
  await swipe(await at('Two', 2), await at('One', 12))
  await waitFor('a move by touch', async () => /^Razor area, bar 3 beat 4 to bar 4 beat 2, on One, Two$/.test(await label() ?? ''))
  assert.deepEqual(await clips(), { One: [[0, 8], [11, 2]], Two: [[0, 1], [3, 5], [11, 2]], Three: [[0, 1], [3, 5]] }, 'a finger moves what is in it')
  await undo()
  await send('Emulation.setTouchEmulationEnabled', { enabled: false }, session)

  // From the keyboard alone: the time selection, two chosen tracks, and the menu of one of them.
  await pressTool()
  await key('Escape', 27)
  await evaluate(`(() => { const d = window.__jigdaw.dispatcher; const r = d.apply([{ op: 'setTransport', loopStart: 4, loopEnd: 6 }]); if (!r.ok) throw new Error(r.message)
    const id = l => d.project.tracks.find(t => t.label === l).id
    document.getElementById('show-track-' + id('One')).click(); document.getElementById('show-track-' + id('One')).focus() })()`)
  await key('ArrowDown', 40, 8)
  await key('F10', 121, 8)
  const has = () => evaluate("[...document.querySelectorAll('.context-menu button')].some(b => b.textContent.startsWith('Razor area'))")
  if (!await has()) await evaluate("document.activeElement.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))")
  assert.ok(await has(), 'the menu of a track offers the area')
  await evaluate("[...document.querySelectorAll('.context-menu button')].find(b => b.textContent.startsWith('Razor area')).click()")
  assert.equal(await label(), 'Razor area, bar 2 beat 1 to bar 2 beat 3, on One, Two')
  assert.equal(await focus(), 'razor-area')
  await key('Backspace', 8)
  assert.deepEqual((await clips()).Two, [[0, 4], [6, 2]])
  await key('Escape', 27)
  assert.match(await focus(), /^show-track-/, 'the focus goes back to the track')
  return { code: 0, lines: ['A razor area is drawn over clips, by touch and from a track menu; moves, deletes, splits, cuts and pastes as one undo each; and keeps the focus'] }
}, { flags: ['--autoplay-policy=no-user-gesture-required'] })
console.log(result.lines.join('\n'))
process.exitCode = result.code
