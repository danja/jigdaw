// examples/essentials-tests/run.js
//
// Builds each setup in a live Jiggy over MCP, plays it, renders it, measures it, and writes what it found into the checklist.
//
//   node examples/essentials-tests/run.js [plugin ...]      every plugin, or the ones named
//
// Every edit, the playing, the measuring, the export and the save go through the MCP bridge, as an agent's would. The browser is driven only to pair,
// to take in downloads and to listen to what it plays. The plugins come from a checkout of jig-essentials beside this one, served at their published
// addresses, so what is tested is the working copy and what is saved names the published plugin.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { sleep, waitFor, withChrome } from '../../bin/chrome-session.js'
import { createBridge, MCP_PATH } from '../../src/mcp/BridgeServer.js'
import { readHostConfig } from '../../src/host/HostConfig.js'
import { MIN_DB, sound } from './analyse.js'
import { readFindings, writeChecklist } from './checklist.js'
import { BPM, SETUPS } from './setups.js'

const folder = fileURLToPath(new URL('.', import.meta.url))
const plugins = resolve(folder, '../../../jig-essentials/plugins')
const PUBLISHED = 'https://strandz.it/jig-essentials/plugins/'
const TYPES = { '.ttl': 'text/turtle', '.js': 'text/javascript', '.wasm': 'application/wasm', '.html': 'text/html', '.json': 'application/json', '.wav': 'audio/wav', '.sf2': 'application/octet-stream' }
const LIVE_SECONDS = 2.5
const LOOP_SECONDS = 11
const db = value => value <= MIN_DB ? 'silence' : `${value.toFixed(1)} dB`

const names = process.argv.slice(2)
const unknown = names.filter(name => !SETUPS.some(s => s.name === name))
if (unknown.length > 0) throw new Error(`Not a plugin with a setup: ${unknown.join(', ')}`)
if (!existsSync(plugins)) throw new Error(`No jig-essentials checkout at ${plugins}`)
const chosen = names.length > 0 ? SETUPS.filter(s => names.includes(s.name)) : SETUPS

for (const name of ['renders', 'sessions']) await mkdir(join(folder, name), { recursive: true })
const downloads = await mkdtemp(join(tmpdir(), 'jig-essentials-'))
const config = readHostConfig(JSON.parse(await readFile(new URL('../../web/host.json', import.meta.url), 'utf8')))
const bridge = createBridge({ callTimeoutMs: config.bridgeCallTimeoutMs })
const port = await bridge.listen(config.bridgePort)

/** Keep what the page sends to the speakers, so that what is heard live can be measured too. */
const LISTEN = `(() => {
  const connect = AudioNode.prototype.connect
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to instanceof AudioDestinationNode && this.context instanceof AudioContext && !window.__heard) {
      window.__heard = { blocks: [], keep: false, rate: this.context.sampleRate }
      const tap = this.context.createScriptProcessor(4096, 2, 2)
      tap.onaudioprocess = event => { if (window.__heard.keep) window.__heard.blocks.push([0, 1].map(c => event.inputBuffer.getChannelData(c).slice())) }
      connect.call(this, tap)
      connect.call(tap, to)
    }
    return connect.call(this, to, ...rest)
  }
})()`

/** What was heard, as the bytes of a 16-bit stereo WAV. `fromFirst` leaves out what came before the first sound. */
const HEARD = fromFirst => `(async () => {
  const { blocks } = window.__heard
  const frames = blocks.length * 4096
  const bytes = new DataView(new ArrayBuffer(frames * 4))
  let first = -1
  blocks.forEach((channels, b) => { for (let i = 0; i < 4096; i++) channels.forEach((data, c) => {
    if (first < 0 && Math.abs(data[i]) > 0.001) first = b * 4096 + i
    bytes.setInt16((b * 4096 + i) * 4 + c * 2, Math.max(-1, Math.min(1, data[i])) * 32767, true)
  }) })
  const from = ${fromFirst} ? Math.max(0, first) : 0
  return new Promise(resolve => {
    const reader = new FileReader()
    reader.onload = () => resolve({ rate: window.__heard.rate, pcm: reader.result.split(',')[1] ?? '' })
    reader.readAsDataURL(new Blob([bytes.buffer.slice(from * 4)]))
  })
})()`

function wav (pcm, rate) {
  const head = Buffer.alloc(44)
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22); head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(rate * 4, 28); head.writeUInt16LE(4, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([head, pcm])
}

