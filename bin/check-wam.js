// bin/check-wam.js
//
// Real Web Audio Modules in the real page (contract section 12), from webaudiomodules/wam-examples: a delay made of Web Audio
// nodes, a synthesizer with a processor of its own, and a generator of notes. In a real Chrome, on a server standing in for
// somebody else's:
//
//   1. loading one asks first, a no runs nothing, and a yes loads it
//   2. a clip is heard through the delay, and a note plays the synthesizer when it is written, in the page's own render
//   3. a change of a parameter happens at its time: set, by an envelope, and put back when the piece stops
//   4. the notes one plays reach a plugin of ours
//   5. a session reopened by a page that has not agreed keeps their places and runs nothing; Load again asks, and the piece
//      sounds as it did, with what the plugin was holding
//
//   npm run check:wam   exit 0 all of that holds, 1 it does not or the page failed, 3 there is no Chrome or no wam-examples
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { encodeState } from '../src/host/StateCodec.js'
import { withChrome, waitFor } from './chrome-session.js'
import { missingExamples, wamContainer } from './wam-containers.js'

const missing = missingExamples()
if (missing) {
  console.log(`${missing}\nNothing was checked.`)
  process.exit(3)
}

const PLUGINS = {
  pingpongdelay: 'trn:role trn:AudioEffect ; trn:accepts trn:Audio ; trn:produces trn:Audio ;',
  WamExample: 'trn:role trn:Instrument ; trn:accepts trn:Audio , trn:Midi ; trn:produces trn:Audio ;',
  randomnote: 'trn:role trn:MidiGenerator ; trn:produces trn:Midi ;'
}

