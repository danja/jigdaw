// examples/mcp/build-drummer-boy.mjs
//
// Build Drummer Boy through the MCP bridge, as an agent would, then measure it, render it and put it in web/songs.
//   CHROME_BIN=<chrome> node examples/mcp/build-drummer-boy.mjs examples/mcp/output/drummer-boy [--publish] [--stems=bass,hard]
import assert from 'node:assert/strict'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { startFreesound } from '../../bin/desktop-freesound.js'
import { withChrome, waitFor } from '../../bin/chrome-session.js'
import { readZip } from '../../src/host/Zip.js'
import { createBridge } from '../../src/mcp/BridgeServer.js'
import { copyPlugins, localPlugin, publishSong } from './drummer-boy-files.mjs'
import { CHOIRS, CHOP, FADE, KEYS, PLUCK, RISE, SCREAM, SECTIONS, TALK, TEMPO, TOTAL_BARS, hatSweep, score, tuning } from './drummer-boy-score.mjs'

const output = resolve(process.argv[2] ?? 'examples/mcp/output/drummer-boy')
const publish = process.argv.includes('--publish')
// A stem of every track as well, to balance the mix by.
// Named, since one page has room for about six renders: Chrome does not give back the WebAssembly memory of the earlier ones in time.
const stems = process.argv.find(arg => arg.startsWith('--stems='))?.slice(8).split(',') ?? []
await mkdir(output, { recursive: false })
const published = 'https://strandz.it/jig-essentials/plugins/'
const config = JSON.parse(await readFile(new URL('../../web/host.json', import.meta.url)))
const report = { calls: 0, tools: {}, tracks: {}, samples: [], levels: {} }
const nodes = {}
const BAR = 4

// Each track's plugins in order; the first takes its notes. `local` ones are copies beside the song.
const TRACKS = [
  { part: 'melody', label: 'Melody keys', gain: 0.52, pan: 0.08, send: 0.3, plugins: [['jigkeys', { instrument: 1, tone: 62, tremolo: 12 }]] },
  { part: 'chords', label: 'Chord keys', gain: 0.4, pan: -0.16, send: 0.32, plugins: [['jigkeys', { instrument: 3 }]] },
  { part: 'bass', label: 'Double bass', gain: 0.8, pan: 0, send: 0.06, plugins: [['jigstring', { excitation: 0, body: 3, position: 22, brightness: 42, decay: 85, damping: 55, voices: 2 }]] },
  { part: 'hard', label: 'Skream bass', gain: 0.6, pan: 0, plugins: [
    ['jigsynth', { osc1_wave: 0, osc2_wave: 1, osc2_octave: 0, osc2_detune: 11, osc2_level: 70, sub_level: 50, cutoff: 3200, resonance: 12, drive: 10, filter_env: 1, amp_attack: 2, amp_decay: 300, amp_sustain: 90, amp_release: 60, voices: 1, unison: 2, unison_detune: 18 }],
    ['jigskream', { growl: 100, vowel_from: 5, vowel_to: 90, talk_shape: 0, talk_start: 0, throat: 60, smash: 88, mouth_size: -2, sub: 85, input: 4, oversampling: 1, output: 0 }]] },
  { part: 'break', label: 'JigChop break', gain: 1.15, pan: 0, send: 0.05, plugins: [['jigchop', { pitch: 3, groove: 45, fill: 3, repeat: 2, dynamics: 100, seed: 24, output: -1 }]] },
  { part: 'percussion', label: 'Hats and crashes', gain: 0.95, pan: 0.12, send: 0.14, plugins: [['jigdrum', { kit: 0, room: 30, hat_level: 4, output: 3 }], ['jigfilter', { model: 1, type: 1, slope: 0, resonance: 38 }]] },
  { part: 'drum', label: 'Little drum', gain: 0.85, pan: -0.1, send: 0.3, plugins: [['jigdrum', { kit: 0, room: 35, snare_tune: -2, snare_decay: 120 }]] },
  { part: 'riser', label: 'Riser', gain: 0.9, pan: 0, send: 0.35, plugins: [['jigsynth', { osc1_wave: 0, osc2_level: 40, osc2_detune: 25, noise_level: 80, cutoff: 200, resonance: 45, filter_env: 0, key_track: 0, amp_attack: 5000, amp_sustain: 100, amp_release: 120, unison: 3, unison_detune: 35, output: 9 }]] }
]

/** The level of each section in a rendered WAV, as RMS and peak in dBFS. */
function sectionLevels (bytes) {
  const pcm = new Int16Array(bytes.buffer.slice(bytes.byteOffset + 44, bytes.byteOffset + bytes.length))
  const rate = bytes.readUInt32LE(24)
  const db = value => (value ? Math.round(200 * Math.log10(value / 32768)) / 10 : null)
  return Object.fromEntries(SECTIONS.map(({ name, bar, bars }) => {
    const at = beats => 2 * Math.min(pcm.length / 2, Math.round(beats * 60 / TEMPO * rate))
    let sum = 0
    let peak = 0
    for (let i = at(bar * BAR); i < at((bar + bars) * BAR); i++) { sum += pcm[i] * pcm[i]; peak = Math.max(peak, Math.abs(pcm[i])) }
    return [name, [db(Math.sqrt(sum / (at((bar + bars) * BAR) - at(bar * BAR)))), db(peak)]]
  }))
}

