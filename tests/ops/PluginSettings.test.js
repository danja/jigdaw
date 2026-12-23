// tests/ops/PluginSettings.test.js
//
// Everything a plugin is set to as one thing, and two of them compared, with the real loader and real plugins. Sam holds its words for itself, which
// the model never sees, so it is the one that has to be loaded again.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { resolve } from 'node:path'
import { PluginLoader } from '../../src/host/PluginLoader.js'
import { shapeValidatorFromFile } from '../../src/validate/files.js'
import { parseText } from '../../src/rdf/parse.js'
import { detectCapabilities } from '../../src/host/Capabilities.js'
import { Engine } from '../../src/engine/Engine.js'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'
import { signedDispatcher } from '../../src/ops/Attribution.js'
import { TrackClaims } from '../../src/mcp/TrackClaims.js'
import { OfflineContext, OfflineWorkletNode, sitePlugins } from '../../src/testing/OfflineHost.js'

const root = resolve(import.meta.dirname, '../..')
const ORIGIN = 'https://strandz.it/jigdaw/'
const [BOOST, TREMOLO, SAM] = ['boost', 'tremolo', 'sam'].map(name => `${ORIGIN}plugins/${name}/`)

let validator
let d
beforeAll(async () => { validator = await shapeValidatorFromFile(resolve(root, 'vocabs/shapes.ttl')) })
beforeEach(() => {
  const site = sitePlugins(ORIGIN, resolve(root, 'plugins'))
  const loader = new PluginLoader({ fetch: site.fetch, parse: parseText, validator, capabilities: detectCapabilities({ WebAssembly }), processorUrl: site.processorUrl })
  const engine = new Engine({ context: new OfflineContext({ sampleRate: 48000 }), loader, AudioWorkletNode: OfflineWorkletNode })
  const original = engine.requestState.bind(engine)
  engine.requestState = (id, options) => original(id, { ...options, timeoutMs: 50 })
  d = new OpDispatcher({ engine })
})
const words = async id => new TextDecoder().decode((await d.getNodeState(id)).text)
const say = (id, text) => d.loadAsset(id, 'text', new TextEncoder().encode(text).buffer)
const value = (id, symbol) => d.project.node(id).settings.get(symbol) ?? d.engineNode(id).profile.ports.find(p => p.symbol === symbol).defaultValue
const heard = (id, symbol) => d.audioParams(id, symbol)[0].valueAt(0)
const steps = () => d.history().done.length
/** Go to a side and be told it worked. */
const go = async (id, to, options) => { const r = await d.comparePlugin(id, { to, ...options }); expect(r.ok, r.message).toBe(true); return r }

