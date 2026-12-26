// bin/check-between-projects.js
//
// From one project to another in the same page, in a real Chrome: an audio clip copied in the first and pasted in the second is saved with it and is
// heard when that file is opened somewhere else, and the audio of projects that were closed does not stay in memory.
// The project is compared with the file it was saved to.
// Audio that no clip plays any more is saved too, and the Audio files dialog plays it, exports without it and puts it back.
//
//   npm run check:between-projects     exit 0 both hold, 1 one does not or the page failed, 3 Chrome is not available
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { encodeWav } from '../src/host/Wav.js'
import { packSession, unpackSession } from '../src/host/SessionArchive.js'
import { readZip } from '../src/host/Zip.js'
import { Project } from '../src/model/Project.js'
import { writeProject } from '../src/rdf/ProjectWriter.js'
import { withChrome, waitFor } from './chrome-session.js'

const RATE = 48000
const folder = mkdtempSync(join(tmpdir(), 'jiggy-between-'))
/** A session of one audio clip, `seconds` of noise that no other seed gives, as a file on the disk. */
function sessionFile (name, seed, seconds, startBeat = 0) {
  let x = seed
  const sound = Float32Array.from({ length: seconds * RATE }, () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648 - 0.5 })
  const bytes = encodeWav([sound, sound], RATE)
  const file = `media/${createHash('sha256').update(bytes).digest('hex')}.wav`
  const iri = `https://projects.test/${name}/`
  const project = new Project()
  project.apply([{ op: 'addTrack', id: 'track-1', label: name }, { op: 'addClip', id: 'clip-1', track: 'track-1', kind: 'audio', startBeat, lengthBeats: 4, source: iri + file, offsetSeconds: 0 }])
  const path = join(folder, `${name}.zip`)
  writeFileSync(path, packSession({ turtle: writeProject(project, { iri, created: '2026-01-01T00:00:00Z' }), editor: null, scripts: null, media: [{ name: file, bytes }] }).bytes)
  return { path, file }
}