async function build (client, base, collect) {
  async function call (name, args = {}) {
    report.calls++
    report.tools[name] = (report.tools[name] ?? 0) + 1
    const reply = await client.callTool({ name, arguments: args }, undefined, { timeout: 60000 })
    const result = JSON.parse(reply.content[0].text)
    assert.equal(result.ok, true, `${name}: ${JSON.stringify(result)}`)
    return result
  }
  const set = (nodeId, values) => call('parameters_set_batch', { settings: Object.entries(values).map(([symbol, value]) => ({ nodeId, symbol, value })) })
  const iriOf = name => (['jigchop', 'jigskream'].includes(name) ? `${base}/${localPlugin(name)}` : `${published}${name}/`)
  const load = async (name, track, settings) => {
    const loaded = await call('plugin_load', { iri: iriOf(name), ...(track ? { track } : {}) })
    if (settings) await set(loaded.nodeId, settings)
    return loaded
  }

  await call('project_info', { title: 'Drummer Boy', notes: 'A drum and bass Little Drummer Boy (after Katherine K. Davis, 1941). The theme is at 80 and the break at 160. Built over MCP; choirs from Freesound, with their credits beside the song.' })
  await call('transport_configure', { tempo: TEMPO, beatsPerBar: BAR, loopEnabled: false })
  for (const { name, bar, bars } of SECTIONS) await call('region_add', { label: name, startBeat: bar * BAR, lengthBeats: bars * BAR })

  // A shared hall, which the tracks send to.
  const hall = await call('track_add', { label: 'Chapel' })
  const verb = await load('jigverb', hall.trackId, { character: 1, size: 72, decay: 3.4, mix: 100, low_cut: 180, high_cut: 9000 })
  await call('track_set', { trackId: hall.trackId, audioInput: verb.nodeId })
  await call('track_set_channel', { trackId: hall.trackId, gain: 0.7 })

  const parts = score()
  for (const { part, label, gain, pan, send, plugins } of TRACKS) {
    const { trackId } = await call('track_add', { label })
    report.tracks[part] = trackId
    nodes[part] = []
    for (const [name, settings] of plugins) nodes[part].push((await load(name, trackId, settings)).nodeId)
    await call('track_set', { trackId, midiInput: nodes[part][0] })
    await call('track_set_channel', { trackId, gain, pan })
    if (send) await call('send_add', { from: trackId, to: hall.trackId, level: send })
    if (!parts[part]) continue
    // One clip a section, so that the arrangement can be read and edited.
    for (const { name, bar, bars } of SECTIONS) {
      const from = bar * BAR
      const to = (bar + bars) * BAR
      // A pick-up just before a section belongs to the section before it.
      const notes = parts[part].filter(n => n.startBeat >= from && n.startBeat < to).map(n => ({ ...n, startBeat: Number((n.startBeat - from).toFixed(4)), lengthBeats: Math.min(n.lengthBeats, to - n.startBeat) }))
      if (notes.length === 0) continue
      const clip = await call('clip_add', { trackId, startBeat: from, lengthBeats: bars * BAR, notes })
      await call('graph_apply_changes', { changes: [{ op: 'setClip', id: clip.clipId, label: name }] })
    }
  }

  const envelope = (nodeId, symbol, points) => call('envelope_add', { nodeId, symbol, points })
  for (const [symbol, points] of Object.entries(CHOP)) await envelope(nodes.break[0], symbol, points)
  await envelope(nodes.percussion[1], 'cutoff', hatSweep())
  await envelope(nodes.hard[1], 'talk_length', TALK)
  await envelope(nodes.hard[1], 'throat', SCREAM)
  await envelope(nodes.riser[0], 'cutoff', RISE)
  for (const part of ['melody', 'chords']) await envelope(nodes[part][0], 'output', KEYS)
  await envelope(nodes.bass[0], 'output', PLUCK)

  for (const [part, choir] of Object.entries(CHOIRS)) {
    const { trackId } = await call('track_add', { label: choir.label })
    report.tracks[part] = trackId
    const tune = await load('jigpitch', trackId, { quality: 1, formants: 1 })
    await call('track_set', { trackId, audioInput: tune.nodeId })
    await call('send_add', { from: trackId, to: hall.trackId, level: 0.45 })
    const channel = await call('track_set_channel', { trackId, gain: part === 'pad' ? 1.2 : 0.2, pan: part === 'pad' ? 0 : -0.12 })
    const { sounds } = await call('freesound_search', { query: choir.query, minSeconds: 15, maxSeconds: 40 })
    const sound = sounds.find(s => s.id === choir.soundId)
    assert.ok(sound, `Freesound ${choir.soundId} was not in: ${sounds.map(s => `${s.id} ${s.title}`).join(', ')}`)
    const imported = await call('freesound_import', { soundId: sound.id, trackId, startBeat: choir.places[0].bar * BAR, expectedRevision: channel.revision })
    report.samples.push({ title: sound.title, author: sound.author, source: sound.source, license: sound.license, credits: imported.credits })
    const { project } = await call('project_get')
    const whole = project.clips.find(c => c.id === imported.clipId).lengthBeats
    for (const [index, { bar, bars }] of choir.places.entries()) {
      const lengthBeats = Math.min(whole, bars * BAR)
      if (index === 0) await call('graph_apply_changes', { changes: [{ op: 'setClip', id: imported.clipId, lengthBeats }] })
      else await call('clip_add_audio', { trackId, source: imported.iri, startBeat: bar * BAR, lengthBeats })
    }
    await envelope(tune.nodeId, 'semitones', tuning(choir))
  }

  await load('jigglue', 'master', { threshold: -8, ratio: 0, attack: 5, release: 1, key_hpf: 3 })
  await load('jiglimit', 'master', { drive: 4.5, ceiling: -1, release: 120, lookahead: 2 })
  await call('graph_apply_changes', { changes: [{ op: 'addEnvelope', target: { kind: 'masterGain' }, points: FADE }] })

  // The page keeps a recovery copy every half minute, which asks the plugins for their state and so moves the revision. An export or a
  // save that one lands in is refused, rightly, and is asked for again with the new revision.
  async function current (name, args, tries = 3) {
    await collect()
    const { revision } = await call('status')
    try { return await call(name, { ...args, expectedRevision: revision }) } catch (error) {
      if (tries === 1 || !/Stale project revision|changed during/.test(error.message)) throw error
      return current(name, args, tries - 1)
    }
  }

  const saved = await current('project_save', {})
  const archive = await waitFor('the saved session', () => readFile(join(output, saved.name)))
  report.project = { file: saved.name, audioFiles: saved.audioFiles }
  const mix = await current('audio_export_mix', { scope: 'project' })
  const mixBytes = await waitFor('the rendered WAV', async () => { const bytes = await readFile(join(output, mix.name)); return bytes.length === mix.byteLength && bytes }, 60000)
  report.mix = { file: mix.name, seconds: mix.frames / mix.sampleRate, levels: mix.levels }
  report.levels.mix = sectionLevels(mixBytes)
  if (publish) report.published = await publishSong(archive)
  {
    const from = { ...report.tracks, hall: hall.trackId }
    for (const part of stems) {
      const trackId = from[part]
      assert.ok(trackId, `no part called ${part}`)
      const made = await current('audio_export_stems', { trackIds: [trackId] })
      const path = join(output, made.name)
      const zip = await waitFor('the stem', () => readFile(path))
      const [[name, bytes]] = [...await readZip(zip)]
      report.levels[part] = sectionLevels(Buffer.from(bytes))
      await writeFile(join(output, name.replace(/^\d+/, part)), bytes)
      await rm(path)
    }
  }
  report.bars = TOTAL_BARS
}

