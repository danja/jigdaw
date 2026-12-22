// bin/check-audio-comparison.js
// Run a bounded gain adjustment from outside a fresh studio through the actual HTTP bridge.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createBridge, MCP_PATH } from '../src/mcp/BridgeServer.js'
import { readHostConfig } from '../src/host/HostConfig.js'
import { encodeWav } from '../src/host/Wav.js'
import { withChrome, waitFor } from './chrome-session.js'

async function exercise (client, evaluate) {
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
}

const config = readHostConfig(JSON.parse(await readFile(new URL('../web/host.json', import.meta.url), 'utf8')))
const bridge = createBridge({ callTimeoutMs: config.bridgeCallTimeoutMs })
const port = await bridge.listen(config.bridgePort)
try {
  const result = await withChrome(async ({ send, session, evaluate, base }) => {
    await send('Page.navigate', { url: base + '/?blank&studio' }, session)
    await send('Page.bringToFront', {}, session)
    await waitFor('studio', () => evaluate('!!window.jigdaw?.mcp'))
    await evaluate(`(async () => {
      for (const registration of await navigator.serviceWorker.getRegistrations()) await registration.unregister()
      for (const key of await caches.keys()) await caches.delete(key)
      if (document.hidden || !navigator.userActivation.hasBeenActive) throw Error('Studio needs foreground activation')
      await window.__jigdaw.engine.context.resume()
      document.querySelector('#bridge-token').value = ${JSON.stringify(bridge.token)}
      document.querySelector('#bridgebar').requestSubmit()
    })()`, { gesture: true })
    await waitFor('studio pairing', () => bridge.connected)
    const client = new Client({ name: 'audio-comparison-check', version: '1' })
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}${MCP_PATH}`)))
      await exercise(client, evaluate)
    } finally {
      await client.close()
    }
    return { code: 0, lines: [] }
  })
  for (const line of result.lines) console.error(line)
  process.exitCode = result.code
} finally {
  await bridge.close()
}