describe('all the settings of a plugin', () => {
  let trem
  beforeEach(async () => { trem = (await d.addPlugin(TREMOLO)).nodeId; d.clearHistory() })

  it('are read whole, touched or not, and leave out what is pressed rather than set', async () => {
    d.setParameter(trem, 'depth', 0.25)
    const { profile } = d.engineNode(trem)
    const read = await d.getPluginSettings(trem)
    expect(read).toMatchObject({ ok: true, plugin: TREMOLO, state: null })
    expect(Object.keys(read.settings)).toEqual(profile.ports.map(p => p.symbol))
    expect(read.settings.depth).toBe(0.25)
    profile.ports[0].trigger = true
    expect(Object.keys((await d.getPluginSettings(trem)).settings)).toEqual(profile.ports.slice(1).map(p => p.symbol))
  })

  it('are put back in one step, heard, with what is not named at its default, and undone in one', async () => {
    d.setParameter(trem, 'depth', 0.25)
    d.setParameter(trem, 'rate', 7)
    const { revision } = d
    const rate = d.engineNode(trem).profile.ports.find(p => p.symbol === 'rate').defaultValue
    const result = await d.setPluginSettings(trem, { settings: { depth: 0.75 } }, { label: 'Use preset Deep' })
    expect(result).toMatchObject({ ok: true, revision: revision + 1, reloaded: false, notes: [] })
    expect([...result.changed].sort()).toEqual(['depth', 'rate'])
    expect([value(trem, 'depth'), heard(trem, 'depth'), value(trem, 'rate')]).toEqual([0.75, expect.closeTo(0.75), rate])
    expect(d.history().done.at(-1)).toBe('Use preset Deep')
    await d.undo()
    expect([value(trem, 'depth'), heard(trem, 'depth'), value(trem, 'rate')]).toEqual([0.25, expect.closeTo(0.25), 7])
  })

  it('make no step where there is nothing to change', async () => {
    const { settings, state } = await d.getPluginSettings(trem)
    expect(await d.setPluginSettings(trem, { settings, state })).toMatchObject({ ok: true, changed: [], reloaded: false })
    expect(steps()).toBe(0)
  })

  it('say what was left out and what automation will take back', async () => {
    d.apply([{ op: 'addEnvelope', target: { node: trem, symbol: 'depth' }, points: [{ atBeat: 0, value: 1 }] }])
    const { notes } = await d.setPluginSettings(trem, { settings: { depth: 0.1, gone: 3 } })
    expect(notes).toEqual(['Tremolo has no setting gone now, so that was left out', 'Depth is automated, and follows that while it plays'])
  })

  it('are refused for a plugin that is not there, and for an agent on a track another has claimed', async () => {
    expect(await d.getPluginSettings('zz')).toMatchObject({ ok: false, message: 'no such node: zz' })
    d.apply([{ op: 'addNode', id: 'out', track: d.project.node(trem).track, pluginIri: 'https://x.test/', label: 'Out' }])
    expect(await d.setPluginSettings('out', { settings: {} })).toMatchObject({ ok: false, message: 'Out is not loaded, so it cannot be set' })
    const claims = new TrackClaims({ project: () => d.project, isHere: () => true })
    d.guardEdits((by, ids) => claims.refusal(by, ids))
    claims.claim('keys', [d.project.node(trem).track])
    expect(await signedDispatcher(d, 'bass').setPluginSettings(trem, { settings: { depth: 0.1 } })).toMatchObject({ ok: false, kind: 'claimed' })
    expect(value(trem, 'depth')).not.toBe(0.1)
  })

  it('are refused before anything is begun where the plugin would be loaded again', async () => {
    const { nodeId: sam, trackId } = await d.addPlugin(SAM)
    const kept = await d.getPluginSettings(sam)
    say(sam, 'keys is writing these')
    const claims = new TrackClaims({ project: () => d.project, isHere: () => true })
    d.guardEdits((by, ids) => claims.refusal(by, ids))
    claims.claim('keys', [trackId])
    const { revision } = d
    expect(await signedDispatcher(d, 'bass').setPluginSettings(sam, kept)).toMatchObject({ ok: false, kind: 'claimed' })
    expect([d.revision, await words(sam)]).toEqual([revision, 'keys is writing these'])
  })

  it('bring what a plugin holds for itself, there and back, and leave it joined', async () => {
    const { nodeId: sam, trackId: track } = await d.addPlugin(SAM)
    const { nodeId: boost } = await d.addPlugin(BOOST, { track })
    expect(d.apply([{ op: 'addConnection', from: { node: sam, portIndex: 0 }, to: { node: boost, portIndex: 0 }, signalKind: 'http://purl.org/stuff/transmissions/Audio' }]).ok).toBe(true)
    say(sam, 'first words')
    const kept = await d.getPluginSettings(sam)
    say(sam, 'second words')
    const joined = () => d.project.connections.map(c => [c.from.node, c.to.node])
    expect(await d.setPluginSettings(sam, kept)).toMatchObject({ ok: true, reloaded: true, changed: [] })
    expect([await words(sam), joined()]).toEqual(['first words', [[sam, boost]]])
    expect((await d.undo()).ok).toBe(true)
    expect([await words(sam), joined()]).toEqual(['second words', [[sam, boost]]])
  })

  it('are given back what the plugin held when the step they were part of is undone', async () => {
    const { nodeId: sam } = await d.addPlugin(SAM)
    say(sam, 'first words')
    const kept = await d.getPluginSettings(sam)
    say(sam, 'second words')
    await d.grouped(async g => { await g.setPluginSettings(sam, kept); g.setParameter(trem, 'depth', 0.3) }, { label: 'Both' })
    expect([await words(sam), d.history().done.at(-1)]).toEqual(['first words', 'Both'])
    await d.undo()
    expect(await words(sam)).toBe('second words')
  })
})