const result = await withChrome(async ({ send, session, evaluate, base }) => {
  const saves = join(folder, 'saves')
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: saves })
  const start = async () => {
    await send('Page.navigate', { url: `${base}/?blank&studio&${Math.random()}` }, session)
    await waitFor('studio', () => evaluate('!!window.jigdaw?.mcp'))
  }
  const open = async (path, label) => {
    const { root } = await send('DOM.getDocument', {}, session)
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#openfile' }, session)
    await send('DOM.setFileInputFiles', { files: [path], nodeId }, session)
    await waitFor(`${label} to open`, () => evaluate(`window.__jigdaw.dispatcher.project.tracks[0]?.label === ${JSON.stringify(label)} && !document.documentElement.dataset.opening`))
  }
  const loudest = () => evaluate(`window.__jigdaw.bounce.render({ announce: false }).then(({ buffer, errors }) => ({
    errors, peaks: [0, 5].map(s => buffer.getChannelData(0).subarray(s * ${RATE}, (s + 1) * ${RATE}).reduce((m, v) => Math.max(m, Math.abs(v)), 0)) }))`)
  const key = async (key, code) => { for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, windowsVirtualKeyCode: code, modifiers: 2 }, session) }
  // It is drawn again when its waveform has come, which takes the focus.
  const focusClip = () => waitFor('the clip to keep the focus', () => evaluate(`(async () => {
    document.querySelector('.timeline .clip-audio').focus()
    await new Promise(done => setTimeout(done, 300))
    return document.activeElement.classList.contains('clip-audio')
  })()`))

  const first = sessionFile('First', 1, 2)
  const second = sessionFile('Second', 2, 2, 10)
  await start()
  await open(first.path, 'First')
  await focusClip()
  await key('c', 67)
  await open(second.path, 'Second')
  await focusClip()
  await key('v', 86)
  await waitFor('the paste', () => evaluate('window.__jigdaw.dispatcher.project.clips.length === 2'))
  const before = await loudest()
  assert.deepEqual(before.errors, [])
  assert.ok(before.peaks.every(p => p > 0.4), `both clips are heard after the paste: ${before.peaks}`)
  await evaluate("document.querySelector('#save').click()", { gesture: true })
  let saved
  const newestSave = async count => {
    await waitFor(`save ${count}`, () => { try { return readdirSync(saves).filter(n => n.endsWith('.zip')).length === count } catch { return false } })
    await new Promise(resolve => setTimeout(resolve, 300))
  }
  await waitFor('the file', () => { try { saved = readdirSync(saves).find(n => n.endsWith('.zip')) } catch { return false } return Boolean(saved) })
  await new Promise(resolve => setTimeout(resolve, 300))
  const { media } = unpackSession(await readZip(new Uint8Array(readFileSync(join(saves, saved)))))
  assert.deepEqual([...media.keys()].sort(), [first.file, second.file].sort(), 'the file holds the audio of both clips')
  await start()
  await open(join(saves, saved), 'Second')
  const after = await loudest()
  assert.deepEqual(after, before, 'and it is heard in another page')

  // Compared with the file it was opened from, before and after an edit, without the file being opened.
  const compare = async () => {
    await evaluate("document.querySelector('#versions').open = true; document.querySelector('#versions-compare').scrollIntoView()")
    const { root } = await send('DOM.getDocument', {}, session)
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#comparefile' }, session)
    await send('DOM.setFileInputFiles', { files: [join(saves, saved)], nodeId }, session)
    await waitFor('the differences', () => evaluate("!!document.querySelector('#compare-dialog[open]')"))
    const said = await evaluate("(() => { const d = document.querySelector('#compare-dialog'); return { notes: [...d.querySelectorAll('.note')].map(n => n.textContent), lines: [...d.querySelectorAll('h3, li')].map(n => n.textContent), focus: document.activeElement.textContent, wide: d.scrollWidth - d.clientWidth } })()")
    if (process.env.COMPARE_SHOT) writeFileSync(process.env.COMPARE_SHOT, Buffer.from((await send('Page.captureScreenshot', {}, session)).data, 'base64'))
    await evaluate("[...document.querySelectorAll('#compare-dialog button')].at(-1).click()")
    await waitFor('the focus to go back to the button', () => evaluate("document.activeElement.id === 'versions-compare'"))
    return said
  }
  assert.deepEqual(await compare(), { notes: ['Nothing is different. The layout is not compared.'], lines: [], focus: 'Close', wide: 0 })
  await evaluate("(() => { const r = window.__jigdaw.dispatcher.setTrackChannel('track-1', { gain: 0.5 }); if (!r.ok) throw new Error(r.message) })()")
  const edited = await compare()
  assert.deepEqual(edited.lines, ['Second', 'Level -6.0 dB, was 0.0 dB'])
  assert.equal(edited.notes.length, 1, 'and it is not said to be from another project')
  await evaluate('window.__jigdaw.dispatcher.undo()')

  // The same with a version kept: by its button, and by an agent.
  const call = async (name, args = {}) => {
    const reply = await evaluate(`window.jigdaw.mcp.call(${JSON.stringify(name)}, ${JSON.stringify(args)})`, { gesture: true })
    assert.equal(reply.ok, true, `${name}: ${reply.error}`)
    return reply
  }
  const { version } = await call('version_keep', { name: 'Loud' })
  await evaluate("(() => { const r = window.__jigdaw.dispatcher.setTrackChannel('track-1', { gain: 0.5 }); if (!r.ok) throw new Error(r.message) })()")
  for (const width of [390, 1280]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false }, session)
    const row = await evaluate(`(() => { const li = document.querySelector('#versions-list li'); return { over: document.documentElement.scrollWidth - innerWidth, buttons: [...li.querySelectorAll('button')].map(b => [b.textContent, b.getBoundingClientRect().height]) } })()`)
    assert.ok(row.over <= 0 && (width > 720 || row.buttons.every(([, height]) => height >= 44)), `a version fits at ${width}: ${JSON.stringify(row)}`)
    assert.deepEqual(row.buttons.map(([words]) => words), ['Go to it', 'Compare', 'Forget'])
  }
  await send('Emulation.clearDeviceMetricsOverride', {}, session)
  const button = `${version.id}-compare`
  await evaluate(`document.getElementById(${JSON.stringify(button)}).focus()`)
  for (const type of ['rawKeyDown', 'char', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'char' ? '\r' : undefined }, session)
  await waitFor('the differences', () => evaluate("!!document.querySelector('#compare-dialog[open]')"))
  assert.deepEqual(await evaluate("[...document.querySelectorAll('#compare-dialog :is(h2, h3, li)')].map(n => n.textContent)"), ['Compared with Loud', 'Second', 'Level -6.0 dB, was 0.0 dB'])
  await evaluate("[...document.querySelectorAll('#compare-dialog button')].at(-1).click()")
  await waitFor('the focus to go back to its button', () => evaluate(`document.activeElement.id === ${JSON.stringify(button)}`))
  assert.deepEqual((await call('version_compare', { version: version.id })).differences, [{ heading: 'Second', lines: ['Level -6.0 dB, was 0.0 dB'] }])
  await evaluate('window.__jigdaw.dispatcher.undo()')

  // The pasted clip deleted, saved, opened and saved again: its recording is still there.
  await evaluate("(() => { const d = window.__jigdaw.dispatcher; const r = d.apply([{ op: 'removeClip', id: d.project.clips.find(c => c.startBeat === 0).id }]); if (!r.ok) throw new Error(r.message) })()")
  for (const count of [1, 2]) {
    rmSync(join(saves, saved))
    await evaluate("document.querySelector('#save').click()", { gesture: true })
    await newestSave(1)
    saved = readdirSync(saves)[0]
    const kept = unpackSession(await readZip(new Uint8Array(readFileSync(join(saves, saved)))))
    assert.deepEqual([...kept.media.keys()].sort(), [first.file, second.file].sort(), `save ${count} keeps the recording no clip plays`)
    if (count === 1) { await start(); await open(join(saves, saved), 'Second') }
  }

  // An agent finds it, and can put it back with what the list gives.
  const listed = await call('audio_list')
  assert.deepEqual([listed.unused, listed.files.map(f => [f.source.endsWith(first.file), Math.round(f.seconds * 10) / 10, f.clips.length])], [1, [[true, 2, 0], [false, 2, 1]]])
  await call('clip_add_audio', { trackId: 'track-1', source: listed.files[0].source, startBeat: 0, lengthBeats: 4 })
  assert.equal((await call('audio_list')).unused, 0)
  assert.ok((await loudest()).peaks.every(p => p > 0.4), 'and it is heard again')
  await evaluate('window.__jigdaw.dispatcher.undo()')

  // The Audio files dialog on that file: the recording is there, is played, is left out of an export, and goes back on a track.
  const dialog = script => evaluate(`(() => { const d = document.querySelector('#audio-files-dialog'); return ${script} })()`)
  const press = async words => {
    const at = await dialog(`(b => { b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })([...d.querySelectorAll('button')].find(b => b.textContent === ${JSON.stringify(words)}))`)
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 }, session)
  }
  for (const width of [390, 1280]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false }, session)
    await evaluate("document.querySelector('#audio-files').click()", { gesture: true })
    await waitFor('the lengths', () => dialog("d && !d.textContent.includes('reading') && d.querySelectorAll('li').length === 2"))
    assert.deepEqual(await dialog("[...d.querySelectorAll('h3')].map(h => h.textContent)"), ['Not used by any clip, 384 kB', 'Used'])
    assert.ok(await dialog("d.textContent.includes('0:02.0')"), 'the length is given')
    const fits = await dialog("({ low: [...d.querySelectorAll('button')].filter(b => b.getBoundingClientRect().height < 44).map(b => b.textContent), dialog: d.scrollWidth - d.clientWidth, page: document.documentElement.scrollWidth - innerWidth })")
    assert.ok((width > 720 || fits.low.length === 0) && fits.dialog <= 0 && fits.page <= 0, `it fits at ${width}: ${JSON.stringify(fits)}`)
    if (process.env.AUDIO_SHOT) writeFileSync(`${process.env.AUDIO_SHOT}-${width}.png`, Buffer.from((await send('Page.captureScreenshot', {}, session)).data, 'base64'))
    if (width === 390) await press('Close')
  }
  await press('Play')
  await waitFor('Stop', () => dialog("document.activeElement.textContent === 'Stop'"))
  await waitFor('its end', () => dialog("document.activeElement.textContent === 'Play'"))
  await press('Export without unused audio')
  const exported = join(saves, 'session-used-audio.zip')
  await waitFor('the export', () => { try { return readFileSync(exported).length > 0 } catch { return false } })
  await new Promise(resolve => setTimeout(resolve, 300))
  const trimmed = unpackSession(await readZip(new Uint8Array(readFileSync(exported))))
  assert.deepEqual([...trimmed.media.keys()], [second.file], 'the export leaves the unused recording out')
  await press('Add')
  await waitFor('the recording on a track', () => evaluate('window.__jigdaw.dispatcher.project.clips.length === 2'))
  assert.deepEqual(await dialog("[...d.querySelectorAll('h3')].map(h => h.textContent)"), ['Used'])
  assert.equal(await dialog("document.activeElement.textContent"), 'Add', 'the redraw keeps the focus')
  await press('Close')
  const back = await loudest()
  assert.deepEqual(back.errors, [])
  assert.ok(back.peaks[0] > 0.4, `and it is heard again: ${back.peaks}`)

  // A take, its clip deleted, saved and opened again: it is still called by its track and where it began.
  await evaluate("document.querySelector('#record').click()", { gesture: true })
  await waitFor('the recording to start', () => evaluate("document.querySelector('#record').getAttribute('aria-pressed') === 'true'"))
  await new Promise(resolve => setTimeout(resolve, 1000))
  await evaluate("document.querySelector('#stop').click()", { gesture: true })
  await waitFor('the take', () => evaluate('window.__jigdaw.dispatcher.project.clips.length > 2'))
  await evaluate("(() => { const d = window.__jigdaw.dispatcher; const r = d.apply(d.project.clips.slice(2).map(c => ({ op: 'removeClip', id: c.id }))); if (!r.ok) throw new Error(r.message) })()")
  for (const name of readdirSync(saves)) rmSync(join(saves, name))
  await evaluate("document.querySelector('#save').click()", { gesture: true })
  await newestSave(1)
  await start()
  await open(join(saves, readdirSync(saves)[0]), 'Second')
  await evaluate("document.querySelector('#audio-files').click()", { gesture: true })
  await waitFor('the names', () => dialog("d?.querySelectorAll('li').length > 2 && !d.textContent.includes('reading')"))
  const unused = await dialog("[...d.querySelector('ul').querySelectorAll('li')].map(li => li.querySelector('strong').textContent + ' | ' + li.querySelector('.sound-about').textContent)")
  assert.ok(unused.some(t => /^Track 2, bar 1 beat 1 \| 0:0[1-9].*, added /.test(t)), `the take keeps its name: ${unused.join('; ')}`)
  await press('Close')

  // What the page's process holds, once it has been told to let go of what nothing refers to.
  const held = async () => {
    await send('HeapProfiler.collectGarbage', {}, session)
    await new Promise(resolve => setTimeout(resolve, 500))
    const { processInfo } = await send('SystemInfo.getProcessInfo', {})
    return Math.max(...processInfo.filter(p => p.type === 'renderer').map(p => Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${p.id}/status`, 'utf8'))[1]))) / 1024
  }
  const long = Array.from({ length: 5 }, (_, i) => [`Long${i}`, sessionFile(`Long${i}`, 10 + i, 60)])
  const sizes = []
  for (const [name, { path }] of long) {
    await open(path, name)
    await loudest()
    sizes.push(Math.round(await held()))
  }
  assert.ok(sizes.at(-1) - sizes[1] < 45, `three more projects of 33 MB each do not stay: ${sizes}`)
  return { sizes }
}, { flags: ['--autoplay-policy=no-user-gesture-required'] }).finally(() => rmSync(folder, { recursive: true, force: true }))
console.log(result.sizes ? `A clip copied between projects is saved and heard, and so is kept a recording no clip plays, which the Audio files dialog plays, leaves out of an export and puts back, by the name it was recorded under. MB held with each of five projects of a minute's audio open in turn: ${result.sizes.join(', ')}` : result.lines?.join('\n'))
process.exitCode = result.code ?? 0
