// bin/check-audio-comparison.js
// Run a bounded gain adjustment from outside a fresh studio through the actual HTTP bridge.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createBridge, MCP_PATH } from '../src/mcp/BridgeServer.js'
import { readHostConfig } from '../src/host/HostConfig.js'
import { encodeWav } from '../src/host/Wav.js'
import { readZip } from '../src/host/Zip.js'
import { serveVariableGenerator } from '../src/testing/VariableGenerator.js'
import { withChrome, waitFor, sleep } from './chrome-session.js'

async function exercise (client, evaluate, downloads) {
  async function call (name, args) {
    const reply = await client.callTool({ name, arguments: args })
    const result = JSON.parse(reply.content[0].text)
    assert.equal(result.ok, true, name + ': ' + result.error)
    return result
  }

  const { tools } = await client.listTools()
  assert.ok(tools.some(t => t.name === 'audio_compare'))
  const tone = Float32Array.from({ length: 48000 }, (_, i) => 0.25 * Math.sin(i * Math.PI / 24))
  const source = 'data:audio/wav;base64,' + Buffer.from(encodeWav([tone], 48000)).toString('base64')
  const clip = { source, startBeat: 0, lengthBeats: 2 }
  const { trackId } = await call('track_add', {})
  const { revision } = await call('clip_add_audio', { trackId, ...clip })
  if (downloads) {
    const staleExport = await client.callTool({ name: 'audio_export_stems', arguments: { expectedRevision: revision - 1 } })
    assert.equal(staleExport.isError, true)
    assert.match(JSON.parse(staleExport.content[0].text).error, /stale project revision/i)
    const stems = await call('audio_export_stems', { expectedRevision: revision })
    assert.equal(stems.revision, revision)
    assert.equal(stems.entries.length, 1)
    const zip = await waitFor('stem ZIP download', () => readFile(join(downloads, stems.name)))
    const files = await readZip(zip)
    assert.deepEqual([...files.keys()], stems.entries)
    const wav = files.get(stems.entries[0])
    assert.equal(Buffer.from(wav.subarray(0, 4)).toString(), 'RIFF')
    assert.ok(wav.length > 44)
    console.log('Downloaded and opened the stem ZIP through HTTP MCP')
  }
  const range = { trackId, fromBeat: 0.25, toBeat: 1 }
  const pending = client.callTool({ name: 'audio_compare', arguments: { ...range, gain: 1, toBeat: 180 } })
  await waitFor('offline bounce', () => evaluate('window.__jigdaw.bounce.busy'))
  await call('audio_preview', { action: 'cancel' })
  const cancelled = JSON.parse((await pending).content[0].text)
  assert.equal(cancelled.ok, false)
  assert.match(cancelled.error, /abort/i)
  console.log('Cancelled an active HTTP comparison')
  const targetDb = -3
  let gain = 0.5
  let result
  for (let attempt = 0; attempt < 3; attempt++) {
    result = await call('audio_compare', { ...range, gain, expectedRevision: revision })
    assert.equal(result.variation.track.status, 'identical')
    assert.equal(result.variation.master.status, 'identical')
    const measured = result.delta.track.rmsDb
    assert.ok(Number.isFinite(measured))
    assert.ok(result.frames > 0 && result.after.master.peakDbFS < 0)
    assert.ok(Math.abs(measured - result.delta.master.rmsDb) < 0.001)
    if (attempt === 0) assert.ok(Math.abs(measured + 6.0206) < 0.001)
    console.log(result.frames, 'frames, gain', gain, 'measured change', measured, 'dB')
    if (Math.abs(targetDb - measured) < 0.01) break
    gain *= 10 ** ((targetDb - measured) / 20)
  }
  assert.ok(Math.abs(result.delta.track.rmsDb - targetDb) < 0.01)
  for (const action of ['before', 'after', 'stop']) {
    await call('audio_preview', { action, previewId: result.previewId })
  }
  await call('track_set_channel', { trackId, gain, expectedRevision: revision })
  const stale = await client.callTool({ name: 'audio_preview', arguments: { action: 'after', previewId: result.previewId } })
  assert.match(JSON.parse(stale.content[0].text).error, /changed/)
  await call('history_undo', {})
  const control = await call('audio_compare', { ...range, gain: 1 })
  assert.equal(control.originalGain, 1)
  assert.equal(control.delta.track.rmsDb, 0)
  await call('track_set_channel', { trackId, muted: true })
  const other = await call('track_add', {})
  await call('clip_add_audio', { trackId: other.trackId, ...clip })
  const muted = await call('audio_compare', { ...range, gain })
  assert.equal(muted.after.track.silentFrames, muted.frames)
  assert.ok(Number.isFinite(muted.after.master.rmsDbFS))
  const changes = [
    { op: 'setTrackChannel', track: trackId, muted: false, gain: 0.5 },
    { op: 'setTrackChannel', track: other.trackId, muted: true }
  ]
  const grouped = await call('audio_compare', { ...range, changes })
  assert.deepEqual(grouped.changes, changes)
  assert.equal(grouped.before.track.silentFrames, grouped.frames)
  assert.ok(Math.abs(grouped.delta.master.rmsDb + 6.0206) < 0.001)
  await call('graph_apply_changes', { changes: grouped.changes, expectedRevision: muted.revision })
  await call('history_undo', {})
  const restored = await call('audio_compare', { ...range, gain })
  assert.deepEqual(restored.before, muted.before)
  console.log('Undo and silence controls passed, master RMS', muted.after.master.rmsDbFS, 'dBFS')
  await call('clip_add_audio', { trackId: other.trackId, ...clip, startBeat: 242 })
  const late = await call('audio_compare', { trackId: other.trackId, fromBeat: 242.25, toBeat: 243, gain: 0.5 })
  assert.equal(late.frames, grouped.frames)
  assert.equal(late.variation.master.status, 'identical')
  assert.ok(Math.abs(late.delta.master.rmsDb + 6.0206) < 0.001)
  console.log('Compared', late.frames, 'frames after two minutes')
  await call('track_set_channel', { trackId: other.trackId, muted: true })
  const fixture = await serveVariableGenerator()
  try {
    return await compareTakes(call, evaluate, fixture.iri)
  } finally {
    fixture.close()
  }
}