async function test (setup, { send, session, evaluate, base }) {
  await send('Page.navigate', { url: `${base}/?blank&studio` }, session)
  await waitFor('the studio', () => evaluate('!!window.jigdaw?.mcp'))
  await evaluate(`(() => {
    const step = document.querySelector('#show-step')
    step.value = 'advanced'
    step.dispatchEvent(new Event('change', { bubbles: true }))
    document.querySelector('#together summary').click()
    document.querySelector('#bridge-token').value = ${JSON.stringify(bridge.token)}
    document.querySelector('#bridgebar').requestSubmit()
  })()`, { gesture: true })
  const client = new Client({ name: 'essentials-tests', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}${MCP_PATH}`)))
  const call = async (tool, args = {}) => {
    const result = JSON.parse((await client.callTool({ name: tool, arguments: args }, undefined, { timeout: 120000 })).content[0].text)
    assert.equal(result.ok, true, `${tool} ${JSON.stringify(args).slice(0, 200)}: ${result.error}`)
    return result
  }
  try {
    await waitFor('pairing', async () => (await call('status')).ok)
    await call('project_info', { title: `Jig Essentials: ${setup.name}`, notes: `${setup.plays}. ${setup.expect}.` })
    await call('transport_configure', { tempo: BPM, beatsPerBar: 4, loopEnabled: false })

    const nodes = {}
    const defaults = {}
    async function chain (list, track) {
      let trackId = track
      let previous = null
      for (const [plugin, settings] of list) {
        const loaded = await call('plugin_load', { iri: `${PUBLISHED}${plugin}/`, ...(trackId ? { track: trackId } : {}) })
        trackId ??= loaded.trackId
        nodes[plugin] = loaded.nodeId
        defaults[plugin] = Object.fromEntries(loaded.parameters.map(p => [p.symbol, p.default]))
        if (previous && track !== 'master') assert.equal(loaded.joined, previous, `${plugin} is joined to what is before it`)
        previous = loaded.nodeId
        const set = Object.entries(settings).map(([symbol, value]) => ({ nodeId: loaded.nodeId, symbol, value }))
        if (set.length > 0) await call('parameters_set_batch', { settings: set })
      }
      return trackId
    }

    const tracks = []
    for (const { label, chain: list, clips, muted } of setup.tracks) {
      const trackId = await chain(list)
      tracks.push(trackId)
      await call('track_set', { trackId, label })
      if (muted) await call('track_set_channel', { trackId, muted: true })
      for (const clip of clips) await call('clip_add', { trackId, ...clip })
    }
    if (setup.master) await chain(setup.master, 'master')
    for (const { from, to, toPort } of setup.wires ?? []) await call('connection_add', { from: nodes[from], to: nodes[to], toPort })
    for (const { symbol, points } of setup.envelopes ?? []) await call('envelope_add', { nodeId: nodes[setup.name], symbol, points })
    const beats = Math.max(16, ...setup.tracks.flatMap(t => t.clips.map(c => c.startBeat + c.lengthBeats)))
    const { regionId } = await call('region_add', { label: setup.name, startBeat: 0, lengthBeats: beats })

    // The smoke test: it plays, live, and nothing has failed.
    await evaluate('window.__heard.blocks.length = 0; window.__heard.keep = true')
    await call('transport_play', { fromBeat: 0 })
    if (setup.press) await call('parameter_trigger', { nodeId: nodes[setup.name], symbol: setup.press })
    await sleep((setup.live ? LOOP_SECONDS : LIVE_SECONDS) * 1000)
    const { nodes: loaded, errors, cycles } = await call('diagnostics')
    await evaluate('window.__heard.keep = false')
    await call('transport_stop')
    const { rate, pcm } = await evaluate(HEARD(Boolean(setup.live)))
    const heardBytes = wav(Buffer.from(pcm, 'base64'), rate)
    const heard = sound(heardBytes, BPM)
    const failures = loaded.filter(n => !n.loaded || n.failed).map(n => `${n.plugin} ${n.failed ?? 'not loaded'}`)
    const checks = [[failures.length === 0 && errors.length === 0 && cycles.length === 0, `no plugin failed${failures.length ? `: ${failures.join(', ')}` : ''}`]]
    checks.push([heard.peak() > -50, `live, a peak of ${db(heard.peak())}`])

    const kept = name => join(folder, 'renders', `${name}.wav`)
    async function render (name) {
      const { revision } = await call('status')
      const measured = await call('audio_measure', { trackId: tracks.at(-1), fromBeat: 0, toBeat: beats })
      const { name: file } = await call('audio_export_mix', { scope: 'region', regionId, expectedRevision: revision })
      const bytes = await waitFor('the WAV', async () => { const b = await readFile(join(downloads, file)); return b.length > 44 && b.readUInt32LE(4) + 8 === b.length && b })
      await rename(join(downloads, file), kept(name))
      const rendered = sound(bytes, BPM)
      const { master } = measured
      // Measured before it is written, since a 16-bit file cannot hold more than full scale and would hide how far over it was.
      checks.push([master.peakDbFS < 0, `peak${name.slice(setup.name.length).replace('-', ' ')} ${db(master.peakDbFS)}`])
      if (master.nonFinite > 0) checks.push([false, `${master.nonFinite} samples are not numbers`])
      if (master.rmsDbFS === null || Math.abs(master.rmsDbFS - rendered.rms()) > 0.3) checks.push([false, `audio_measure says ${master.rmsDbFS} dB and the WAV ${rendered.rms().toFixed(2)}`])
      return rendered
    }
    let wet = heard
    let dry
    if (setup.live) await writeFile(kept(setup.name), heardBytes)
    else wet = await render(setup.name)
    if (setup.compare) {
      await call('node_bypass', { nodeId: nodes[setup.name], bypassed: true })
      dry = await render(`${setup.name}-bypassed`)
      await call('node_bypass', { nodeId: nodes[setup.name], bypassed: false })
    }
    let quiet
    if (setup.quieter) {
      const { output } = { ...defaults[setup.name], ...setup.tracks[0].chain[0][1] }
      const turn = value => call('parameter_set', { nodeId: nodes[setup.name], symbol: 'output', value })
      await turn(output + setup.quieter)
      quiet = await render(`${setup.name}-quieter`)
      await turn(output)
    }
    checks.push(...setup.check({ wet, dry, quiet }))

    const { revision } = await call('status')
    const { name: filename } = await call('project_save', { expectedRevision: revision })
    await waitFor(`the session file ${filename}`, () => existsSync(join(downloads, filename)))
    await rename(join(downloads, filename), join(folder, 'sessions', `${setup.name}${extname(filename)}`))
    return { result: checks.every(([passed]) => passed) ? 'pass' : 'fail', measured: [...checks.map(([passed, words]) => passed ? words : `FAILED: ${words}`)] }
  } finally { await client.close() }
}

let failed = 0
try {
  const result = await withChrome(async page => {
    const { send, session, onEvent } = page
    await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads })
    await send('Network.enable', {}, session)
    await send('Network.setBypassServiceWorker', { bypass: true }, session)
    await send('Page.addScriptToEvaluateOnNewDocument', { source: LISTEN }, session)
    await send('Fetch.enable', { patterns: [{ urlPattern: `${PUBLISHED}*` }] }, session)
    onEvent('Fetch.requestPaused', session, async ({ requestId, request }) => {
      const path = resolve(plugins, new URL(request.url).pathname.slice(new URL(PUBLISHED).pathname.length) + (request.url.endsWith('/') ? 'profile.ttl' : ''))
      const body = path.startsWith(plugins + sep) ? await readFile(path).catch(() => null) : null
      await send('Fetch.fulfillRequest', {
        requestId, responseCode: body ? 200 : 404, body: (body ?? Buffer.from('')).toString('base64'),
        responseHeaders: [{ name: 'access-control-allow-origin', value: '*' }, { name: 'content-type', value: TYPES[extname(path)] ?? 'application/octet-stream' }]
      }, session)
    })
    for (const setup of chosen) {
      const found = await test(setup, page).catch(error => ({ result: 'fail', measured: [`FAILED: ${error.message}`] }))
      const findings = await readFindings()
      // A note about a plugin is written by whoever looked into it, and outlives a run.
      findings[setup.name] = { ...found, ...(findings[setup.name]?.note ? { note: findings[setup.name].note } : {}) }
      await writeFile(join(folder, 'findings.json'), JSON.stringify(findings, null, 2) + '\n')
      await writeChecklist()
      if (found.result === 'fail') failed++
      console.log(`${found.result === 'pass' ? 'pass' : 'FAIL'}  ${setup.name}\n      ${found.measured.join('\n      ')}`)
    }
    return { code: 0, lines: [] }
  }, { flags: ['--autoplay-policy=no-user-gesture-required'] })
  for (const line of result.lines) console.log(line)
  process.exitCode = result.code || (failed > 0 ? 1 : 0)
} finally {
  await bridge.close()
  await rm(downloads, { recursive: true, force: true })
}