describe('comparing A and B', () => {
  let trem
  beforeEach(async () => { trem = (await d.addPlugin(TREMOLO)).nodeId; d.setParameter(trem, 'depth', 0.2); d.clearHistory() })

  it('starts with both the same, keeps what is done on each, and says which it is', async () => {
    expect(d.comparedSide(trem)).toBeNull()
    expect(await go(trem, 'B')).toMatchObject({ side: 'B', changed: [] })
    d.setParameter(trem, 'depth', 0.9)
    expect(await go(trem, 'A')).toMatchObject({ side: 'A', changed: ['depth'] })
    expect([value(trem, 'depth'), heard(trem, 'depth'), d.comparedSide(trem)]).toEqual([0.2, expect.closeTo(0.2), 'A'])
    d.setParameter(trem, 'depth', 0.3)
    await go(trem, 'B')
    expect(value(trem, 'depth')).toBe(0.9)
    await go(trem, 'A')
    expect(value(trem, 'depth')).toBe(0.3)
  })

  it('goes to and fro twenty times and leaves one step, or none where it started', async () => {
    await go(trem, 'B')
    d.setParameter(trem, 'depth', 0.9)
    for (let i = 0; i < 10; i++) {
      await go(trem, 'A')
      expect([value(trem, 'depth'), steps()]).toEqual([0.2, 2])
      await go(trem, 'B')
      expect([value(trem, 'depth'), steps()]).toEqual([0.9, 1])
    }
    expect(d.history().done).toEqual(['Change a setting'])
  })

  it('follows undo and redo', async () => {
    await go(trem, 'B')
    d.setParameter(trem, 'depth', 0.9)
    await go(trem, 'A')
    expect(d.history().done.at(-1)).toBe('Compare Tremolo: A')
    await d.undo()
    expect([d.comparedSide(trem), value(trem, 'depth')]).toEqual(['B', 0.9])
    await d.redo()
    expect([d.comparedSide(trem), value(trem, 'depth')]).toEqual(['A', 0.2])
  })

  it('copies one over the other, and does not go back to what was there before', async () => {
    await go(trem, 'B')
    d.setParameter(trem, 'depth', 0.9)
    await go(trem, 'A')
    await go(trem, 'B')
    await go(trem, 'A')
    expect(await d.comparePlugin(trem, { copy: true })).toMatchObject({ ok: true, side: 'A' })
    await go(trem, 'B')
    expect(value(trem, 'depth')).toBe(0.2)
    await go(trem, 'A')
    expect(value(trem, 'depth')).toBe(0.2)
  })

  it('leaves what was done to other things in between', async () => {
    d.setTrackChannel(d.project.node(trem).track, { gain: 1 })
    await go(trem, 'B')
    d.setParameter(trem, 'depth', 0.9)
    await go(trem, 'A')
    d.setTrackChannel(d.project.node(trem).track, { gain: 0.4 })
    await go(trem, 'B')
    expect([value(trem, 'depth'), d.project.track(d.project.node(trem).track).channel.gain]).toEqual([0.9, 0.4])
  })

  it('takes presses in the order they came', async () => {
    await go(trem, 'B')
    d.setParameter(trem, 'depth', 0.9)
    const sides = await Promise.all([d.comparePlugin(trem), d.comparePlugin(trem), d.comparePlugin(trem)])
    expect(sides.map(r => r.side)).toEqual(['A', 'B', 'A'])
    expect(value(trem, 'depth')).toBe(0.2)
  })

  it('is one comparison for the person and an agent, whose steps are its own', async () => {
    const agent = signedDispatcher(d, 'bass')
    await agent.comparePlugin(trem, { to: 'B' })
    agent.setParameter(trem, 'depth', 0.9)
    expect(d.comparedSide(trem)).toBe('B')
    await go(trem, 'A')
    expect(d.nextUndo()).toMatchObject({ label: 'Compare Tremolo: A', by: null })
    await agent.comparePlugin(trem, { to: 'B' })
    expect(d.nextUndo()).toMatchObject({ label: 'Compare Tremolo: B', by: 'bass' })
    expect(value(trem, 'depth')).toBe(0.9)
  })

  it('holds what a plugin holds for itself on each side, including what was given to it since', async () => {
    const { nodeId: sam } = await d.addPlugin(SAM)
    say(sam, 'as it was')
    await go(sam, 'B')
    say(sam, 'the other idea')
    expect(await go(sam, 'A')).toMatchObject({ reloaded: true })
    expect(await words(sam)).toBe('as it was')
    await go(sam, 'B')
    expect(await words(sam)).toBe('the other idea')
    say(sam, 'a third')
    await go(sam, 'A')
    await go(sam, 'B')
    expect(await words(sam)).toBe('a third')
  })

  it('ends with the plugin, the session, and an id that another plugin has since', async () => {
    const { track } = d.project.node(trem)
    await go(trem, 'B')
    d.apply([{ op: 'removeNode', id: trem }])
    expect(d.comparedSide(trem)).toBeNull()
    await d.addPlugin(BOOST, { id: trem, track })
    expect(d.comparedSide(trem)).toBeNull()
    await go(trem, 'B')
    d.clearHistory()
    expect(d.comparedSide(trem)).toBeNull()
    expect(await d.comparePlugin(trem, { to: 'C' })).toMatchObject({ ok: false, message: 'a plugin is compared as A or B' })
  })
})