async function compareTakes (call, evaluate, iri) {
  const { trackId, nodeId } = await call('plugin_load', { iri })
  const variable = await call('audio_compare', { trackId, gain: 0.5, fromBeat: 0, toBeat: 1 })
  assert.equal(variable.variation.track.status, 'variable')
  assert.equal(variable.variation.master.status, 'variable')

  const live = await call('track_add', {})
  const input = JSON.stringify(live.trackId)
  await evaluate(`(() => {
    const { engine } = window.__jigdaw
    const context = engine.context
    const source = context.createOscillator()
    const gain = context.createGain()
    const dest = context.createMediaStreamDestination()
    gain.gain.value = 0.05
    source.connect(gain).connect(dest)
    engine.openInput(${input}, dest.stream)
    source.start()
    source.stop(context.currentTime + 5)
    document.querySelector('#record').click()
  })()`, { gesture: true })
  await waitFor('recording', () => evaluate('document.querySelector("#record").getAttribute("aria-pressed") === "true"'))
  await sleep(700)
  await evaluate('document.querySelector("#record").click()', { gesture: true })
  const tracks = [trackId, live.trackId]
  const takes = await waitFor('both recordings', () => evaluate(`(() => {
    const clips = window.__jigdaw.dispatcher.project.clips
    const takes = ${JSON.stringify(tracks)}.map(id => clips.find(c => c.track === id))
    return takes.every(Boolean) && takes.map(c => [c.startBeat, c.startBeat + c.lengthBeats])
  })()`))
  await call('transport_stop', {})
  await evaluate(`window.__jigdaw.engine.closeInput(${input})`)
  await call('node_remove', { nodeId })
  const fromBeat = Math.max(...takes.map(t => t[0])) + 0.1
  const toBeat = Math.min(...takes.map(t => t[1])) - 0.1
  for (const id of tracks) {
    const replay = await call('audio_compare', { trackId: id, gain: 0.5, fromBeat, toBeat })
    assert.equal(replay.variation.track.status, 'identical')
    assert.equal(replay.variation.master.status, 'identical')
    assert.ok(Number.isFinite(replay.before.track.rmsDbFS))
    assert.ok(Math.abs(replay.delta.track.rmsDb + 6.0206) < 0.001)
    console.log(id, replay.frames, 'recorded frames, repeatable, change', replay.delta.track.rmsDb, 'dB')
  }
  const range = { trackId: live.trackId, fromBeat, toBeat, gain: 0.5 }
  const reference = await call('audio_compare', range)
  return { range, before: reference.before }
}