/** Somebody else's server: a profile and a container for each. */
async function pluginHost () {
  const served = new Map()
  for (const [name, says] of Object.entries(PLUGINS)) {
    const { bytes, integrity } = await wamContainer(name)
    served.set(`/${name}/${name}.wam`, { type: 'application/zip', bytes })
    served.set(`/${name}/`, {
      type: 'text/turtle',
      bytes: `@prefix jig: <http://purl.org/stuff/jigdaw/> .
@prefix trn: <http://purl.org/stuff/transmissions/> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
<> a jig:ForeignPlugin , trn:PluginProfile ; rdfs:label "${name}" ; rdfs:comment "An example from webaudiomodules/wam-examples." ;
  trn:vendor "wam-examples" ; ${says}
  jig:foreignFormat jig:WebAudioModule ; jig:entryPoint "index.js" ; jig:container <#container> .
<#container> a jig:Resource ; jig:location <${name}.wam> ; jig:mediaType "application/zip" ; jig:integrity "${integrity}" .
`
    })
  }
  const server = createServer((request, response) => {
    const found = served.get(new URL(request.url, 'http://x').pathname)
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'cross-origin-resource-policy': 'cross-origin', 'cache-control': 'no-store' }
    if (found) response.writeHead(200, { ...headers, 'content-type': found.type }).end(found.bytes)
    else response.writeHead(404, headers).end()
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  return { base: `http://localhost:${server.address().port}`, close: () => { server.closeAllConnections(); server.close() } }
}

// In the page: a throw on any refusal, a click as a WAV, and the page's own render of the mix.
const HELPERS = `
  const j = window.__jigdaw, d = j.dispatcher
  const must = r => { if (!r.ok) throw new Error(r.message ?? r.error); return r }
  const wav = () => {
    const n = 480, bytes = new Uint8Array(44 + n * 2), v = new DataView(bytes.buffer)
    const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true)
    v.setUint16(22, 1, true); v.setUint32(24, 48000, true); v.setUint32(28, 96000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true)
    w(36, 'data'); v.setUint32(40, n * 2, true); v.setInt16(44, 16384, true)
    return 'data:audio/wav;base64,' + btoa(String.fromCharCode(...bytes))
  }
  const mixed = async () => {
    const { buffer, errors } = await j.bounce.render({ announce: false })
    return { sides: [0, 1].map(c => buffer.getChannelData(c)), errors }
  }
  // Every sample past a level, as [sample, value to two places], the first of each run of 100.
  const clicks = samples => { const out = []; samples.forEach((x, i) => { if (Math.abs(x) > 0.02 && !(i - out.at(-1)?.[0] < 1000)) out.push([i, Math.round(Math.abs(x) * 100) / 100]) }); return out }
  const top = samples => samples.reduce((most, x) => Math.max(most, Math.abs(x)), 0)
  const onset = samples => samples.findIndex(x => x !== 0)
  const rms = (samples, from, to) => Math.sqrt(samples.slice(from, to).reduce((sum, x) => sum + x * x, 0) / (to - from))
`
const inPage = body => `(async () => { ${HELPERS} ${body} })()`

const open = async ({ base, send, session, evaluate }) => {
  await send('Page.navigate', { url: `${base}/?blank&studio` }, session)
  await waitFor('studio', () => evaluate('!!window.jigdaw?.mcp'))
}

/** Answer the dialog, once it is there, with the button of this name. */
async function answer ({ evaluate }, name) {
  await waitFor('the question', () => evaluate(`!!document.querySelector('dialog.consent[open]')`))
  const asked = await evaluate(`({ title: document.querySelector('dialog.consent h2').textContent, focus: document.activeElement.textContent })`)
  await evaluate(`[...document.querySelectorAll('dialog.consent button')].find(b => b.textContent === '${name}').click()`, { gesture: true })
  return asked
}

async function check (page, host) {
  const { evaluate } = page
  await open(page)
  const load = name => evaluate(`(() => { document.querySelector('#iri').value = '${host.base}/${name}/'; document.querySelector('#loadbar').requestSubmit() })()`)
  const nodes = () => evaluate('window.__jigdaw.dispatcher.project.nodes.length')
  const agree = async name => {
    const before = await nodes()
    await load(name)
    const asked = await answer(page, 'Run it with full access')
    await waitFor(`${name} to load`, async () => await nodes() === before + 1)
    return asked
  }

  await load('pingpongdelay')
  const asked = await answer(page, 'Do not run it')
  assert.deepEqual(asked, { title: 'Run pingpongdelay?', focus: 'Do not run it' })
  await waitFor('the refusal to be said', () => evaluate(`document.querySelector('#log').textContent.includes('pingpongdelay: not loaded')`))
  assert.equal(await nodes(), 0, 'a no loads nothing')
  await agree('pingpongdelay')
  console.log('Loading a Web Audio Module asks first; a no runs nothing and a yes loads it')

  // At 120 beats a minute, so the click is at half a second. The delay crosses from side to side, halved each time by its feedback.
  const delay = await evaluate(inPage(`
    const [{ id, track }] = d.project.nodes
    must(d.apply([{ op: 'setTrack', id: track, audioInput: id },
      { op: 'addClip', track, kind: 'audio', startBeat: 1, lengthBeats: 1, source: wav(), offsetSeconds: 0 }]))
    const heard = async settings => { for (const [symbol, value] of Object.entries(settings)) must(d.setParameter(id, symbol, value)); return (await mixed()).sides.map(clicks) }
    const quarter = await heard({ time: 0.25, feedback: 0.5, mix: 0.5 })
    const tenth = await heard({ time: 0.1 })
    const dry = await heard({ time: 0.25, mix: 0 })
    const envelope = points => ({ op: 'addEnvelope', target: { node: id, symbol: 'mix' }, points })
    must(d.apply([envelope([{ atBeat: 0, value: 0, curve: 'step' }, { atBeat: 1.2, value: 1 }])]))
    const stepped = await heard({})
    must(d.apply([{ op: 'removeEnvelope', id: d.project.envelopes[0].id }, envelope([{ atBeat: 0, value: 0, curve: 'linear' }, { atBeat: 1.25, value: 1 }])]))
    const sloped = await heard({})
    return { quarter, tenth, dry, stepped, sloped }`))
  const near = (heard, wanted, what) => {
    for (const [side, clicks] of wanted.entries()) {
      for (const [n, [at, level]] of clicks.entries()) {
        const [gotAt, gotLevel] = heard[side][n] ?? []
        assert.ok(Math.abs(gotAt - at) <= 256 && Math.abs(gotLevel - level) <= 0.011, `${what}: ${JSON.stringify(heard)}`)
      }
    }
  }
  near(delay.quarter, [[[24000, 0.5], [36000, 0.25]], [[24000, 0.5], [48000, 0.25]]], 'a quarter of a second')
  near(delay.tenth, [[[24000, 0.5], [28800, 0.25]], [[24000, 0.5], [33600, 0.25]]], 'a tenth of a second')
  assert.deepEqual(delay.dry, [[[24000, 0.5]], [[24000, 0.5]]], 'none of the delay')
  near(delay.stepped, [[[24000, 0.5], [36000, 0.25]]], 'a step after the click leaves the click dry and its echo wet')
  // Four fifths of the way along the slope there is two fifths of the dry sound left.
  near(delay.sloped, [[[24000, 0.2], [36000, 0.25]]], 'a slope is where it should be at the click')
  console.log('A clip is heard through a delay with the times and levels its settings say, and an envelope moves it at its time')

  const live = await evaluate(inPage(`
    const [{ id }] = d.project.nodes
    const mix = async () => (await d.getNodeState(id)).mix
    const wait = ms => new Promise(done => setTimeout(done, ms))
    const [{ id: old }] = d.project.envelopes
    must(d.apply([{ op: 'removeEnvelope', id: old }, { op: 'addEnvelope', target: { node: id, symbol: 'mix' }, points: [{ atBeat: 0, value: 0.2, curve: 'linear' }, { atBeat: 4, value: 1 }] }]))
    const before = await mix()
    document.querySelector('#play').click()
    const during = []
    for (let i = 0; i < 6; i++) { await wait(200); during.push(await mix()) }
    document.querySelector('#stop').click()
    await wait(700)
    const after = await mix()
    must(d.apply([{ op: 'removeEnvelope', id: d.project.envelopes[0].id }]))
    must(d.setParameter(id, 'mix', 0.5))
    return { before, during, after }`))
  assert.equal(live.before, 0)
  assert.ok(live.during.every((value, i) => i === 0 || value > live.during[i - 1]) && live.during.at(-1) > 0.4 && live.during.at(-1) < 0.95, `the envelope moves it while playing: ${live.during}`)
  assert.equal(live.after, 0, `and the setting is back after Stop: ${live.after}`)
  console.log(`While playing, the envelope took it from ${live.during[0].toFixed(2)} to ${live.during.at(-1).toFixed(2)}, and Stop put the setting back`)

  await agree('WamExample')
  await agree('randomnote')
  // Agreed to, so they load again on tracks of their own without a question. The synthesizer begins with what it was holding elsewhere.
  const holding = encodeState({ parameterValues: { drive: { id: 'drive', value: 0.5, normalized: false } } })
  const { whole, state, notes } = await evaluate(inPage(`
    const [, ...rest] = d.project.nodes
    must(d.apply(rest.map(({ id }) => ({ op: 'removeNode', id }))))
    must(d.apply(['synth', 'notes'].map(id => ({ op: 'addTrack', id, label: id }))))
    const synth = must(await d.addPlugin('${host.base}/WamExample/', { track: 'synth', state: ${JSON.stringify(holding)} })).nodeId
    must(d.apply([{ op: 'setTrack', id: 'synth', midiInput: synth },
      { op: 'addClip', track: 'synth', kind: 'midi', startBeat: 0, lengthBeats: 4, notes: [{ startBeat: 2, lengthBeats: 1, pitch: 69, velocity: 100 }] }]))
    const only = async track => { const { buffer, errors } = await j.bounce.render({ onlyTrack: track, announce: false }); if (errors.length) throw new Error(errors.join('; ')); return buffer.getChannelData(0) }
    const played = await only('synth')
    const maker = must(await d.addPlugin('${host.base}/randomnote/', { track: 'notes' })).nodeId
    const pulse = must(await d.addPlugin(location.origin + '/plugins/pulse/', { track: 'notes' })).nodeId
    must(d.setParameter(maker, 'length', 0.2))
    const quiet = await only('notes')
    must(d.apply([{ op: 'addConnection', from: { node: maker, portIndex: 0 }, to: { node: pulse, portIndex: 0 }, signalKind: 'http://purl.org/stuff/transmissions/Midi' }]))
    const joined = await only('notes')
    must(d.apply([maker, pulse].map(id => ({ op: 'removeNode', id })).concat({ op: 'removeTrack', id: 'notes' })))
    const { sides, errors } = await mixed()
    return { state: await d.getNodeState(synth),
      whole: { onset: onset(played), sounding: rms(played, 49000, 70000), over: rms(played, 100000, 110000), echo: clicks(sides[1]), peak: top(sides[0]), errors },
      notes: { quiet: rms(quiet, 0, 48000), joined: rms(joined, 0, 48000) } }`))
  assert.ok(Math.abs(whole.onset - 48000) <= 256, `the note begins when it is written: ${whole.onset}`)
  assert.ok(whole.sounding > 0.01 && whole.over < whole.sounding / 100, `it sounds for as long as it is held: ${whole.sounding} then ${whole.over}`)
  assert.equal(state.parameterValues.drive.value, 0.5, 'and the synthesizer took what it was given to hold')
  console.log(`A note at one second is heard at sample ${whole.onset}`)
  assert.equal(notes.quiet, 0)
  assert.ok(notes.joined > 0.001, `the notes it plays reach a plugin of ours: ${notes.joined}`)
  console.log('The notes a Web Audio Module plays are heard from a plugin of ours')

  const saved = await evaluate(inPage(`
    const grab = URL.createObjectURL
    let blob
    URL.createObjectURL = b => { blob = b; return grab.call(URL, b) }
    must({ ok: true, ...await window.jigdaw.mcp.call('project_save', { expectedRevision: d.revision }) })
    URL.createObjectURL = grab
    return blob.text()`))
  await open(page)
  const reopened = await evaluate(inPage(`
    const opened = await window.jigdaw.mcp.call('project_open', { source: ${JSON.stringify(saved)}, expectedRevision: d.revision })
    return { opened, missing: d.missing(), modules: performance.getEntriesByType('resource').filter(e => new URL(e.name).pathname.startsWith('/foreign/') && e.name.split('/').length > 5).length, asked: !!document.querySelector('dialog.consent') }`))
  assert.equal(reopened.missing.length, 2, `both keep their places: ${JSON.stringify(reopened)}`)
  assert.equal(reopened.modules, 0, 'and none of their code is asked for')
  assert.equal(reopened.asked, false)
  await evaluate(`[...document.querySelectorAll('#load-progress button')].find(b => b.textContent === 'Load again').click()`, { gesture: true })
  await answer(page, 'Run it with full access')
  await answer(page, 'Run it with full access')
  await waitFor('both to load', () => evaluate('window.__jigdaw.dispatcher.missing().length === 0'))
  const again = await evaluate(inPage(`
    const { sides, errors } = await mixed()
    const synth = d.project.nodes.find(n => n.track === 'synth').id
    return { state: await d.getNodeState(synth), echo: clicks(sides[1]), peak: top(sides[0]), errors }`))
  assert.deepEqual(again.state, state, 'the synthesizer is holding what it was')
  assert.deepEqual([again.echo, again.errors], [whole.echo, whole.errors], 'and the piece sounds as it did')
  assert.ok(Math.abs(again.peak - whole.peak) < 0.001)
  console.log('Reopened, both keep their places and run nothing until they are agreed to, and then the piece is as it was')

  const back = await evaluate(inPage(`
    const { id } = d.project.nodes.find(n => n.track === 'synth')
    must(d.apply([{ op: 'removeNode', id }]))
    const undone = await d.undo()
    return { undone: undone.ok, there: !!d.engineNode(id), state: await d.getNodeState(id) }`))
  assert.deepEqual([back.undone, back.there], [true, true], 'undo brings one back without a question')
  console.log('Undo brings a removed one back')
  return { code: 0, lines: [] }
}

const host = await pluginHost()
const result = await withChrome(page => check(page, host), { flags: ['--autoplay-policy=no-user-gesture-required'] })
host.close()
for (const line of result.lines) console.log(line)
process.exitCode = result.code
