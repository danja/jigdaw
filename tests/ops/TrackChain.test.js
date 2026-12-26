// tests/ops/TrackChain.test.js
//
// Taking the plugins off one track and putting them on another, through the browser's store (src/host/Chains.js) and the real writer, reader,
// loader and plugins. What is asserted is what joins what and what each plugin holds; that it is heard is bin/check-chains.js.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { resolve } from 'node:path'
import { PluginLoader } from '../../src/host/PluginLoader.js'
import { createChains } from '../../src/host/Chains.js'
import { shapeValidatorFromFile } from '../../src/validate/files.js'
import { parseText } from '../../src/rdf/parse.js'
import { readProject } from '../../src/rdf/ProjectReader.js'
import { writeProject } from '../../src/rdf/ProjectWriter.js'
import { detectCapabilities } from '../../src/host/Capabilities.js'
import { Engine } from '../../src/engine/Engine.js'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'
import { signedDispatcher } from '../../src/ops/Attribution.js'
import { openProject } from '../../src/ops/OpenProject.js'
import { chainOf } from '../../src/ops/TrackChain.js'
import { TrackClaims } from '../../src/mcp/TrackClaims.js'
import { OfflineContext, OfflineWorkletNode, sitePlugins } from '../../src/testing/OfflineHost.js'
import { fakeIndexedDB } from '../host/fakeIndexedDB.js'

const root = resolve(import.meta.dirname, '../..')
const SITE = 'https://site.test/'
const IRI = `${SITE}chains/`
const [BOOST, TREMOLO, PULSE, SAM, DICE] = ['boost', 'tremolo', 'pulse', 'sam', 'dice'].map(name => `${SITE}plugins/${name}/`)
const AUDIO = 'http://purl.org/stuff/transmissions/Audio'

let validator
let d
let chains
beforeAll(async () => { validator = await shapeValidatorFromFile(resolve(root, 'vocabs/shapes.ttl')) })
beforeEach(() => {
  const site = sitePlugins(SITE, resolve(root, 'plugins'))
  const loader = new PluginLoader({
    fetch: site.fetch, parse: parseText, validator, capabilities: detectCapabilities({ WebAssembly }), processorUrl: site.processorUrl
  })
  const engine = new Engine({ context: new OfflineContext({ sampleRate: 48000 }), loader, AudioWorkletNode: OfflineWorkletNode })
  const ask = engine.requestState.bind(engine)
  engine.requestState = (id, options) => ask(id, { ...options, timeoutMs: 50 })
  d = new OpDispatcher({ engine })
  chains = createChains({ iri: IRI, indexedDB: fakeIndexedDB() })
})

const did = result => { expect(result).toMatchObject({ ok: true }); return result }
const load = async (id, iri, track) => did(await d.addPlugin(iri, { id, ...(track ? { track } : {}) }))
const join = (from, to) => did(d.apply([{ op: 'addConnection', from: { node: from, portIndex: 0 }, to: { node: to, portIndex: 0 }, signalKind: AUDIO }]))
/** Which plugin feeds which on a track, by the end of the plugin's address. */
const wires = trackId => d.project.connections
  .map(c => [d.project.node(c.from.node), d.project.node(c.to.node)]).filter(([a, b]) => [a.track, b.track].includes(trackId))
  .map(([a, b]) => `${name(a)}>${name(b)}`).sort()
const name = node => node.pluginIri.split('/').at(-2)
const on = trackId => d.project.nodes.filter(n => n.track === trackId).map(name).sort()
// The piece without the order things are listed in, which undo does not keep.
const plain = () => {
  const { revision, ...rest } = d.project.snapshot()
  return Object.fromEntries(Object.entries(rest).map(([key, v]) => [key, Array.isArray(v) ? [...v].sort((a, b) => (a.id < b.id ? -1 : 1)) : v]))
}

/** Pulse into Tremolo, the Tremolo set and bypassed, on a track of its own. */
async function band () {
  const { trackId } = await load('synth', PULSE)
  await load('trem', TREMOLO, trackId)
  join('synth', 'trem')
  did(d.setParameter('trem', 'rate', 3))
  did(d.apply([{ op: 'setNode', id: 'trem', bypassed: true }]))
  return trackId
}

