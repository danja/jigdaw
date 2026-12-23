// tests/ops/Versions.test.js
//
// Keeping the piece under a name and going back to it. The second half is with the real loader and real plugins, one of which (Sam) holds
// its words for itself, which the model never sees.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { resolve } from 'node:path'
import { PluginLoader } from '../../src/host/PluginLoader.js'
import { shapeValidatorFromFile } from '../../src/validate/files.js'
import { parseText } from '../../src/rdf/parse.js'
import { detectCapabilities } from '../../src/host/Capabilities.js'
import { Engine } from '../../src/engine/Engine.js'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'
import { signedDispatcher } from '../../src/ops/Attribution.js'
import { MOST_VERSIONS } from '../../src/ops/Versions.js'
import { TrackClaims } from '../../src/mcp/TrackClaims.js'
import { OfflineContext, OfflineWorkletNode, sitePlugins } from '../../src/testing/OfflineHost.js'

const root = resolve(import.meta.dirname, '../..')
const ORIGIN = 'https://strandz.it/jigdaw/'
const [BOOST, TREMOLO, SAM] = ['boost', 'tremolo', 'sam'].map(name => `${ORIGIN}plugins/${name}/`)

const content = (d, { states = true } = {}) => {
  const { revision, label, ...rest } = d.project.snapshot()
  return Object.fromEntries(Object.entries(rest).map(([key, v]) => [key, !Array.isArray(v)
    ? v
    : [...v].sort((a, b) => a.id.localeCompare(b.id)).map(({ position, ...e }) => (states ? e : { ...e, state: null }))]))
}