async function pair (evaluate, bridge) {
  await waitFor('studio', () => evaluate('!!window.jigdaw?.mcp'))
  await evaluate(`(async () => {
    if (document.hidden || !navigator.userActivation.hasBeenActive) throw Error('Studio needs foreground activation')
    await window.__jigdaw.engine.context.resume()
    document.querySelector('#bridge-token').value = ${JSON.stringify(bridge.token)}
    document.querySelector('#bridgebar').requestSubmit()
  })()`, { gesture: true })
  await waitFor('studio pairing', () => bridge.connected)
}

async function checkProjectFiles (client, downloads, range, before, evaluate, bridge) {
  async function call (name, args = {}, expectedError = null) {
    const reply = await client.callTool({ name, arguments: args })
    const result = JSON.parse(reply.content[0].text)
    if (expectedError) {
      assert.equal(reply.isError, true)
      assert.match(result.error, expectedError)
    } else assert.equal(result.ok, true, name + ': ' + result.error)
    return result
  }
  const { revision, sessionId } = await call('status')
  const saved = await call('project_save', { expectedRevision: revision })
  assert.equal(saved.kind, 'zip')
  assert.ok(saved.audioFiles >= 2)
  const bytes = await waitFor('saved project ZIP', () => readFile(join(downloads, saved.name)))
  const source = bytes.toString('base64')
  const note = call('revision_wait', { sessionId, revision: saved.revision })
  await waitFor('revision wait in the studio', () => evaluate('document.querySelector("#log").textContent.includes(": revision_wait")'))
  const changed = await call('track_set_channel', { trackId: range.trackId, gain: 0.25, expectedRevision: saved.revision })
  // `unread` is there too: the recording the page made was the person's, and this client has not asked about it.
  const { unread: _, ...noted } = await note
  assert.deepEqual(noted, { ok: true, sessionId, revision: changed.revision, changed: true })
  await evaluate('document.querySelector("#bridgebar").requestSubmit()')
  await waitFor('bridge disconnect', () => !bridge.connected)
  await call('status', {}, /no jiggy page is connected/i)
  await pair(evaluate, bridge)
  const resumed = await call('revision_wait', { sessionId, revision: saved.revision })
  assert.equal(resumed.revision, changed.revision)
  assert.equal(resumed.changed, true)
  const { project } = await call('project_get')
  assert.equal(project.tracks.find(track => track.id === range.trackId).channel.gain, 0.25)
  console.log('Observed a revision and verified the committed edit after re-pairing')
  await call('project_open', { source, format: 'zip-base64', expectedRevision: saved.revision }, /stale project revision/i)
  await call('project_open', { source: 'this is not Turtle', expectedRevision: changed.revision }, /parse|unexpected|expected/i)
  const edited = await call('audio_compare', range)
  assert.ok(edited.before.track.rmsDbFS < before.track.rmsDbFS)
  const reopened = await call('project_open', { source, format: 'zip-base64', expectedRevision: changed.revision })
  const replay = await call('audio_compare', { ...range, expectedRevision: reopened.revision })
  assert.deepEqual(replay.before, before)
  console.log('Saved and reopened a project ZIP with recorded media through HTTP MCP')
}