describe('keeping a chain', () => {
  it('is a project of one track that the shapes accept and that opens as a session', async () => {
    const trackId = await band()
    const { project, about } = chainOf(d.project, trackId, { name: 'Wobble', profileOf: id => d.engineNode(id)?.profile })
    expect(about).toEqual({ plugins: ['Pulse', 'Tremolo'], plays: true, effects: false, drums: false })
    const parsed = await parseText(writeProject(project, { iri: IRI }), IRI)
    expect((await validator.validate(parsed)).violations).toEqual([])
    expect((await openProject(d, readProject(parsed))).errors).toEqual([])
    expect(d.project.label ?? d.project.tracks[0].label).toBe('Wobble')
    expect(wires(d.project.tracks[0].id)).toEqual(['pulse>tremolo'])
  })

  it('says what it is in the list, and changes nothing in the piece', async () => {
    const trackId = await band()
    const { revision } = d.project
    did(await chains.keep(d, trackId, { name: ' Wobble ' }))
    did(await chains.keep(d, trackId, { name: 'Just the wobble', effectsOnly: true, by: 'bass' }))
    expect(await chains.list()).toEqual([
      { name: 'Just the wobble', plugins: ['Tremolo'], plays: false, effects: true, drums: false, by: 'bass' },
      { name: 'Wobble', plugins: ['Pulse', 'Tremolo'], plays: true, effects: false, drums: false, by: null }
    ])
    expect(d.project.revision).toBe(revision)
  })

  it('says when what the notes play is a drum kit', async () => {
    const { trackId } = await load('kit', `${SITE}plugins/drumkit/`)
    expect(did(await chains.keep(d, trackId, { name: 'Kit' }))).toMatchObject({ plays: true, drums: true })
  })

  it('refuses a name that is taken and leaves the one that has it, and a track with nothing to keep', async () => {
    const trackId = await band()
    did(await chains.keep(d, trackId, { name: 'Wobble' }))
    expect((await chains.keep(d, trackId, { name: 'Wobble', effectsOnly: true })).message).toBe('there is already a chain called Wobble')
    expect((await chains.list())[0].plugins).toHaveLength(2)
    expect((await chains.keep(d, trackId, { name: ' ' })).message).toBe('a chain needs a name')
    did(d.apply([{ op: 'addTrack', id: 'bare' }]))
    expect((await chains.keep(d, 'bare', { name: 'Bare' })).message).toBe('there are no plugins on this track to keep')
    expect((await chains.keep(d, 'gone', { name: 'Gone' })).message).toBe('no such track: gone')
    const { trackId: alone } = await load('alone', PULSE)
    expect((await chains.keep(d, alone, { name: 'Alone', effectsOnly: true })).message).toBe('there are no effects on this track to keep')
  })
})

