// examples/mcp/build-last-train.mjs
import assert from 'node:assert/strict'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { withChrome, waitFor } from '../../bin/chrome-session.js'
import { startFreesound } from '../../bin/desktop-freesound.js'
import { createBridge } from '../../src/mcp/BridgeServer.js'
import { readZip } from '../../src/host/Zip.js'
import { sections, score } from './last-train-score.mjs'

const output = resolve(process.argv[2] ?? 'examples/mcp/output')
await mkdir(output, { recursive: false })
const pluginBase = 'https://strandz.it/jig-essentials/plugins/'
const queries = ['train door', 'metal click']
const searchArgs = query => ({ query, minSeconds: 0.15, maxSeconds: 16 })
const config = JSON.parse(await readFile(new URL('../../web/host.json', import.meta.url)))
const report = { calls: 0, instruments: {}, samples: [], meters: {}, findings: [] }
let sidecar
let bridge
function suitable (sounds) {
  return sounds.find(s => s.preview && s.durationSeconds >= 0.15 && s.durationSeconds <= 16)
}

async function setupSamples () {
  let endpoint = process.env.JIGGY_FREESOUND_MCP_URL
  if (!endpoint) {
    sidecar = await startFreesound(new AbortController().signal)
    endpoint = sidecar.endpoint
  }
  report.sampleMode = 'live Freesound'
  return { freesoundEndpoint: endpoint }
}

function wavLevels (bytes) {
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
  assert.equal(bytes.readUInt16LE(22), 2)
  assert.equal(bytes.readUInt16LE(34), 16)
  const pcm = new Int16Array(bytes.buffer, bytes.byteOffset + 44, (bytes.length - 44) / 2)
  let peak = 0
  let sum = 0
  let fullScale = 0
  for (const value of pcm) {
    const magnitude = Math.abs(value)
    peak = Math.max(peak, magnitude)
    sum += value * value
    if (value === -32768 || value === 32767) fullScale++
  }
  const db = value => 20 * Math.log10(value / 32768)
  return { frames: pcm.length / 2, sampleRate: bytes.readUInt32LE(24), peakDbFS: db(peak), rmsDbFS: db(Math.sqrt(sum / pcm.length)), fullScale }
}

