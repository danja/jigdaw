// tests/ops/OpenProject.test.js
import { describe, it, expect, beforeAll } from 'vitest'
import { resolve } from 'node:path'
import { openProject, inSignalOrder } from '../../src/ops/OpenProject.js'
import { readProject } from '../../src/rdf/ProjectReader.js'
import { parseText } from '../../src/rdf/parse.js'
import { PluginLoader } from '../../src/host/PluginLoader.js'
import { detectCapabilities } from '../../src/host/Capabilities.js'
import { Engine } from '../../src/engine/Engine.js'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'
import { shapeValidatorFromFile } from '../../src/validate/files.js'
import { OfflineContext, OfflineWorkletNode, sitePlugins } from '../../src/testing/OfflineHost.js'

const root = resolve(import.meta.dirname, '../..')
const SITE = 'https://site.test/'

// Tremolo, because it has no WebAssembly to build, and a plugin that is not
// there, which the site answers with a 404 as a real server would.
const project = `
@prefix jig:  <http://purl.org/stuff/jigdaw/> .
@prefix trn:  <http://purl.org/stuff/transmissions/> .
<> a jig:Project ; jig:revision 1 ;
   jig:node <#a> , <#gone> , <#b> ; jig:connection <#c1> , <#c2> .
<#a> a jig:Node ; jig:plugin <../../plugins/tremolo/> ; jig:setting <#a-rate> .
<#a-rate> a jig:ParameterSetting ; jig:symbol "rate" ; jig:value 3.0 .
<#gone> a jig:Node ; jig:plugin <../../plugins/nosuch/> .
<#b> a jig:Node ; jig:plugin <../../plugins/tremolo/> .
<#c1> a jig:Connection ; jig:from <#c1-f> ; jig:to <#c1-t> ; jig:signalKind trn:Audio .
<#c1-f> a jig:Endpoint ; jig:endpointNode <#a> ; jig:portIndex 0 .
<#c1-t> a jig:Endpoint ; jig:endpointNode <#gone> ; jig:portIndex 0 .
<#c2> a jig:Connection ; jig:from <#c2-f> ; jig:to <#c2-t> ; jig:signalKind trn:Audio .
<#c2-f> a jig:Endpoint ; jig:endpointNode <#a> ; jig:portIndex 0 .
<#c2-t> a jig:Endpoint ; jig:endpointNode <#b> ; jig:portIndex 0 .
`