const config = readHostConfig(JSON.parse(await readFile(new URL('../web/host.json', import.meta.url), 'utf8')))
const upgradeAt = process.argv.indexOf('--upgrade')
const upgradeArgs = upgradeAt < 0 ? [] : process.argv.slice(upgradeAt + 1)
if (upgradeAt >= 0 && upgradeArgs.length !== 2) throw new Error('Supply the previous and replacement extracted desktop directories')
const upgrade = await Promise.all(upgradeArgs.map(path => realpath(path)))
if (upgrade.length && upgrade[0] === upgrade[1]) throw new Error('Use two separate extracted desktop directories')
const recover = process.argv.includes('--recovery') || upgrade.length > 0
const bridge = createBridge({ callTimeoutMs: config.bridgeCallTimeoutMs })
const port = await bridge.listen(config.bridgePort)
const downloads = await mkdtemp(join(tmpdir(), 'jiggy-mcp-downloads-'))
try {
  const result = await withChrome(async ({ send, session, evaluate, base, openTab, replaceServer }) => {
    await send('Page.navigate', { url: base + '/?blank&studio' }, session)
    await send('Page.bringToFront', {}, session)
    await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads })
    await waitFor('studio', () => evaluate('!!window.jigdaw?.mcp'))
    await evaluate(`(async () => {
      for (const registration of await navigator.serviceWorker.getRegistrations()) await registration.unregister()
      for (const key of await caches.keys()) await caches.delete(key)
    })()`)
    await pair(evaluate, bridge)
    const client = new Client({ name: 'audio-comparison-check', version: '1' })
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}${MCP_PATH}`)))
      const { range, before } = await exercise(client, evaluate, upgrade.length ? null : downloads)
      if (!recover) await checkProjectFiles(client, downloads, range, before, evaluate, bridge)
      if (recover) {
        let plugin
        if (upgrade.length) {
          const iri = new URL('/plugins/quartet/', base).href
          const loaded = await client.callTool({ name: 'plugin_load', arguments: { iri } })
          plugin = JSON.parse(loaded.content[0].text)
          assert.equal(plugin.ok, true, plugin.error)
          plugin.iri = iri
          const muted = await client.callTool({ name: 'track_set_channel', arguments: { trackId: plugin.trackId, muted: true } })
          assert.equal(JSON.parse(muted.content[0].text).ok, true)
        }
        await waitFor('autosave', () => evaluate('document.querySelector("#recovery-status").textContent.includes("was kept")'), (config.recoverySeconds + 8) * 1000)
        // Page.crash destroys the renderer without running unload handlers.
        void send('Page.crash', {}, session).catch(() => {})
        await waitFor('bridge disconnect after crash', () => !bridge.connected)
        if (upgrade.length) await replaceServer(upgrade[1])
        const fresh = await openTab()
        await send('Page.navigate', { url: base + '/?blank&studio' }, fresh.session)
        await send('Page.bringToFront', {}, fresh.session)
        await waitFor('recovery offer', () => fresh.evaluate('document.querySelector("#recover")?.getClientRects().length > 0'))
        await fresh.evaluate('document.querySelector("#recover-open").click()', { gesture: true })
        await waitFor('recovered recording', () => fresh.evaluate(`window.__jigdaw?.dispatcher.project.clips.some(c => c.track === ${JSON.stringify(range.trackId)})`))
        if (plugin) {
          const confirmed = await fresh.evaluate(`(() => {
            const { dispatcher } = window.__jigdaw
            const id = ${JSON.stringify(plugin.nodeId)}
            return dispatcher.project.nodes.find(node => node.id === id)?.pluginIri === ${JSON.stringify(plugin.iri)} &&
              Boolean(dispatcher.engineNode(id))
          })()`)
          assert.equal(confirmed, true, 'The saved plugin IRI must resolve and instantiate after replacing the server')
        }
        await pair(fresh.evaluate, bridge)
        const reply = await client.callTool({ name: 'audio_compare', arguments: range })
        const restored = JSON.parse(reply.content[0].text)
        assert.equal(restored.ok, true, restored.error)
        assert.deepEqual(restored.before, before)
        console.log(upgrade.length
          ? 'Recovered the recorded media and instantiated the saved plugin after replacing the desktop installation'
          : 'Recovered the recorded media after a renderer crash and compared it via the re-paired bridge')
      }
    } finally {
      await client.close()
    }
    return { code: 0, lines: [] }
  }, { desktop: upgrade[0] ?? recover })
  for (const line of result.lines) console.error(line)
  process.exitCode = result.code
} finally {
  await bridge.close()
  await rm(downloads, { recursive: true, force: true })
}