describe('using a chain', () => {
  it('makes a new track of it, set as it was, as one step', async () => {
    await chains.keep(d, await band(), { name: 'Wobble' })
    const before = plain()
    const steps = d.history().done.length
    const { trackId, nodeIds } = did(await chains.use(d, 'Wobble'))
    expect(d.project.track(trackId)).toMatchObject({ label: 'Wobble', midiInput: nodeIds[0] })
    expect(wires(trackId)).toEqual(['pulse>tremolo'])
    expect(d.project.node(nodeIds[1])).toMatchObject({ bypassed: true, label: 'Tremolo' })
    expect(d.project.node(nodeIds[1]).settings.get('rate')).toBe(3)
    expect(d.history().done.slice(steps)).toEqual(['Add chain "Wobble"'])
    did(await d.undo())
    expect(plain()).toEqual(before)
  })

  it('brings a feedback loop, though its plugins have not said their latency yet', async () => {
    const { trackId } = await load('wobble', TREMOLO)
    d.engineNode('wobble').ready.latencyFrames = 256
    join('wobble', 'wobble')
    did(await chains.keep(d, trackId, { name: 'Round' }))
    const { trackId: copy } = did(await chains.use(d, 'Round'))
    expect(wires(copy)).toEqual(['tremolo>tremolo'])
  })

  it('brings what a plugin held for itself, as it was when it was kept', async () => {
    const { trackId } = await load('sam', SAM)
    const words = async id => new TextDecoder().decode((await d.getNodeState(id)).text)
    const say = text => did(d.loadAsset('sam', 'text', new TextEncoder().encode(text).buffer))
    say('kept words')
    did(await chains.keep(d, trackId, { name: 'Voice' }))
    say('later words')
    const { nodeIds } = did(await chains.use(d, 'Voice'))
    expect(await words(nodeIds[0])).toBe('kept words')
    expect(await words('sam')).toBe('later words')
  })

  it('puts effects after everything heard on the track, and in the way of its audio', async () => {
    await chains.keep(d, await band(), { name: 'Trem', effectsOnly: true })
    const { trackId } = await load('one', PULSE)
    await load('two', SAM, trackId)
    await load('gain', BOOST, trackId)
    join('two', 'gain')
    const { nodeIds } = did(await chains.use(d, 'Trem', { trackId }))
    expect(wires(trackId)).toEqual(['boost>tremolo', 'pulse>tremolo', 'sam>boost'])
    expect(d.project.track(trackId)).toMatchObject({ midiInput: 'one', audioInput: nodeIds[0] })
  })

  it('leaves the way audio already comes in, where there is one', async () => {
    await chains.keep(d, await band(), { name: 'Trem', effectsOnly: true })
    const { trackId } = await load('gain', BOOST)
    did(d.apply([{ op: 'setTrack', id: trackId, audioInput: 'gain' }]))
    did(await chains.use(d, 'Trem', { trackId }))
    expect(d.project.track(trackId).audioInput).toBe('gain')
    expect(wires(trackId)).toEqual(['boost>tremolo'])
  })

  it('opened as a session has its effects in the way of the audio on its track, though the track it came from did not say so', async () => {
    did(await chains.keep(d, await band(), { name: 'Trem', effectsOnly: true }))
    const { project } = chainOf(d.project, d.project.node('trem').track, { name: 'Trem', effectsOnly: true, profileOf: id => d.engineNode(id)?.profile })
    expect(project.tracks[0]).toMatchObject({ audioInput: 'node-1', midiInput: null })
  })

  it('goes in at the main input and not at a sidechain key, whichever comes first', async () => {
    const { trackId: from } = await load('duck', `${SITE}plugins/dynamix/`)
    did(await chains.keep(d, from, { name: 'Duck' }))
    const real = d.engineNode.bind(d)
    d.engineNode = id => { const entry = real(id); return entry?.profile.sidechainInput === undefined || entry.profile.sidechainInput === null ? entry : { ...entry, profile: { ...entry.profile, sidechainInput: 0 } } }
    const { trackId } = await load('one', PULSE)
    const { nodeIds } = did(await chains.use(d, 'Duck', { trackId }))
    expect(d.project.connections.find(c => c.to.node === nodeIds[0]).to.portIndex).toBe(1)
  })

  it('replaces the effects with effects and leaves the instrument', async () => {
    const trackId = await band()
    const { trackId: other } = await load('gain', BOOST)
    did(await chains.keep(d, other, { name: 'Loud' }))
    const before = plain()
    const result = did(await chains.use(d, 'Loud', { trackId, replace: true }))
    expect(result.removed).toEqual(['Tremolo'])
    expect(wires(trackId)).toEqual(['pulse>boost'])
    expect(d.project.track(trackId).midiInput).toBe('synth')
    did(await d.undo())
    expect(plain()).toEqual(before)
  })

  it('replaces everything with a chain that has an instrument, and says what went with it', async () => {
    const trackId = await band()
    did(await chains.keep(d, trackId, { name: 'Wobble' }))
    const { trackId: other } = await load('sam', SAM)
    await load('far', BOOST)
    join('sam', 'far')
    const [port] = d.engineNode('sam').profile.ports
    did(d.apply([{ op: 'addEnvelope', target: { node: 'sam', symbol: port.symbol }, points: [{ atBeat: 0, value: port.minimum }] }]))
    const result = did(await chains.use(d, 'Wobble', { trackId: other, replace: true }))
    expect(on(other)).toEqual(['pulse', 'tremolo'])
    expect(d.project.track(other).midiInput).toBe(result.nodeIds[0])
    expect(result.notes).toEqual(['1 automation lane went with the plugins they moved', '1 connection to other tracks went with the plugins they joined'])
  })

  it('says when the notes still go to the instrument that was there', async () => {
    did(await chains.keep(d, await band(), { name: 'Wobble' }))
    const { trackId } = await load('sam', SAM)
    expect(did(await chains.use(d, 'Wobble', { trackId })).notes).toEqual([`the track's notes still play into the ${d.project.node('sam').label} that was there, not into the chain`])
    expect(d.project.track(trackId).midiInput).toBe('sam')
  })

  it('has a generator already on the track play the instrument', async () => {
    did(await chains.keep(d, await band(), { name: 'Wobble' }))
    const { trackId } = await load('dice', DICE)
    did(await chains.use(d, 'Wobble', { trackId }))
    expect(wires(trackId)).toEqual(['dice>pulse', 'pulse>tremolo'])
  })

  it('goes on the master, where the whole mix goes through it, and is refused there with no way in', async () => {
    const trackId = await band()
    did(await chains.keep(d, trackId, { name: 'Trem', effectsOnly: true }))
    did(await chains.keep(d, trackId, { name: 'Wobble' }))
    const first = did(await chains.use(d, 'Trem', { trackId: 'master' })).nodeIds[0]
    expect(d.project.master.audioInput).toBe(first)
    const second = did(await chains.use(d, 'Trem', { trackId: 'master' })).nodeIds[0]
    expect(d.project.master.audioInput).toBe(first)
    expect(d.project.connections.some(c => c.from.node === first && c.to.node === second)).toBe(true)
    const before = plain()
    expect((await chains.use(d, 'Wobble', { trackId: 'master' })).message).toBe('this chain takes no audio, so it has nothing to do on the master')
    expect(plain()).toEqual(before)
    did(await chains.keep(d, 'master', { name: 'Mix' }))
    expect((await chains.list()).find(c => c.name === 'Mix').plugins).toEqual(['Tremolo', 'Tremolo'])
  })

  it('changes nothing, and leaves nothing to undo, where one plugin will not load', async () => {
    const trackId = await band()
    did(await chains.keep(d, trackId, { name: 'Wobble' }))
    await load('gain', BOOST, trackId)
    join('trem', 'gain')
    did(await chains.keep(d, trackId, { name: 'Longer' }))
    const site = d.history().done.length
    const before = plain()
    const add = d.addPlugin.bind(d)
    d.addPlugin = (iri, options) => (iri === BOOST ? Promise.resolve({ ok: false, kind: 'load', message: 'answered 404' }) : add(iri, options))
    for (const options of [{}, { trackId }, { trackId, replace: true }]) {
      expect(await chains.use(d, 'Longer', options)).toMatchObject({ ok: false, kind: 'load', message: 'Boost: answered 404' })
      expect(plain()).toEqual(before)
    }
    expect(d.history().done).toHaveLength(site)
  })

  it('refuses a frozen track, a track there is not, a chain there is not, and replacing nothing', async () => {
    did(await chains.keep(d, await band(), { name: 'Wobble' }))
    did(d.apply([{ op: 'addTrack', id: 'ice', freezeState: '{}' }]))
    expect((await chains.use(d, 'Wobble', { trackId: 'ice' })).message).toMatch(/frozen/)
    expect((await chains.use(d, 'Wobble', { trackId: 'gone' })).message).toBe('no such track: gone')
    expect((await chains.use(d, 'Nothing')).message).toBe('no chain called Nothing')
    expect((await chains.use(d, 'Wobble', { replace: true })).message).toBe('a new track has nothing to replace')
  })

  it('is signed by the agent that did it, and refused on a track another has claimed', async () => {
    const trackId = await band()
    did(await chains.keep(d, trackId, { name: 'Trem', effectsOnly: true }))
    const claims = new TrackClaims({ project: () => d.project, isHere: () => true })
    d.guardEdits((by, ids) => claims.refusal(by, ids))
    did(await chains.use(signedDispatcher(d, 'bass'), 'Trem', { trackId }))
    expect(d.history().done.at(-1)).toBe('Add chain "Trem", by bass')
    claims.claim('keys', [trackId])
    const { revision } = d.project
    expect(await chains.use(signedDispatcher(d, 'bass'), 'Trem', { trackId, replace: true })).toMatchObject({ ok: false, kind: 'claimed' })
    expect(d.project.revision).toBe(revision)
  })
})