describe('versions of a piece', () => {
  let d
  beforeEach(() => {
    d = new OpDispatcher()
    d.apply([{ op: 'addTrack', id: 't1', label: 'Bass' }, { op: 'addTrack', id: 't2', label: 'Keys' },
      { op: 'addClip', id: 'c', track: 't1', kind: 'midi', startBeat: 0, lengthBeats: 4, notes: [{ startBeat: 0, lengthBeats: 1, pitch: 40, velocity: 90 }] }])
    d.clearHistory()
  })

  it('goes back to all of it as one step, which can be undone', async () => {
    const was = content(d)
    const { version } = await d.versions.keep({ name: 'First' })
    d.apply([{ op: 'removeTrack', id: 't1', force: true }, { op: 'setTransport', tempoPoints: [{ atBeat: 0, bpm: 90 }] }, { op: 'addMarker', id: 'm', atBeat: 8 }])
    d.setTrackChannel('t2', { gain: 0.2 })
    const now = content(d)
    expect(await d.versions.open(version.id)).toMatchObject({ ok: true, name: 'First', reloaded: [] })
    expect(content(d)).toEqual(was)
    expect(d.history().done.at(-1)).toBe('Go to version "First"')
    expect(d.history().done).toHaveLength(3)
    expect((await d.undo()).ok).toBe(true)
    expect(content(d)).toEqual(now)
    await d.redo()
    expect(content(d)).toEqual(was)
  })

  it('goes to and fro between two, and says which one the piece is', async () => {
    const [quiet] = [(await d.versions.keep({ name: 'Quiet' })).version]
    d.setTrackChannel('t1', { gain: 2 })
    const loud = (await d.versions.keep({ name: 'Loud' })).version
    const here = () => d.versions.list().filter(v => v.here).map(v => v.name)
    expect(here()).toEqual(['Loud'])
    for (const [v, gain] of [[quiet, 1], [loud, 2], [quiet, 1]]) {
      await d.versions.open(v.id)
      expect(d.project.track('t1').channel.gain).toBe(gain)
      expect(here()).toEqual([v.name])
    }
    d.setTrackChannel('t1', { pan: 0.5 })
    expect(here()).toEqual([])
  })

  it('adds no step for going to where it already is, and none for keeping', async () => {
    const { version } = await d.versions.keep()
    const { revision } = d.project
    expect(version).toMatchObject({ name: 'Version 1', by: null, here: true })
    expect((await d.versions.open(version.id)).ok).toBe(true)
    expect(d.history().done).toEqual([])
    expect(revision).toBe(d.project.revision - 1)
  })

  it('is the piece at the time it was asked for, whatever is done after', async () => {
    const was = content(d)
    const keeping = d.versions.keep({ name: 'Then' })
    d.apply([{ op: 'setClip', id: 'c', notes: [] }])
    const { version } = await keeping
    expect(version.here).toBe(false)
    await d.versions.open(version.id)
    expect(content(d)).toEqual(was)
  })

  it('refuses a name that is taken, empty or too long, one too many, and an id there is not, in words that say which', async () => {
    await d.versions.keep({ name: 'One' })
    expect((await d.versions.keep({ name: ' One ' })).message).toBe('there is already a version called One')
    expect((await d.versions.keep({ name: '  ' })).message).toBe('a version needs a name')
    expect((await d.versions.keep({ name: 'x'.repeat(61) })).message).toMatch(/60 characters/)
    const both = await Promise.all([d.versions.keep({ name: 'Two' }), d.versions.keep({ name: 'Two' })])
    expect(both.map(r => r.ok).sort()).toEqual([false, true])
    while (d.versions.list().length < MOST_VERSIONS) expect((await d.versions.keep()).ok).toBe(true)
    expect((await d.versions.keep()).message).toMatch(/Forget one first/)
    expect((await d.versions.open('version-99')).message).toBe('no such version: version-99')
    expect(d.versions.forget('version-99').message).toBe('no such version: version-99')
  })

  it('goes when another session is opened', async () => {
    const heard = []
    await d.versions.keep()
    d.subscribe(event => { if (event.type === 'versions') heard.push(event.action) })
    d.clearHistory()
    expect(d.versions.list()).toEqual([])
    expect(heard).toEqual(['clear'])
  })

  it('puts back an edge whose id has been given to another since, to another plugin or another port of the same one', async () => {
    const did = changes => expect(d.apply(changes)).toMatchObject({ ok: true })
    const edge = (to, portIndex) => ({ op: 'addConnection', id: 'k', from: { node: 'a', portIndex: 0 }, to: { node: to, portIndex }, signalKind: 'http://purl.org/stuff/transmissions/Audio' })
    did([...['a', 'b', 'x'].map(id => ({ op: 'addNode', id, track: 't1', pluginIri: BOOST })), edge('b', 0)])
    const was = content(d)
    const { version } = await d.versions.keep()
    for (const other of [edge('x', 0), edge('b', 1)]) {
      did([{ op: 'removeConnection', id: 'k' }, other])
      expect((await d.versions.open(version.id)).ok).toBe(true)
      expect(content(d)).toEqual(was)
    }
  })

  describe('with agents', () => {
    const keepAs = by => d.versions.keep({ name: 'Base', by })
    it('lets an agent go back over its own work', async () => {
      const { version } = await keepAs('bass')
      signedDispatcher(d, 'bass').setTrackChannel('t1', { gain: 0.5 })
      expect((await d.versions.open(version.id, { by: 'bass' })).ok).toBe(true)
      expect(d.history().done.at(-1)).toBe('Go to version "Base", by bass')
    })
    it('refuses one where the person or another agent has worked since, unless it was asked to, and never the person', async () => {
      const { version } = await keepAs('bass')
      d.setTrackChannel('t2', { gain: 0.5 })
      signedDispatcher(d, 'keys').setTrackChannel('t2', { pan: 0.5 })
      const now = content(d)
      const refusal = await d.versions.open(version.id, { by: 'bass' })
      expect(refusal).toMatchObject({ ok: false, kind: 'later-work', message: 'the person and keys edited since "Base" was kept, and going to it would lose that' })
      expect(content(d)).toEqual(now)
      expect((await d.versions.open(version.id, { by: 'bass', anyone: true })).ok).toBe(true)
      signedDispatcher(d, 'keys').setTrackChannel('t2', { pan: -0.5 })
      expect((await d.versions.open(version.id)).ok).toBe(true)
      expect(d.project.track('t2').channel.pan).toBe(0)
    })
    it('refuses one that would change a track another has claimed, and lets one that would not', async () => {
      const claims = new TrackClaims({ project: () => d.project, isHere: () => true })
      d.guardEdits((by, ids) => claims.refusal(by, ids))
      d.apply([{ op: 'addTrack', id: 't3', label: 'Pad' }])
      const { version } = await keepAs('bass')
      claims.claim('keys', ['t2'])
      signedDispatcher(d, 'bass').setTrackChannel('t1', { gain: 0.5 })
      expect((await d.versions.open(version.id, { by: 'bass' })).ok).toBe(true)
      signedDispatcher(d, 'keys').setTrackChannel('t2', { gain: 0.5 })
      // Something it could do first, so that stopping half way would show.
      signedDispatcher(d, 'bass').apply([{ op: 'removeTrack', id: 't3' }])
      const { revision } = d.project
      expect(await d.versions.open(version.id, { by: 'bass', anyone: true })).toMatchObject({ ok: false, kind: 'claimed', message: expect.stringContaining('Keys is claimed by keys') })
      expect(d.project.revision).toBe(revision)
    })
    it('lets an agent forget only what it kept, and the person anything', async () => {
      const { version } = await keepAs('bass')
      expect(d.versions.forget(version.id, { by: 'keys' })).toMatchObject({ ok: false, kind: 'not-yours', message: '"Base" was kept by bass' })
      expect(d.versions.forget(version.id).ok).toBe(true)
      expect(d.versions.list()).toEqual([])
    })
  })
})