describe('openProject', () => {
  let dispatcher
  let read

  beforeAll(async () => {
    const validator = await shapeValidatorFromFile(resolve(root, 'vocabs/shapes.ttl'))
    const site = sitePlugins(SITE, resolve(root, 'plugins'))
    const loader = new PluginLoader({
      fetch: site.fetch, parse: parseText, validator,
      capabilities: detectCapabilities({ WebAssembly }), processorUrl: site.processorUrl
    })
    const engine = new Engine({ context: new OfflineContext({ sampleRate: 48000 }), loader, AudioWorkletNode: OfflineWorkletNode })
    dispatcher = new OpDispatcher({ engine })
    read = readProject(await parseText(project, `${SITE}sessions/one/`))
  })

  it('keeps the place of a plugin that cannot be loaded, with one error, and loads the rest', async () => {
    const opened = await openProject(dispatcher, read)
    expect(opened.ok).toBe(true)
    expect(opened.total).toBe(3)
    expect([...opened.loaded].sort()).toEqual(['a', 'b'])
    expect(opened.missing).toEqual(['gone'])
    // One error for the missing plugin, and none for the connection to it,
    // which is there for when it can be loaded (MissingPlugins.test.js).
    expect(opened.errors).toHaveLength(1)
    expect(opened.errors[0]).toMatch(/^gone: /)
    expect(dispatcher.project.connections).toHaveLength(2)
    expect(dispatcher.project.node('a').settings.get('rate')).toBe(3)
  })

  it('keeps an envelope on a node that loaded and on one that did not, and keeps track inputs beside a bus output', async () => {
    const text = `
@prefix jig:  <http://purl.org/stuff/jigdaw/> .
<> a jig:Project ; jig:revision 1 ; jig:track <#t1> , <#t2> ; jig:node <#a> , <#gone> ;
   jig:send <#send-1> ; jig:envelope <#envelope-1> , <#envelope-2> .
<#t1> a jig:Track ; jig:midiInput <#a> ; jig:output <#t2> .
<#t2> a jig:Track .
<#a> a jig:Node ; jig:plugin <../../plugins/tremolo/> ; jig:onTrack <#t1> .
<#gone> a jig:Node ; jig:plugin <../../plugins/nosuch/> ; jig:onTrack <#t2> .
<#send-1> a jig:Send ; jig:sendFrom <#t1> ; jig:sendTo <#t2> ; jig:level 0.5 ; jig:tap jig:PostFader .
<#envelope-1> a jig:Envelope ; jig:targetNode <#a> ; jig:targetSymbol "rate" .
<#envelope-2> a jig:Envelope ; jig:targetNode <#gone> ; jig:targetSymbol "rate" .
`
    const opened = await openProject(dispatcher, readProject(await parseText(text, `${SITE}sessions/two/`)))
    expect(opened.ok).toBe(true)
    expect(opened.errors).toHaveLength(1)
    expect(dispatcher.project.envelopes.map(e => e.id)).toEqual(['envelope-1', 'envelope-2'])
    expect(dispatcher.project.sends).toHaveLength(1)
    const t1 = dispatcher.project.track('t1')
    expect(t1.output).toBe('t2')
    expect(t1.midiInput).toBe('a')
  })

  it('opens a session with a feedback loop whole, though its plugin has not said its latency yet', async () => {
    // Refused, the loop took every connection, clip and marker with it, since they arrive as one change.
    const text = `
@prefix jig:  <http://purl.org/stuff/jigdaw/> .
@prefix trn:  <http://purl.org/stuff/transmissions/> .
<> a jig:Project ; jig:revision 1 ; jig:track <#t1> ; jig:node <#a> ; jig:connection <#c1> ;
   jig:envelope <#envelope-1> .
<#t1> a jig:Track ; jig:midiInput <#a> .
<#a> a jig:Node ; jig:plugin <../../plugins/lookahead/> ; jig:onTrack <#t1> ; jig:setting <#a-p> .
<#a-p> a jig:ParameterSetting ; jig:symbol "position" ; jig:value 512 .
<#c1> a jig:Connection ; jig:from <#c1-f> ; jig:to <#c1-t> ; jig:signalKind trn:Audio .
<#c1-f> a jig:Endpoint ; jig:endpointNode <#a> ; jig:portIndex 0 .
<#c1-t> a jig:Endpoint ; jig:endpointNode <#a> ; jig:portIndex 0 .
<#envelope-1> a jig:Envelope ; jig:targetNode <#a> ; jig:targetSymbol "position" .
`
    const opened = await openProject(dispatcher, readProject(await parseText(text, `${SITE}sessions/loop/`)))
    expect(opened.errors).toEqual([])
    expect(dispatcher.engineNode('a').ready.latencyFrames).toBe(0)
    expect(dispatcher.project.connections).toHaveLength(1)
    expect(dispatcher.project.envelopes).toHaveLength(1)
  })

  it('replaces what was open rather than adding to it, and leaves nothing to undo', async () => {
    const cleared = []
    const opened = await openProject(dispatcher, read, { onCleared: () => cleared.push(dispatcher.project.nodes.length) })
    expect(opened.ok).toBe(true)
    expect(cleared).toEqual([0])
    expect(dispatcher.project.nodes.map(n => n.id).sort()).toEqual(['a', 'b', 'gone'])
    expect(dispatcher.canUndo()).toBe(false)
  })

  it('adds the nodes in signal order, whatever order the file lists them in', async () => {
    // Renamed so that alphabetical order, which is what the reader returns,
    // puts the node being fed first: zed feeds b, so zed must come first.
    const renamed = readProject(await parseText(project.replaceAll('<#a>', '<#zed>'), `${SITE}sessions/one/`))
    expect(renamed.changes.filter(c => c.op === 'addNode').map(c => c.id)[0]).not.toBe('zed')
    await openProject(dispatcher, renamed)
    expect(dispatcher.project.nodes.map(n => n.id)).toEqual(['zed', 'b', 'gone'])
  })

  it('names each plugin before fetching it', async () => {
    const seen = []
    await openProject(dispatcher, read, { onLoading: iri => seen.push(iri) })
    expect(seen.sort()).toEqual([`${SITE}plugins/nosuch/`, `${SITE}plugins/tremolo/`, `${SITE}plugins/tremolo/`])
  })

  it('counts the plugin being fetched from 1 of the total, so a bar can be drawn', async () => {
    const counts = []
    await openProject(dispatcher, read, { onLoading: (iri, index, total) => counts.push([index, total]) })
    expect(counts).toEqual([[1, 3], [2, 3], [3, 3]])
  })
})

describe('inSignalOrder', () => {
  const node = id => ({ id })
  const edge = (from, to) => ({ from: { node: from }, to: { node: to } })
  const ids = list => list.map(n => n.id)

  it('puts every node after the nodes feeding it', () => {
    const nodes = ['room', 'lines', 'filter', 'bass'].map(node)
    const edges = [edge('lines', 'bass'), edge('bass', 'filter'), edge('filter', 'room')]
    expect(ids(inSignalOrder(nodes, edges))).toEqual(['lines', 'bass', 'filter', 'room'])
  })

  it('keeps the given order where the graph does not decide it', () => {
    expect(ids(inSignalOrder(['b', 'a', 'c'].map(node), []))).toEqual(['b', 'a', 'c'])
    // Two sources into one mixer: the sources stay in their given order.
    expect(ids(inSignalOrder(['mix', 'y', 'x'].map(node), [edge('x', 'mix'), edge('y', 'mix')]))).toEqual(['y', 'x', 'mix'])
  })

  it('loses no node to a feedback loop, and ignores a connection to itself', () => {
    const nodes = ['a', 'b', 'c'].map(node)
    const ordered = ids(inSignalOrder(nodes, [edge('a', 'b'), edge('b', 'a'), edge('c', 'c')]))
    expect(ordered[0]).toBe('c')
    expect([...ordered].sort()).toEqual(['a', 'b', 'c'])
  })
})

