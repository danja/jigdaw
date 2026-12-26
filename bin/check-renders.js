// bin/check-renders.js
//
// A page renders, and changes its plugins, as often as it is asked to. Chrome lets a page hold about 125 WebAssembly memories, and each render makes every
// plugin again, so a piece of 25 plugins once failed at its fourth. A plugin that was removed kept its memory too, so the 125th
// one loaded failed. Only a real browser has the limit.
//
// A render runs in a frame of its own, whose classes are not the page's, so a piece one of our generators plays is rendered too: its
// notes come back to the page, and for a day every one was thrown away there.
//
//   npm run check:renders     exit 0 every render was made, 1 one failed, 3 Chrome is not available
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { withChrome, waitFor } from './chrome-session.js'

const PLUGINS = 25
const RENDERS = 8
// Well past the limit, and every plugin with a module several times over.
const SWAPS = 200
const folder = new URL('../plugins/', import.meta.url)
const WITH_MODULE = readdirSync(folder).filter(name => {
  const profile = new URL(`${name}/profile.json`, folder)
  return existsSync(profile) && JSON.parse(readFileSync(profile, 'utf8')).resources?.module
})

const result = await withChrome(async ({ send, session, evaluate, base }) => {
  await send('Browser.setDownloadBehavior', { behavior: 'deny' })
  await send('Page.navigate', { url: `${base}/?blank&studio` }, session)
  await waitFor('studio', () => evaluate('!!window.jigdaw?.mcp'))
  const call = async (name, args) => {
    const reply = await evaluate(`window.jigdaw.mcp.call(${JSON.stringify(name)}, ${JSON.stringify(args)})`, { gesture: true })
    assert.equal(reply.ok, true, `${name}: ${reply.error}`)
    return reply
  }
  const { trackId, nodeId } = await call('plugin_load', { iri: `${base}/plugins/monochord/` })
  await call('track_set', { trackId, midiInput: nodeId })
  await call('clip_add', { trackId, startBeat: 0, lengthBeats: 4, notes: [{ startBeat: 0, lengthBeats: 4, pitch: 57, velocity: 100 }] })
  for (let i = 1; i < PLUGINS; i++) await call('plugin_load', { iri: `${base}/plugins/parameq/`, track: trackId })
  const { nodes } = await call('diagnostics', {})
  assert.equal(nodes.filter(n => n.loaded && !n.failed).length, PLUGINS)

  const heard = []
  for (let i = 0; i < RENDERS; i++) heard.push((await call('audio_measure', { fromBeat: 0, toBeat: 2 })).master.rmsDbFS)
  assert.ok(heard[0] > -60, `there is something to hear: ${heard[0]} dB`)
  for (const rms of heard) assert.ok(Math.abs(rms - heard[0]) < 0.01, `every render is the same: ${heard.join(', ')}`)
  // The samples of a whole mix are read after the render's frame has gone.
  const mix = await call('audio_export_mix', {})
  assert.ok(mix.levels.rmsDbFS > -60, `the exported mix has sound in it: ${mix.levels.rmsDbFS} dB`)
  const { trackId: frozen } = await call('track_render', { trackId, mode: 'adjacent' })
  assert.ok(frozen, 'the track was rendered to a clip')
  assert.equal(await evaluate('document.querySelectorAll("iframe[srcdoc]").length'), 0, 'no frame is left behind')

  for (let i = 0; i < SWAPS; i++) {
    const { nodeId: swapped } = await call('plugin_load', { iri: `${base}/plugins/${WITH_MODULE[i % WITH_MODULE.length]}/`, track: trackId })
    await call('node_remove', { nodeId: swapped })
  }
  const generator = await call('plugin_load', { iri: `${base}/plugins/melgen/` })
  const voice = await call('plugin_load', { iri: `${base}/plugins/pulse/`, track: generator.trackId })
  await call('connection_add', { from: generator.nodeId, to: voice.nodeId, signalKind: 'Midi' })
  await call('track_set_channel', { trackId, muted: true })
  const played = (await call('audio_measure', { fromBeat: 0, toBeat: 8 })).master.rmsDbFS
  assert.ok(played > -50, `what a generator plays is in the render: ${played} dB`)
  return { code: 0, lines: [`what a generator plays is in the render, at ${played.toFixed(1)} dB`, `${RENDERS + 2} renders of ${PLUGINS} plugins in one page, all alike`, `${SWAPS} plugins added and removed, of ${WITH_MODULE.length} kinds`] }
}, { flags: ['--autoplay-policy=no-user-gesture-required'] })
console.log(result.lines.join('\n'))
process.exitCode = result.code