describe('versions with plugins', () => {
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

  it('brings back a plugin that has gone, set as it was, and takes out one that came', async () => {
    const { nodeId } = await d.addPlugin(TREMOLO)
    expect(d.setParameter(nodeId, 'depth', 0.25).ok).toBe(true)
    const was = content(d)
    const { version } = await d.versions.keep()
    d.apply([{ op: 'removeNode', id: nodeId }])
    await d.addPlugin(BOOST)
    expect((await d.versions.open(version.id)).ok).toBe(true)
    expect(content(d)).toEqual(was)
    expect(d.engineNode(nodeId).profile.label).toBe('Tremolo')
  })

  it('gives a plugin what it held for itself, there, back and there again, and leaves the others running', async () => {
    const { nodeId: sam } = await d.addPlugin(SAM)
    const { nodeId: other } = await d.addPlugin(TREMOLO)
    say(sam, 'first words')
    const { version } = await d.versions.keep()
    say(sam, 'second words')
    const running = d.engineNode(other)
    expect(await d.versions.open(version.id)).toMatchObject({ ok: true, reloaded: [sam] })
    expect(await words(sam)).toBe('first words')
    expect(d.engineNode(other)).toBe(running)
    expect((await d.undo()).ok).toBe(true)
    expect(await words(sam)).toBe('second words')
    expect((await d.redo()).ok).toBe(true)
    expect(await words(sam)).toBe('first words')
    // Nothing differs now, so nothing is loaded again.
    expect(await d.versions.open(version.id)).toMatchObject({ ok: true, reloaded: [] })
  })

  it('leaves a plugin that is loaded again joined, automated and played into as it was, there and back', async () => {
    const { nodeId: sam, trackId: track } = await d.addPlugin(SAM)
    const { nodeId: boost } = await d.addPlugin(BOOST, { track })
    const made = d.apply([
      { op: 'setTrack', id: track, midiInput: sam },
      { op: 'addConnection', from: { node: sam, portIndex: 0 }, to: { node: boost, portIndex: 0 }, signalKind: 'http://purl.org/stuff/transmissions/Audio' },
      { op: 'addEnvelope', id: 'e', target: { node: sam, symbol: d.engineNode(sam).profile.ports[0].symbol }, points: [{ atBeat: 0, value: 1 }] }
    ])
    expect(made.ok, made.message).toBe(true)
    const around = () => ({ joins: d.project.connections.map(c => [c.from.node, c.to.node]), plays: d.project.track(track).midiInput, automated: d.project.envelopes.map(e => e.target.node) })
    const was = { joins: [[sam, boost]], plays: sam, automated: [sam] }
    expect(around()).toEqual(was)
    say(sam, 'first words')
    const { version } = await d.versions.keep()
    say(sam, 'second words')
    expect(await d.versions.open(version.id)).toMatchObject({ ok: true, reloaded: [sam] })
    expect(around(), 'going to it').toEqual(was)
    expect((await d.undo()).ok).toBe(true)
    expect(around(), 'undone').toEqual(was)
    expect((await d.redo()).ok).toBe(true)
    expect(around(), 'redone').toEqual(was)
    expect(await words(sam)).toBe('first words')
  })

  it('is not fooled by an id that another plugin has since', async () => {
    const { nodeId } = await d.addPlugin(BOOST)
    const { version } = await d.versions.keep()
    const { track } = d.project.node(nodeId)
    d.apply([{ op: 'removeNode', id: nodeId }])
    await d.addPlugin(TREMOLO, { id: nodeId, track })
    await d.versions.open(version.id)
    expect(d.project.node(nodeId).pluginIri).toBe(BOOST)
    expect(d.engineNode(nodeId).profile.label).toBe('Boost')
  })

  it('is refused where a plugin on a claimed track would be loaded again, though the model shows no difference', async () => {
    const { nodeId, trackId } = await d.addPlugin(SAM)
    d.apply([{ op: 'addTrack', id: 'pad' }])
    const { version } = await d.versions.keep({ by: 'bass' })
    signedDispatcher(d, 'bass').apply([{ op: 'removeTrack', id: 'pad' }])
    const claims = new TrackClaims({ project: () => d.project, isHere: () => true })
    d.guardEdits((by, ids) => claims.refusal(by, ids))
    claims.claim('keys', [trackId])
    say(nodeId, 'keys is writing these')
    expect(await d.versions.open(version.id, { by: 'bass' })).toMatchObject({ ok: false, kind: 'claimed' })
    expect(await words(nodeId)).toBe('keys is writing these')
    expect(d.project.track('pad'), 'nothing was begun').toBeFalsy()
  })
})