describe('openProject connects after loading, not while', () => {
  async function setup () {
    const validator = await shapeValidatorFromFile(resolve(root, 'vocabs/shapes.ttl'))
    const site = sitePlugins(SITE, resolve(root, 'plugins'))
    const loader = new PluginLoader({
      fetch: site.fetch, parse: parseText, validator,
      capabilities: detectCapabilities({ WebAssembly }), processorUrl: site.processorUrl
    })
    const engine = new Engine({ context: new OfflineContext({ sampleRate: 48000 }), loader, AudioWorkletNode: OfflineWorkletNode })
    const events = []
    const clearLinks = engine.clearLinks.bind(engine)
    engine.clearLinks = () => { events.push('links'); return clearLinks() }
    return { dispatcher: new OpDispatcher({ engine }), events }
  }

  it('makes no connection until the last plugin is loaded, so a heavy one cannot starve the next', async () => {
    const { dispatcher, events } = await setup()
    const read = readProject(await parseText(project, `${SITE}sessions/one/`))
    await openProject(dispatcher, read, { onLoading: () => events.push('load') })
    const lastLoad = events.lastIndexOf('load')
    expect(lastLoad).toBeGreaterThan(0)
    expect(events.indexOf('links'), 'the first connection came after every load began').toBeGreaterThan(lastLoad)
    // And they were made: the held rebuild ran once the work was done.
    expect(events.filter(e => e === 'links').length).toBeGreaterThan(0)
  })

  it('still connects when a plugin fails, and leaves the hold when the work throws', async () => {
    const { dispatcher, events } = await setup()
    await expect(dispatcher.withWiringHeld(async () => { throw new Error('boom') })).rejects.toThrow('boom')
    const before = events.length
    // A later edit connects as normal: the hold did not stay on.
    const added = await dispatcher.addPlugin(`${SITE}plugins/tremolo/`)
    expect(added.ok).toBe(true)
    expect(events.length).toBeGreaterThan(before)
  })

  it('holds nest: only the outermost release connects', async () => {
    const { dispatcher, events } = await setup()
    await dispatcher.withWiringHeld(async () => {
      await dispatcher.withWiringHeld(async () => {})
      expect(events, 'leaving the inner hold connected nothing').toEqual([])
    })
    expect(events).toEqual(['links'])
  })
})

describe('opening over another piece', () => {
  // Everything a piece can hold with no plugin, under the ids every piece begins at.
  const piece = (name, bpm, more = []) => ({ changes: [
    { op: 'addTrack', id: 'track-1', label: name },
    { op: 'addTrack', id: 'track-2', label: 'Bus' },
    { op: 'addClip', id: 'clip-1', track: 'track-1', kind: 'midi', startBeat: 0, lengthBeats: 4, notes: [{ startBeat: 0, lengthBeats: 1, pitch: 60, velocity: 90 }] },
    { op: 'setTransport', tempoPoints: [{ atBeat: 0, bpm }] },
    ...more
  ] })
  const full = piece('Old', 77, [
    { op: 'setTransport', beatsPerBar: 3, loopStart: 0, loopEnd: 6, loopEnabled: true },
    { op: 'setMaster', gain: 0.3, pan: 0.5, muted: true },
    { op: 'setTrack', id: 'track-1', output: 'track-2' },
    { op: 'addSend', id: 'send-1', from: 'track-1', to: 'track-2', level: 0.5, tap: 'post' },
    { op: 'addMarker', id: 'marker-1', atBeat: 3, label: 'Old' },
    { op: 'addRegion', id: 'region-1', startBeat: 0, lengthBeats: 3, label: 'Old' },
    { op: 'addEnvelope', id: 'envelope-1', target: { kind: 'masterGain' }, points: [{ atBeat: 0, value: 0.5, curve: 'linear' }] },
    { op: 'addEnvelope', id: 'envelope-2', target: { kind: 'tempo' }, points: [{ atBeat: 0, value: 90, curve: 'linear' }] }
  ])
  const opened = async (...pieces) => {
    const d = new OpDispatcher()
    for (const p of pieces) expect(await openProject(d, p)).toMatchObject({ ok: true, errors: [] })
    const { revision, ...rest } = d.project.snapshot()
    return rest
  }

  it('leaves nothing of it, whatever it held', async () => {
    const plain = piece('New', 120)
    expect(await opened(full, plain)).toEqual(await opened(plain))
  })

  it('takes a piece whose markers, regions and envelopes have the same ids', async () => {
    expect(await opened(piece('New', 120), full)).toEqual(await opened(full))
    expect(await opened(full, full)).toEqual(await opened(full))
  })
})
