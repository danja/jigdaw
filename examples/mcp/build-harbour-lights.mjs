// examples/mcp/build-harbour-lights.mjs
//
// Build Harbour Lights through the MCP bridge out of published Jig Essentials, hear it live, measure it, save it and render it.
//   CHROME_BIN=<chrome> node examples/mcp/build-harbour-lights.mjs examples/mcp/output/harbour-lights
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { withChrome, waitFor } from '../../bin/chrome-session.js'
import { createBridge } from '../../src/mcp/BridgeServer.js'
import { BAR, BUS, ENVELOPES, FADE, MASTER, RETURNS, SECTIONS, TEMPO, TRACKS, score } from './harbour-lights-score.mjs'

const output = resolve(process.argv[2] ?? 'examples/mcp/output/harbour-lights')
await mkdir(output, { recursive: false })
const published = 'https://strandz.it/jig-essentials/plugins/'
const config = JSON.parse(await readFile(new URL('../../web/host.json', import.meta.url)))
const report = { calls: 0, tools: {}, tracks: {}, live: {}, sections: {} }

async function build (client) {
  async function call (name, args = {}) {
    report.calls++
    report.tools[name] = (report.tools[name] ?? 0) + 1
    const reply = await client.callTool({ name, arguments: args }, undefined, { timeout: 120000 })
    const result = JSON.parse(reply.content[0].text)
    assert.equal(result.ok, true, `${name} ${JSON.stringify(args).slice(0, 200)}: ${JSON.stringify(result).slice(0, 600)}`)
    return result
  }
  const load = async (name, track, settings) => {
    const { nodeId } = await call('plugin_load', { iri: `${published}${name}/`, track })
    const values = Object.entries(settings).map(([symbol, value]) => ({ nodeId, symbol, value }))
    if (values.length > 0) await call('parameters_set_batch', { settings: values })
    return nodeId
  }

  await call('project_info', { title: 'Harbour Lights', notes: 'A test song in D minor for Jig Essentials, built over MCP.' })
  await call('transport_configure', { tempo: TEMPO, beatsPerBar: BAR, loopEnabled: false })
  for (const { name, bar, bars } of SECTIONS) await call('region_add', { label: name, startBeat: bar * BAR, lengthBeats: bars * BAR })

  const returns = {}
  for (const [name, { label, gain, plugins: [[plugin, settings]] }] of Object.entries(RETURNS)) {
    const { trackId } = await call('track_add', { label })
    returns[name] = report.tracks[name] = trackId
    await call('track_set', { trackId, audioInput: await load(plugin, trackId, settings) })
    await call('track_set_channel', { trackId, gain })
  }

  const parts = score()
  const nodes = {}
  for (const { part, label, gain, pan, plugins, ...sends } of TRACKS) {
    const { trackId } = await call('track_add', { label })
    report.tracks[part] = trackId
    nodes[part] = []
    for (const [name, settings] of plugins) nodes[part].push({ name, id: await load(name, trackId, settings) })
    await call('track_set', { trackId, midiInput: nodes[part][0].id })
    await call('track_set_channel', { trackId, gain, pan })
    for (const name of Object.keys(returns)) if (sends[name]) await call('send_add', { from: trackId, to: returns[name], level: sends[name] })
    // One clip a section, so that the arrangement can be read and edited.
    for (const { name, bar, bars } of SECTIONS) {
      const from = bar * BAR
      const notes = parts[part].filter(n => n.startBeat >= from && n.startBeat < from + bars * BAR).map(n => ({ ...n, startBeat: n.startBeat - from }))
      if (notes.length === 0) continue
      const { clipId } = await call('clip_add', { trackId, startBeat: from, lengthBeats: bars * BAR, notes })
      await call('clip_set', { clipId, label: name })
    }
  }

  // The kick alone is the kit's second output, and is what the bass and the pad make room for.
  for (const part of ['bass', 'pad']) {
    await call('connection_add', { from: nodes.drums[0].id, to: nodes[part].find(n => n.name === 'jigduck').id, fromPort: 1, toPort: 1 })
  }
  const bus = await call('track_bus', { trackIds: TRACKS.filter(t => t.bus).map(t => report.tracks[t.part]), label: 'Synth bus' })
  report.tracks.bus = bus.trackId
  await call('track_set', { trackId: bus.trackId, audioInput: await load(BUS[0], bus.trackId, BUS[1]) })
  for (const [part, index, symbol, points] of ENVELOPES) await call('envelope_add', { nodeId: nodes[part][index].id, symbol, points })
  for (const [name, settings] of MASTER) await load(name, 'master', settings)
  await call('graph_apply_changes', { changes: [{ op: 'addEnvelope', target: { kind: 'masterGain' }, points: FADE }] })

  // Every section heard live, a few seconds from its middle.
  for (const { name, bar, bars } of SECTIONS) {
    await call('transport_play', { fromBeat: (bar + bars / 2) * BAR })
    report.live[name] = await call('levels_read', { seconds: 4 })
    assert.ok(report.live[name].beat >= (bar + bars / 2) * BAR && report.live[name].beat < (bar + bars) * BAR, `${name} was heard at beat ${report.live[name].beat}`)
  }
  const { nodes: loaded, errors, cycles } = await call('diagnostics')
  await call('transport_stop')
  report.diagnostics = { nodes: loaded.length, failed: loaded.filter(n => !n.loaded || n.failed), errors, cycles }

  const current = async (name, args) => call(name, { ...args, expectedRevision: (await call('status')).revision })
  const saved = await current('project_save', {})
  await waitFor('the saved session', () => readFile(join(output, saved.name)))
  for (const { name, bar, bars } of SECTIONS) report.sections[name] = await current('audio_measure', { fromBeat: bar * BAR, toBeat: (bar + bars) * BAR })
  const mix = await current('audio_export_mix', { scope: 'project' })
  await waitFor('the rendered WAV', async () => (await readFile(join(output, mix.name))).length === mix.byteLength, 60000)
  report.files = { session: saved.name, mix: mix.name }
  report.mix = { seconds: mix.frames / mix.sampleRate, levels: mix.levels }
}