async function build (client) {
  async function call (name, args = {}) {
    report.calls++
    const reply = await client.callTool({ name, arguments: args }, undefined, { timeout: 35000 })
    const result = JSON.parse(reply.content[0].text)
    assert.equal(result.ok, true, name + ': ' + JSON.stringify(result))
    return result
  }
  const trackIds = {}
  await call('project_info', { title: 'Last Train Home', notes: '32-bar MCP production trial. Sample source: ' + report.sampleMode })
  await call('transport_configure', { tempo: 104, beatsPerBar: 4, loopEnabled: false })
  for (const [part, plugin, label, gain, pan] of [
    ['drums', 'jigdrum', 'Drum kit', 0.48, 0],
    ['keys', 'jigkeys', 'Tine keys', 0.44, -0.18],
    ['bass', 'jigsynth', 'Bass synth', 0.68, 0],
    ['lead', 'jigsynth', 'Answering lead', 0.60, 0.18]
  ]) {
    const iri = pluginBase + plugin + '/'
    const loaded = await call('plugin_load', { iri })
    report.instruments[part] = { iri, trackId: loaded.trackId, nodeId: loaded.nodeId }
    trackIds[part] = loaded.trackId
    await call('track_set', { trackId: loaded.trackId, label, midiInput: loaded.nodeId })
    await call('track_set_channel', { trackId: loaded.trackId, gain, pan })
    const params = part === 'keys' ? { instrument: 1 } : part === 'bass' ? { cutoff: 660, amp_release: 110 } : part === 'lead' ? { cutoff: 1800, amp_release: 240 } : {}
    if (Object.keys(params).length) await call('parameters_set_batch', {
      settings: Object.entries(params).map(([symbol, value]) => ({ nodeId: loaded.nodeId, symbol, value }))
    })
  }
  for (const section of sections) {
    await call('region_add', { label: section.label, startBeat: section.bar * 4, lengthBeats: section.chords.length * 4 })
    for (const [part, notes] of Object.entries(score(section))) if (notes.length) await call('clip_add', {
      trackId: trackIds[part], startBeat: section.bar * 4, lengthBeats: section.chords.length * 4, notes
    })
  }
  for (const [index, phrase] of queries.entries()) {
    const { sounds } = await call('freesound_search', searchArgs(phrase))
    const preferred = sounds.find(item => item.id === [346572, 789922][index])
    let sound = preferred ?? suitable(sounds)
    report.findings.push(`Live query ${phrase} returned ${sounds.length} eligible candidates.`)
    assert.ok(sound, phrase)
    const track = await call('track_add', { label: index === 0 ? 'Station air' : 'Mechanical click' })
    const channel = await call('track_set_channel', { trackId: track.trackId, gain: index === 0 ? 0.22 : 0.3, pan: index === 0 ? -0.25 : 0.29 })
    const startBeat = index === 0 ? 0 : 62
    const download = () => call('freesound_import', {
      soundId: sound.id, trackId: track.trackId, startBeat, expectedRevision: channel.revision
    })
    let imported
    try { imported = await download() } catch (error) {
      if (!/preview download timed out|could not download the Freesound preview/i.test(error.message)) throw error
      report.findings.push(`Preview download failed for ${sound.id}. Retried with another eligible Freesound result.`)
      const alternative = suitable(sounds.filter(item => item.id !== sound.id))
      if (alternative) sound = alternative
      imported = await download()
    }
    report.samples.push({ title: sound.title, author: sound.author, source: sound.source, license: sound.license, credits: imported.credits, trackId: track.trackId })
    trackIds[index === 0 ? 'station' : 'click'] = track.trackId
    const { project } = await call('project_get')
    const original = project.clips.find(c => c.id === imported.clipId)
    await call('clip_add_audio', {
      trackId: track.trackId, source: imported.iri, startBeat: index === 0 ? 112 : 110, lengthBeats: original.lengthBeats
    })
  }
  const utilities = []
  for (let index = 0; index < 2; index++) {
    utilities.push(await call('plugin_load', { iri: pluginBase + 'jigutil/', track: 'master' }))
  }
  const masterIds = utilities.map(effect => effect.nodeId)
  report.masterChain = { iri: pluginBase + 'jigutil/', nodes: masterIds }
  const { project: routed } = await call('project_get')
  assert.equal(routed.master.audioInput, masterIds[0])
  assert.ok(routed.connections.some(edge => edge.from.node === masterIds[0] && edge.to.node === masterIds[1]))
  const masterGain = value => call('parameters_set_batch', {
    settings: masterIds.map(nodeId => ({ nodeId, symbol: 'gain', value }))
  })
  const { regionId } = await call('region_add', { label: 'Master-path proof', startBeat: 64, lengthBeats: 4 })
  async function render (scope, regionId) {
    const { revision } = await call('status')
    const meta = await call('audio_export_mix', { scope, regionId, expectedRevision: revision })
    const bytes = await waitFor('rendered WAV', () => readFile(join(output, meta.name)))
    const levels = wavLevels(bytes)
    assert.equal(levels.frames, meta.frames)
    assert.ok(Math.abs(meta.levels.peakDbFS - levels.peakDbFS) < 0.02)
    return { ...levels, beforeEncoding: meta.levels, file: meta.name }
  }
  await masterGain(-3)
  const attenuated = await render('region', regionId)
  await rename(join(output, attenuated.file), join(output, 'master-proof-minus-6.wav'))
  attenuated.file = 'master-proof-minus-6.wav'
  await masterGain(0)
  const unity = await render('region', regionId)
  report.masterProof = { attenuated, unity, deltaPeakDb: attenuated.peakDbFS - unity.peakDbFS }
  assert.ok(Math.abs(report.masterProof.deltaPeakDb + 6) < 0.1, JSON.stringify(report.masterProof))
  await call('region_remove', { regionId })
  await masterGain(-1.5)
  await call('envelope_add', {
    nodeId: report.instruments.lead.nodeId, symbol: 'cutoff',
    points: [{ atBeat: 0, value: 850, curve: 'step' }, { atBeat: 60, value: 850, curve: 'smooth' }, { atBeat: 70, value: 3700, curve: 'linear' }, { atBeat: 96, value: 1700 }]
  })
  await call('graph_apply_changes', { changes: [{
    op: 'addEnvelope', target: { kind: 'masterGain' },
    points: [{ atBeat: 0, value: 1, curve: 'step' }, { atBeat: 120, value: 1, curve: 'linear' }, { atBeat: 128, value: 0 }]
  }] })
  for (const [part, trackId] of Object.entries(trackIds)) {
    const [fromBeat, toBeat] = part === 'station' ? [0, 4] : part === 'click' ? [62, 64] : [64, 80]
    if (part === 'keys') {
      const compared = await call('audio_compare', { trackId, fromBeat, toBeat, gain: 0.38 })
      report.meters[part] = { before: compared.before, after: compared.after, variation: compared.variation, delta: compared.delta }
      assert.ok(Number.isFinite(compared.before.track.rmsDbFS), part + ' is silent')
      await call('graph_apply_changes', { changes: compared.changes, expectedRevision: compared.revision })
    } else {
      const measured = await call('audio_measure', { trackId, fromBeat, toBeat })
      report.meters[part] = { before: { track: measured.track, master: measured.master } }
      assert.ok(Number.isFinite(measured.track.rmsDbFS), part + ' is silent')
    }
  }
  const { revision } = await call('status')
  const saved = await call('project_save', { expectedRevision: revision })
  const archive = await waitFor('project ZIP', () => readFile(join(output, saved.name)))
  const files = await readZip(archive)
  assert.equal([...files.keys()].filter(name => name.endsWith('.ttl') && name.includes('.freesound-')).length, 2)
  report.project = { file: saved.name, audioFiles: saved.audioFiles }
  report.mix = await render('project')
  assert.equal(report.mix.fullScale, 0)
  report.status = await call('status')
}

try {
  bridge = createBridge({ callTimeoutMs: config.bridgeCallTimeoutMs, ...await setupSamples() })
  const port = await bridge.listen(config.bridgePort)
  const result = await withChrome(async ({ send, session, evaluate, base }) => {
    await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: output })
    await send('Page.navigate', { url: base + '/?blank&studio#pair=' + encodeURIComponent(bridge.token) }, session)
    await send('Page.bringToFront', {}, session)
    await waitFor('paired studio', () => bridge.connected)
    await evaluate('window.__jigdaw.engine.context.resume()', { gesture: true })
    const client = new Client({ name: 'last-train-home', version: '1' })
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:' + port + '/mcp')))
      await build(client)
      return { code: 0, lines: ['Song, master-bus proof and mix rendered.'] }
    } finally { await client.close() }
  })
  if (result.code !== 0) throw new Error(result.lines.join('\n'))
  console.log(result.lines.join('\n'))
} catch (error) {
  report.failure = error.message
  console.error(error.message)
  process.exitCode = 1
} finally {
  await writeFile(join(output, 'measurements.json'), JSON.stringify(report, null, 2) + '\n')
  await Promise.all([bridge?.close(), sidecar?.close()])
}