let sidecar
let bridge
try {
  await copyPlugins()
  let freesoundEndpoint = process.env.JIGGY_FREESOUND_MCP_URL
  if (!freesoundEndpoint) {
    sidecar = await startFreesound(new AbortController().signal)
    freesoundEndpoint = sidecar.endpoint
  }
  bridge = createBridge({ callTimeoutMs: Math.max(config.bridgeCallTimeoutMs, 60000), freesoundEndpoint })
  const port = await bridge.listen(config.bridgePort)
  const result = await withChrome(async ({ send, session, evaluate, base }) => {
    await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: output })
    await send('Page.navigate', { url: `${base}/?blank&studio#pair=${encodeURIComponent(bridge.token)}` }, session)
    await send('Page.bringToFront', {}, session)
    await waitFor('the paired studio', () => bridge.connected)
    await evaluate('window.__jigdaw.engine.context.resume()', { gesture: true })
    const client = new Client({ name: 'drummer-boy', version: '1' })
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)))
      // Each render makes every plugin again, and Chrome runs out of room for WebAssembly before it thinks to clear the old ones away.
      await build(client, base, () => send('HeapProfiler.collectGarbage', {}, session))
      return { code: 0, lines: ['Drummer Boy is built, measured and rendered.'] }
    } finally { await client.close() }
  })
  console.log(result.lines.join('\n'))
  if (result.code !== 0) throw new Error(result.lines.join('\n'))
} catch (error) {
  report.failure = error.message
  console.error(error.message)
  process.exitCode = 1
} finally {
  await writeFile(join(output, 'measurements.json'), JSON.stringify(report, null, 2) + '\n')
  await Promise.all([bridge?.close(), sidecar?.close()])
}