const db = value => (value === null || value === undefined ? '-' : value.toFixed(1))
/** RMS and peak of each track in each section, as heard, and the loudness of each measured offline. */
const table = () => [
  ['heard', ...SECTIONS.map(s => s.name)],
  ...[...Object.entries(report.tracks), ['master']].map(([part, id]) => [part, ...SECTIONS.map(({ name }) => {
    const { tracks, master } = report.live[name]
    const m = id ? tracks.find(t => t.trackId === id) : master
    return `${db(m.rmsDbFS)} / ${db(m.peakDbFS)}`
  })]),
  [],
  ['LUFS', ...SECTIONS.map(s => s.name)],
  ...[...Object.entries(report.tracks), ['master']].map(([part, id]) => [part, ...SECTIONS.map(({ name }) => {
    const { tracks, master } = report.sections[name]
    return db((id ? tracks.find(t => t.trackId === id) : master).loudness.integratedLufs)
  })])
].map(row => row.map((c, i) => String(c).padEnd(i ? 16 : 8)).join('')).join('\n')

let bridge
try {
  bridge = createBridge({ callTimeoutMs: Math.max(config.bridgeCallTimeoutMs, 120000) })
  const port = await bridge.listen(config.bridgePort)
  const result = await withChrome(async ({ send, session, evaluate, base }) => {
    await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: output })
    await send('Page.navigate', { url: `${base}/?blank&studio#pair=${encodeURIComponent(bridge.token)}` }, session)
    await send('Page.bringToFront', {}, session)
    await waitFor('the paired studio', () => bridge.connected)
    await evaluate('window.__jigdaw.engine.context.resume()', { gesture: true })
    const client = new Client({ name: 'harbour-lights', version: '1' })
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)))
      await build(client)
      return { code: 0, lines: [] }
    } finally { await client.close() }
  })
  if (result.code !== 0) throw new Error(result.lines.join('\n'))
  console.log(`Harbour Lights: ${report.calls} calls, ${report.diagnostics.nodes} plugins, ${report.mix.seconds.toFixed(1)} s, ${JSON.stringify(report.mix.levels.loudness)}`)
  console.log(table())
} catch (error) {
  report.failure = error.message
  console.error(error.message)
  process.exitCode = 1
} finally {
  await writeFile(join(output, 'measurements.json'), JSON.stringify(report, null, 2) + '\n')
  await bridge?.close()
}
