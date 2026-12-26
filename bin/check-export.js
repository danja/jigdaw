// bin/check-export.js
//
// Export, in a real Chrome, by pressing it: the dialog shows only the fields that do something, fits a phone, and the file that arrives on
// the disk is what was chosen. The file is read here, from its bytes, and not by what Jiggy says of it.
//
//   EXPORT_SHOT=<file.png> saves a picture of the dialog at phone width.
//
//   npm run check:export     exit 0 all of that holds, 1 it does not or the page failed, 3 Chrome is not available
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decodeWav } from '../src/host/Wav.js'
import { readZip } from '../src/host/Zip.js'
import { measureLoudness } from '../src/engine/AudioAnalysis.js'
import { readFlac } from '../src/testing/FlacReader.js'
import { withChrome, waitFor } from './chrome-session.js'

const folder = mkdtempSync(join(tmpdir(), 'jiggy-export-'))
const result = await withChrome(async ({ send, session, evaluate, base }) => {
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: folder })
  await send('Page.navigate', { url: `${base}/?blank&studio` }, session)
  await waitFor('studio', () => evaluate('!!window.jigdaw?.mcp'))
  const call = async (name, args) => {
    const reply = await evaluate(`window.jigdaw.mcp.call(${JSON.stringify(name)}, ${JSON.stringify(args)})`, { gesture: true })
    assert.equal(reply.ok, true, `${name}: ${reply.error}`)
    return reply
  }
  const { trackId, nodeId } = await call('plugin_load', { iri: `${base}/plugins/monochord/` })
  await call('track_set', { trackId, midiInput: nodeId })
  await call('clip_add', { trackId, startBeat: 0, lengthBeats: 8, notes: [0, 2, 4, 6].map(startBeat => ({ startBeat, lengthBeats: 2, pitch: 57, velocity: 100 })) })
  await evaluate("window.jigdaw.mcp.call('project_info', { title: 'Check' })")

  // Where to press, once it has stayed put for two frames and nothing is over it: just after a change of window size a press lands beside it.
  const at = async selector => {
    let place
    await waitFor(`${selector} to stay still`, async () => {
      place = await evaluate(`(async () => {
        const e = document.querySelector(${JSON.stringify(selector)})
        e.scrollIntoView({ block: 'center' })
        const middle = () => { const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 } }
        const before = middle()
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
        const { x, y } = middle()
        return x === before.x && y === before.y && e.contains(document.elementFromPoint(x, y)) ? { x, y } : null
      })()`)
      return place !== null
    })
    return place
  }
  const press = async selector => {
    const { x, y } = await at(selector)
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, session)
  }
  const shown = () => evaluate("[...document.querySelectorAll('.render-options [name]')].filter(e => e.closest('label').getClientRects().length).map(e => e.name)")
  const choose = (name, value) => evaluate(`(() => { const e = document.querySelector('.render-options [name=${name}]'); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  const open = async () => { await press('#export'); await waitFor('the dialog', () => evaluate("!!document.querySelector('.render-options[open]')")) }
  /** Press Render, wait for the end, and give back the newest file and what the page said. */
  const finish = async () => {
    // Every export of a piece has the same name, so the last one is taken away first.
    for (const name of readdirSync(folder)) rmSync(join(folder, name))
    await press('.render-options button[type=submit]')
    await waitFor('the render', () => evaluate("[...document.querySelectorAll('.render-progress button')].some(b => b.textContent === 'Done' && !b.hidden)"), 40000).catch(async error => {
      throw new Error(`${error.message}. The page shows: ${await evaluate("JSON.stringify([...document.querySelectorAll('dialog')].map(d => [d.className, d.open, d.querySelector('[role=status]')?.textContent, d.querySelector(':invalid')?.name]))")}`)
    })
    const said = await evaluate("document.querySelector('.render-progress [role=status]').textContent")
    let file
    await waitFor('the download', () => { file = readdirSync(folder).find(n => n.endsWith('.wav')); return file && existsSync(join(folder, file)) })
    await new Promise(resolve => setTimeout(resolve, 300))
    await evaluate("[...document.querySelectorAll('.render-progress button')].find(b => b.textContent === 'Done').click()")
    const bytes = new Uint8Array(readFileSync(join(folder, file)))
    return { said, wav: decodeWav(bytes), bits: new DataView(bytes.buffer).getUint16(34, true), bytes }
  }

  /** The file of this ending that arrives, taken out of the folder. */
  const newest = async ending => {
    let file
    await waitFor(`a ${ending} file`, () => { file = readdirSync(folder).find(n => n.endsWith(ending)); return Boolean(file) }, 40000)
    await new Promise(resolve => setTimeout(resolve, 300))
    const bytes = new Uint8Array(readFileSync(join(folder, file)))
    rmSync(join(folder, file))
    return { file, bytes }
  }

  await open()
  assert.deepEqual(await shown(), ['fileType', 'bitDepth', 'dither', 'sampleRate', 'channels', 'normalize', 'tailSeconds'], 'the fields to begin with')
  const plain = await finish()
  assert.deepEqual([plain.bits, plain.wav.channels], [16, 2], 'Enter on the dialog as it opens gives the file Export always gave')

  await open()
  await choose('bitDepth', '24')
  await choose('sampleRate', plain.wav.sampleRate === 44100 ? '48000' : '44100')
  await choose('channels', '1')
  await choose('normalize', 'loudness')
  assert.deepEqual(await shown(), ['fileType', 'bitDepth', 'sampleRate', 'channels', 'normalize', 'targetLufs', 'ceilingDbTP', 'tailSeconds'], 'the fields for a loudness at 24 bits')
  await choose('targetLufs', '-24')
  await choose('tailSeconds', '4')
  for (const width of [320, 390, 1280]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 640, deviceScaleFactor: 1, mobile: false }, session)
    // The 44 px target is for a phone: a wide window with a mouse has smaller controls on purpose (web/index.html).
    const fits = await evaluate(`(() => { const d = document.querySelector('.render-options'), b = d.getBoundingClientRect()
      return { over: d.scrollWidth - d.clientWidth, left: b.left, right: innerWidth - b.right, top: b.top, bottom: innerHeight - b.bottom, small: [...d.querySelectorAll('select, input[type=number], button')].filter(e => e.getClientRects().length && e.getBoundingClientRect().height < 44).length } })()`)
    assert.ok(fits.over <= 0 && fits.left >= 0 && fits.right >= 0 && fits.top >= 0 && fits.bottom >= 0 && (width > 760 || fits.small === 0), `the dialog fits ${width} px: ${JSON.stringify(fits)}`)
  }
  if (process.env.EXPORT_SHOT) {
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false }, session)
    writeFileSync(process.env.EXPORT_SHOT, Buffer.from((await send('Page.captureScreenshot', {}, session)).data, 'base64'))
  }
  await send('Emulation.clearDeviceMetricsOverride', {}, session)
  const chosen = await finish()
  const { wav } = chosen
  assert.deepEqual([chosen.bits, wav.channels], [24, 1])
  assert.notEqual(wav.sampleRate, plain.wav.sampleRate)
  const longer = wav.frames / wav.sampleRate - plain.wav.frames / plain.wav.sampleRate
  assert.ok(Math.abs(longer - 2) < 0.01, `two seconds more to ring out: ${longer}`)
  const samples = new Float32Array(wav.frames)
  wav.mono(0, samples)
  const { integratedLufs } = measureLoudness({ sampleRate: wav.sampleRate, length: wav.frames, getChannelData: () => samples }, 0)
  assert.ok(Math.abs(integratedLufs + 24) < 0.1, `the file is at -24 LUFS: ${integratedLufs}`)

  await open()
  assert.equal(await evaluate("document.querySelector('.render-options [name=bitDepth]').value"), '24', 'the last choice is offered again')
  await evaluate("[...document.querySelectorAll('.render-options button')].find(b => b.textContent === 'Cancel').click()")

  const byAgent = await call('audio_export_mix', { bitDepth: 32, normalize: 'peak', ceilingDbTP: -6 })
  assert.ok(Math.abs(byAgent.levels.loudness.truePeakDbTP + 6) < 0.1 && byAgent.bitDepth === 32, 'an agent has the same options')
  const refused = await evaluate("window.jigdaw.mcp.call('audio_export_mix', { bitDepth: 24, dither: true })")
  assert.match(refused.error, /dither is for 16 bits/)

  // The same mix as a WAV and as a FLAC, the FLAC chosen by pressing, and both read by Chrome. A page that is busy for long drops notes.
  for (const name of readdirSync(folder)) rmSync(join(folder, name))
  await call('audio_export_mix', { bitDepth: 24 })
  const asWav = (await newest('.wav')).bytes
  // An export asked for here is the person's own, so its panel stays in front until Done.
  await evaluate("[...document.querySelectorAll('.render-progress button')].filter(b => b.textContent === 'Done').forEach(b => b.click())")
  await open()
  await choose('fileType', 'flac')
  await choose('bitDepth', '24'); await choose('sampleRate', ''); await choose('channels', '2'); await choose('normalize', 'none'); await choose('tailSeconds', '2')
  assert.equal(await evaluate("document.querySelector('.render-options [name=bitDepth] [value=\"32\"]').disabled"), true, 'a FLAC has no 32 bits')
  await press('.render-options button[type=submit]')
  const asFlac = await newest('.flac')
  await waitFor('the end of the export', () => evaluate("[...document.querySelectorAll('.render-progress button')].some(b => b.textContent === 'Done' && !b.hidden)"))
  assert.match(await evaluate("document.querySelector('.render-progress [role=status]').textContent"), /^Exported Check\.flac/)
  await evaluate("[...document.querySelectorAll('.render-progress button')].find(b => b.textContent === 'Done').click()")
  const read = await evaluate(`(async () => {
    const { sampleRate } = window.__jigdaw.engine.context
    const decoded = await Promise.all(${JSON.stringify([asWav, asFlac.bytes].map(b => Buffer.from(b).toString('base64')))}.map(text => new OfflineAudioContext(2, 1, sampleRate).decodeAudioData(Uint8Array.from(atob(text), c => c.charCodeAt(0)).buffer)))
    const [wav, flac] = decoded.map(b => [b.getChannelData(0), b.getChannelData(1)])
    return { frames: decoded.map(b => b.length), different: wav.reduce((n, x, c) => n + x.filter((v, i) => v !== flac[c][i]).length, 0), loud: wav[0].some(v => Math.abs(v) > 0.01) }
  })()`)
  assert.ok(read.loud && read.frames[0] === read.frames[1] && read.different === 0, `Chrome reads the same sound from the FLAC as from the WAV: ${JSON.stringify(read)}`)
  assert.ok(asFlac.bytes.length < asWav.length * 0.9, 'and it is smaller')

  // Chrome reads no AIFF, so another program is asked.
  await call('audio_export_mix', { fileType: 'aiff', bitDepth: 24 })
  const asAiff = (await newest('.aiff')).bytes
  await evaluate("[...document.querySelectorAll('.render-progress button')].filter(b => b.textContent === 'Done').forEach(b => b.click())")
  const samples24 = bytes => spawnSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-f', 's24le', 'pipe:1'], { input: bytes, maxBuffer: 2 ** 28 })
  const [wavRead, aiffRead] = [asWav, asAiff].map(samples24)
  if (wavRead.error?.code === 'ENOENT') console.log('There is no FFmpeg here, so the AIFF was not read by another program')
  else {
    assert.equal(aiffRead.stderr.toString(), '', 'FFmpeg has nothing to say about the AIFF')
    assert.ok(wavRead.stdout.length > 10000 && wavRead.stdout.equals(aiffRead.stdout), 'FFmpeg reads the same samples from the AIFF as from the WAV')
    console.log('FFmpeg reads the same samples from an AIFF as from the WAV')
  }

  // The first note is at beat zero, where it once arrived some blocks late in one render and not in another.
  const renders = await evaluate(`(async () => {
    const all = []
    for (let i = 0; i < 12; i++) all.push((await window.__jigdaw.bounce.render({ announce: false, includeLoop: false })).buffer.getChannelData(0))
    return { starts: all.map(x => x.findIndex(v => v !== 0)), same: all.filter(x => x.every((v, i) => v === all[0][i])).length }
  })()`)
  assert.ok(renders.same === 12 && renders.starts.every(at => at >= 0 && at < 128), `twelve renders are the same and begin with the first note: ${JSON.stringify(renders)}`)

  // Export several: pressed, on a phone, and each file is what exporting that region by itself gives.
  await call('project_info', { title: 'Several' })
  const regionIds = await evaluate(`(() => { const d = window.__jigdaw.dispatcher
    const r = d.apply([{ op: 'addRegion', startBeat: 1, lengthBeats: 2, label: 'Verse' }, { op: 'addRegion', startBeat: 5, lengthBeats: 9, label: 'Verse' }])
    if (!r.ok) throw new Error(r.message)
    return d.project.regions.map(x => x.id) })()`)
  for (const name of readdirSync(folder)) rmSync(join(folder, name))
  const alone = []
  for (const regionId of regionIds) { await call('audio_export_mix', { scope: 'region', regionId }); alone.push((await newest('.wav')).bytes) }
  await call('audio_export_mix', {})
  alone.push((await newest('.wav')).bytes)
  // A region's own menu, with a real right click: Export with that region chosen, and Enter makes what exporting it gives.
  const flag = `#region-${regionIds[1]}`
  assert.ok(await evaluate(`!!document.querySelector('${flag}')`), 'the region is drawn')
  // The panels of the exports above are still in front.
  await evaluate("document.querySelectorAll('.render-progress button').forEach(b => { if (b.textContent === 'Done') b.click() })")
  const { x, y } = await at(flag)
  for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'right', clickCount: 1 }, session)
  await waitFor('its menu', () => evaluate("[...document.querySelectorAll('.context-menu button')].some(b => b.textContent === 'Export region')"))
  await evaluate("[...document.querySelectorAll('.context-menu button')].find(b => b.textContent === 'Export region').click()", { gesture: true })
  await waitFor('the dialog', () => evaluate("!!document.querySelector('.render-options[open]')"))
  assert.deepEqual(await evaluate("[document.querySelector('[name=render-range]:checked').value, document.querySelector('.render-region select').value, document.activeElement.type]"), ['region', regionIds[1], 'submit'])
  assert.ok(!(await shown()).includes('tailSeconds'), 'a region has no tail')
  await choose('fileType', 'wav'); await choose('bitDepth', '16'); await choose('sampleRate', ''); await choose('channels', '2'); await choose('normalize', 'none')
  assert.ok(Buffer.from((await finish()).bytes).equals(Buffer.from(alone[1])), 'the region that was right clicked')
  for (const name of readdirSync(folder)) rmSync(join(folder, name))
  await evaluate("document.querySelector('#export-batch').click()", { gesture: true })
  await waitFor('the dialog', () => evaluate("!!document.querySelector('.render-options[open] [name=pattern]')"))
  for (const width of [320, 390, 1280]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 640, deviceScaleFactor: 1, mobile: false }, session)
    const fits = await evaluate(`(() => { const d = document.querySelector('.render-options'), b = d.getBoundingClientRect()
      return { over: d.scrollWidth - d.clientWidth, left: b.left, right: innerWidth - b.right, small: [...d.querySelectorAll('label, button, input[type=text]')].filter(e => e.getClientRects().length && e.getBoundingClientRect().height < 44).length } })()`)
    assert.ok(fits.over <= 0 && fits.left >= 0 && fits.right >= 0 && (width > 760 || fits.small === 0), `Export several fits ${width} px: ${JSON.stringify(fits)}`)
  }
  if (process.env.SEVERAL_SHOT) {
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 1500, deviceScaleFactor: 1, mobile: false }, session)
    writeFileSync(process.env.SEVERAL_SHOT, Buffer.from((await send('Page.captureScreenshot', {}, session)).data, 'base64'))
  }
  await send('Emulation.clearDeviceMetricsOverride', {}, session)
  const offered = await evaluate("[...document.querySelectorAll('[name=batch-part]')].map(b => b.closest('label').textContent)")
  assert.ok(offered.length === 3 && new Set(offered).size === 3, `two regions of one name can be told apart: ${offered}`)
  const names = () => evaluate("document.querySelector('#export-batch-names').textContent")
  const type = async text => {
    await evaluate("(() => { const e = document.querySelector('.render-options [name=pattern]'); e.focus(); e.select() })()")
    await send('Input.insertText', { text }, session)
  }
  await evaluate("document.querySelector('.render-options [name=batch-part][value=project]').click()")
  // The format was last left at 24 bits and a loudness.
  await choose('fileType', 'wav'); await choose('bitDepth', '16'); await choose('sampleRate', ''); await choose('channels', '2'); await choose('normalize', 'none'); await choose('tailSeconds', '2')
  await type('$region')
  assert.match(await names(), /Two files would be called Verse.wav/)
  await press('.render-options button[type=submit]')
  assert.match(await evaluate("document.querySelector('.render-options [role=status]').textContent"), /Two files/, 'it is not started with two files of one name')
  await type('$track/$region$regionnumber')
  assert.equal(await names(), 'Mix/Whole-project.wav, Mix/Verse1.wav, Mix/Verse2.wav')
  await press('.render-options button[type=submit]')
  const { file, bytes } = await newest('.zip')
  assert.equal(file, 'Several-files.zip')
  const several = await readZip(bytes)
  assert.deepEqual([...several.keys()], ['Mix/Whole-project.wav', 'Mix/Verse1.wav', 'Mix/Verse2.wav'])
  assert.ok(alone.every(wav => new Set(wav.subarray(44)).size > 50), 'every file has sound, or there is nothing to compare')
  const [whole, ...cuts] = several.values()
  cuts.forEach((cut, i) => assert.ok(Buffer.from(cut).equals(Buffer.from(alone[i])), `region ${i + 1} is byte for byte what exporting it gives`))
  // Export ends on the block of 128 frames its render ended on.
  assert.ok(alone[2].length - whole.length < 128 * 4 && Buffer.from(whole.subarray(44)).equals(Buffer.from(alone[2].subarray(44, whole.length))), 'the whole project is what Export gives')
  // The second region in a format of its own, chosen by pressing, on a phone. The others are what they were.
  await evaluate("document.querySelectorAll('.render-progress button').forEach(b => { if (b.textContent === 'Done') b.click() })")
  await evaluate("document.querySelector('#export-batch').click()", { gesture: true })
  await waitFor('the dialog', () => evaluate("!!document.querySelector('.render-options[open] [name=ownFile]')"))
  const inOwn = (name, value) => evaluate(`(() => { const e = document.querySelector('.render-own [name=${name}]'); e.focus(); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('change', { bubbles: true })); return document.activeElement === e })()`)
  await inOwn('ownFile', '1')
  assert.equal(await evaluate("document.querySelector('[name=ownFile]').selectedOptions[0].textContent"), 'Mix/Verse2.wav')
  await press('.render-own [name=hasOwn]')
  await inOwn('fileType', 'flac')
  assert.equal(await inOwn('bitDepth', '24'), true, 'the field that was changed keeps the focus')
  const ownShown = () => evaluate("[...document.querySelectorAll('.render-own [name]')].filter(e => e.closest('label').getClientRects().length).map(e => e.name)")
  assert.deepEqual(await ownShown(), ['ownFile', 'hasOwn', 'fileType', 'bitDepth', 'sampleRate', 'channels', 'normalize'])
  assert.deepEqual(await evaluate("[document.querySelector('[name=ownFile]').selectedOptions[0].textContent, document.querySelector('.render-own > p').textContent, document.querySelector('.render-options [name=fileType]').value]"),
    ['Mix/Verse2.flac', 'In a format of its own: Mix/Verse2.flac.', 'wav'])
  for (const width of [320, 390, 1280]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 640, deviceScaleFactor: 1, mobile: false }, session)
    const fits = await evaluate(`(() => { const d = document.querySelector('.render-options'), own = d.querySelector('.render-own')
      return { over: Math.max(d.scrollWidth - d.clientWidth, own.scrollWidth - own.clientWidth), small: [...own.querySelectorAll('label, select')].filter(e => e.getClientRects().length && e.getBoundingClientRect().height < 44).length } })()`)
    assert.ok(fits.over <= 0 && (width > 760 || fits.small === 0), `a file by itself fits ${width} px: ${JSON.stringify(fits)}`)
  }
  if (process.env.OWN_SHOT) {
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 1800, deviceScaleFactor: 1, mobile: false }, session)
    writeFileSync(process.env.OWN_SHOT, Buffer.from((await send('Page.captureScreenshot', {}, session)).data, 'base64'))
  }
  await send('Emulation.clearDeviceMetricsOverride', {}, session)
  await press('.render-options button[type=submit]')
  const mixed = await readZip((await newest('.zip')).bytes)
  assert.deepEqual([...mixed.keys()], ['Mix/Verse1.wav', 'Mix/Verse2.flac'])
  assert.ok(Buffer.from(mixed.get('Mix/Verse1.wav')).equals(Buffer.from(alone[0])), 'the other file is as before')
  const flac = readFlac(mixed.get('Mix/Verse2.flac'))
  assert.deepEqual([flac.bits, flac.frames], [24, decodeWav(alone[1]).frames], 'the second region is a FLAC of 24 bits, as long as before')
  await waitFor('the end of the export', () => evaluate("[...document.querySelectorAll('.render-progress button')].some(b => b.textContent === 'Done' && !b.hidden)"))
  // The next part is of files that are all alike.
  const ownFormats = await evaluate("window.__jigdaw.dispatcher.project.editor.exports.files")
  assert.deepEqual(ownFormats.map(f => [f.part, f.source, f.format.fileType, f.format.bitDepth]), [[regionIds[1], 'mix', 'flac', 24]])
  await evaluate("window.__jigdaw.dispatcher.project.editor.setExports({ files: [] })")
  // To a folder, a real one of the browser's own, since its explorer cannot be pressed from here. The page must still be answering a press when it asks.
  await evaluate(`(() => {
    window.showDirectoryPicker = async options => {
      window.__asked = { ...options, active: navigator.userActivation.isActive }
      return (await navigator.storage.getDirectory()).getDirectoryHandle('Mixes', { create: true })
    }
    // The panels of the exports so far.
    for (const b of document.querySelectorAll('.render-progress button')) if (b.textContent === 'Done') b.click()
  })()`)
  const toFolder = async () => {
    await evaluate("document.querySelector('#export-batch').click()", { gesture: true })
    await waitFor('the dialog', () => evaluate("!!document.querySelector('.render-options[open] [name=saveAs]')"))
    const first = await evaluate("document.querySelector('.render-options [name=saveAs]').value")
    await choose('saveAs', 'folder')
    await evaluate("document.querySelector('.render-options [name=batch-part][value=project]').click()")
    await press('.render-options button[type=submit]')
    await waitFor('the end of the export', () => evaluate("[...document.querySelectorAll('.render-progress button')].some(b => b.textContent === 'Done' && !b.hidden)"), 40000)
    const said = await evaluate("document.querySelector('.render-progress [role=status]').textContent")
    await evaluate("[...document.querySelectorAll('.render-progress button')].find(b => b.textContent === 'Done').click()")
    return { first, said }
  }
  const once = await toFolder()
  assert.match(once.said, /^Exported Several-files in Mixes, 3 files, /)
  assert.deepEqual(await evaluate('window.__asked'), { id: 'jiggy-export', mode: 'readwrite', startIn: 'music', active: true })
  const again = await toFolder()
  assert.match(again.said, /^Exported Several-files 2 in Mixes, 3 files, /, 'a second time is beside the first')
  assert.deepEqual([once.first, again.first], ['zip', 'folder'], 'the last choice is offered again')
  const saved = await evaluate(`(async () => {
    const found = {}
    const walk = async (folder, path) => { for await (const [name, entry] of folder.entries()) {
      if (entry.kind === 'directory') await walk(entry, path + name + '/')
      else found[path + name] = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await (await entry.getFile()).arrayBuffer()))].join()
    } }
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle('Mixes'), '')
    return found
  })()`)
  const wanted = Object.fromEntries(['Several-files', 'Several-files 2'].flatMap(f => [...several].map(([name, b]) => [`${f}/${name}`, [...createHash('sha256').update(b).digest()].join()])))
  assert.deepEqual(saved, wanted, 'the folder holds the files of the zip')
  assert.deepEqual(readdirSync(folder), [], 'and nothing is downloaded')
  // The choices go with the session: saved, and opened in a page that knows nothing of them.
  const offers = () => evaluate("Object.fromEntries(['saveAs', 'pattern', 'fileType', 'bitDepth'].map(n => [n, document.querySelector(`.render-options [name=${n}]`).value]))")
  const openSeveral = async () => {
    await evaluate("document.querySelector('#export-batch').click()", { gesture: true })
    await waitFor('the dialog', () => evaluate("!!document.querySelector('.render-options[open] [name=saveAs]')"))
  }
  const dismiss = () => evaluate("[...document.querySelectorAll('.render-options button')].find(b => b.textContent === 'Cancel').click()")
  await evaluate(`window.__jigdaw.dispatcher.project.editor.setExports({ fileType: 'flac', bitDepth: 24, files: ${JSON.stringify(ownFormats)} })`)
  await evaluate("document.querySelector('#save').click()", { gesture: true })
  const kept = await newest('.zip')
  await send('Page.navigate', { url: `${base}/?blank&studio&again` }, session)
  await waitFor('studio', () => evaluate('!!window.jigdaw?.mcp && !window.__asked'))
  await openSeveral()
  assert.deepEqual(await offers(), { saveAs: 'zip', pattern: '$filenumber-$region-$track', fileType: 'wav', bitDepth: '16' }, 'a new session begins at the usual choices')
  await dismiss()
  await evaluate(`(() => { const input = document.querySelector('#openfile'), files = new DataTransfer()
    files.items.add(new File([Uint8Array.from(atob('${Buffer.from(kept.bytes).toString('base64')}'), c => c.charCodeAt(0))], 'session.zip'))
    input.files = files.files
    input.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await waitFor('the session', () => evaluate('window.__jigdaw?.dispatcher?.project.regions.length === 2 && !document.documentElement.dataset.opening'), 20000)
  await waitFor('its choices', () => evaluate("window.__jigdaw.dispatcher.project.editor.exports.fileType === 'flac'"))
  await openSeveral()
  assert.deepEqual(await offers(), { saveAs: 'folder', pattern: '$track/$region$regionnumber', fileType: 'flac', bitDepth: '24' }, 'a saved session offers what was chosen in it')
  assert.equal(await evaluate("document.querySelector('.render-own > p').textContent"), 'In a format of its own: Mix/Verse2.flac.', 'and the file with a format of its own')
  await dismiss()
  const tracks = await call('audio_export_several', { sources: ['mix', trackId], bitDepth: 24, fileFormats: [{ part: regionIds[0], source: trackId, format: { bitDepth: 32, channels: 1 } }] })
  assert.deepEqual(tracks.files.map(f => [f.bitDepth, f.channels]), [[24, 2], [32, 1], [24, 2], [24, 2]], 'an agent has the same')
  return { code: 0, lines: [`Export several: ${[...several.keys()].join(', ')}, each the same as exported alone`, `exported ${plain.bits} bit stereo at ${plain.wav.sampleRate} Hz, then 24 bit mono at ${wav.sampleRate} Hz and ${integratedLufs.toFixed(2)} LUFS`, chosen.said] }
}, { flags: ['--autoplay-policy=no-user-gesture-required'] }).finally(() => rmSync(folder, { recursive: true, force: true }))
console.log(result.lines.join('\n'))
process.exitCode = result.code
