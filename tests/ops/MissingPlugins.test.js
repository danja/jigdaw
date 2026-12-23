// tests/ops/MissingPlugins.test.js
//
// A node whose plugin could not be loaded keeps its place. Over a stand-in for a site whose plugin host can be switched off, so
// what is opened, wired, saved and loaded again is what the page would do.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { resolve } from 'node:path'
import { duplicateTrack } from '../../src/ops/DuplicateTrack.js'
import { openProject } from '../../src/ops/OpenProject.js'
import { QuietHosts } from '../../src/ops/MissingPlugins.js'
import { readProject } from '../../src/rdf/ProjectReader.js'
import { writeProject } from '../../src/rdf/ProjectWriter.js'
import { changesFor } from '../../src/model/Project.js'
import { parseText } from '../../src/rdf/parse.js'
import { PluginLoader } from '../../src/host/PluginLoader.js'
import { detectCapabilities } from '../../src/host/Capabilities.js'
import { Engine } from '../../src/engine/Engine.js'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'
import { shapeValidatorFromFile } from '../../src/validate/files.js'
import { OfflineContext, OfflineWorkletNode, sitePlugins } from '../../src/testing/OfflineHost.js'
import { createTools } from '../../src/mcp/tools.js'

const root = resolve(import.meta.dirname, '../..')
const SITE = 'https://site.test/'
const AWAY = 'https://away.test/'
const AUDIO = 'http://purl.org/stuff/transmissions/Audio'

let validator
beforeAll(async () => { validator = await shapeValidatorFromFile(resolve(root, 'vocabs/shapes.ttl')) })

/** A dispatcher whose plugins come from two hosts; `away.mode` is 'up', 'down', 'quiet' or a promise to wait for. */
function host () {
  const near = sitePlugins(SITE, resolve(root, 'plugins'))
  const far = sitePlugins(AWAY, resolve(root, 'plugins'))
  const away = { mode: 'up', asked: [] }
  const loader = new PluginLoader({
    fetch: async (url, init) => {
      if (!String(url).startsWith(AWAY)) return near.fetch(url, init)
      away.asked.push(String(url))
      if (away.mode === 'down') throw new TypeError('Failed to fetch')
      if (away.mode === 'quiet') throw Object.assign(new DOMException('nothing arrived', 'TimeoutError'), { url: String(url) })
      await away.mode
      return far.fetch(url, init)
    },
    parse: parseText, validator, capabilities: detectCapabilities({ WebAssembly }),
    processorUrl: (bytes, url) => (url.startsWith(AWAY) ? far : near).processorUrl(bytes, url)
  })
  const engine = new Engine({ context: new OfflineContext({ sampleRate: 48000 }), loader, AudioWorkletNode: OfflineWorkletNode })
  return { away, engine, dispatcher: new OpDispatcher({ engine }) }
}

const join = (from, to) => ({ op: 'addConnection', from: { node: from, portIndex: 0 }, to: { node: to, portIndex: 0 }, signalKind: AUDIO })
const tremolo = (origin, id, more = {}) => ({ op: 'addNode', id, track: 'lead', pluginIri: `${origin}plugins/tremolo/`, label: id, settings: {}, ...more })

/** first -> visitor -> last on one track, with the visitor from the other host. */
const PIECE = [
  { op: 'addTrack', id: 'lead' },
  tremolo(SITE, 'first'), tremolo(AWAY, 'visitor', { settings: { rate: 3 }, state: '{"kept":1}' }), tremolo(SITE, 'last'),
  join('first', 'visitor'), join('visitor', 'last'),
  { op: 'addEnvelope', target: { node: 'visitor', symbol: 'rate' }, points: [{ atBeat: 0, value: 2, curve: 'linear' }] },
  { op: 'setTrack', id: 'lead', audioInput: 'visitor' }
]
const reaches = (d, from, to) => d.engineNode(from).node.connections.some(c => c.destination === d.engineNode(to).node)

describe('a session opened while a plugin host is down', () => {
  let away, engine, d
  beforeEach(async () => {
    ({ away, engine, dispatcher: d } = host())
    away.mode = 'down'
    const opened = await openProject(d, { changes: PIECE })
    expect(opened.missing).toEqual(['visitor'])
    expect([...opened.loaded].sort()).toEqual(['first', 'last'])
  })

  it('keeps everything the project says about the plugin, so saving loses nothing', async () => {
    const node = d.project.node('visitor')
    expect([...node.settings]).toEqual([['rate', 3]])
    expect(node.state).toBe('{"kept":1}')
    const save = dispatcher => writeProject(dispatcher.project, { iri: `${SITE}s/`, created: '2026-01-01T00:00:00Z' })
    const whole = host()
    await openProject(whole.dispatcher, { changes: PIECE })
    // The revision counts edits and not content, and pushing a setting to a plugin that loaded was one.
    const content = async dispatcher => ({ ...readProject(await parseText(save(dispatcher), `${SITE}s/`)), revision: null })
    expect(await content(d)).toEqual(await content(whole.dispatcher))
    expect(d.loadFailure('visitor')).toMatch(/Failed to fetch/)
    expect(d.loadFailure('first')).toBeNull()
  })

  it('steps over it, so what feeds it and what arrives at it are still heard', () => {
    expect(reaches(d, 'first', 'last')).toBe(true)
    const clips = engine.clipInput('lead')
    expect(clips.connections.map(c => c.destination)).toEqual([d.engineNode('last').node])
  })

  it('is heard at the fader when the missing plugin was the last', () => {
    d.apply([{ op: 'removeNode', id: 'last' }])
    expect(d.engineNode('first').node.connections.map(c => c.destination)).toEqual([engine.trackInput('lead')])
    expect(engine.clipInput('lead').connections.map(c => c.destination)).toEqual([engine.trackInput('lead')])
  })

  it('loads again into its own place, with its settings, as no edit', async () => {
    away.mode = 'up'
    const { revision } = d
    const heard = []
    d.subscribe(event => heard.push(event.type))
    expect(await d.loadAgain()).toEqual({ ok: true, loaded: ['visitor'], missing: [], notSet: [] })
    expect(d.missing()).toEqual([])
    expect(d.engineNode('visitor').node.parameters.get('rate').valueAt(0)).toBe(3)
    expect(reaches(d, 'first', 'visitor')).toBe(true)
    expect(reaches(d, 'visitor', 'last')).toBe(true)
    expect(reaches(d, 'first', 'last')).toBe(false)
    expect([d.revision, d.canUndo()]).toEqual([revision, false])
    expect(heard).toEqual(['changed'])
  })

  it('stays missing, with the new reason, while the host is still down', async () => {
    const result = await d.loadAgain({ nodeIds: ['visitor'] })
    expect(result).toMatchObject({ ok: true, loaded: [], missing: [{ nodeId: 'visitor', why: expect.stringMatching(/Failed to fetch/) }] })
    expect(d.missing()).toHaveLength(1)
  })

  it('refuses a node that is not there and one that is loaded, and tries neither', async () => {
    away.asked.length = 0
    expect((await d.loadAgain({ nodeIds: ['visitor', 'ghost'] })).message).toMatch(/no such node: ghost/)
    expect((await d.loadAgain({ nodeIds: ['first'] })).message).toMatch(/loaded already/)
    expect(away.asked).toEqual([])
  })

  it('makes one load of two asked for at once', async () => {
    away.mode = 'up'
    const before = engine.nodes().length
    const [a, b] = await Promise.all([d.loadAgain(), d.loadAgain()])
    expect([a.loaded, b.loaded]).toEqual([['visitor'], ['visitor']])
    expect(engine.nodes()).toHaveLength(before + 1)
  })

  it('lets go of what it loaded when the node was taken out meanwhile, even if the id is used again', async () => {
    let arrive
    away.mode = new Promise(resolve => { arrive = resolve })
    const before = engine.nodes().length
    const trying = d.loadAgain()
    d.apply([{ op: 'removeNode', id: 'visitor' }])
    d.holdPlace(`${AWAY}plugins/pulse/`, { id: 'visitor', track: 'lead', reason: 'another plugin altogether' })
    arrive()
    expect((await trying).missing[0].why).toMatch(/taken out of the project/)
    expect(engine.nodes()).toHaveLength(before)
    expect(d.loadFailure('visitor')).toBe('another plugin altogether')
  })

  it('keeps its place when what was joined to it does not fit, and says what', async () => {
    away.mode = 'up'
    const wrong = { op: 'addConnection', from: { node: 'visitor', portIndex: 7 }, to: { node: 'last', portIndex: 0 }, signalKind: AUDIO }
    expect(d.apply([wrong]).ok).toBe(true)
    const before = engine.nodes().length
    const { missing } = await d.loadAgain()
    expect(missing[0].why).toMatch(/^it loads, but it does not fit what it is joined to: /)
    expect(engine.nodes()).toHaveLength(before)
    expect(d.project.connections).toHaveLength(3)
  })

  it('is forgotten with its node, so a reused id is not called missing', () => {
    d.apply([{ op: 'removeNode', id: 'visitor' }])
    d.apply([{ op: 'addNode', id: 'visitor', track: 'lead', pluginIri: `${SITE}plugins/tremolo/` }])
    expect(d.loadFailure('visitor')).toBeNull()
  })

  it('is copied with its track as another kept place, without asking for it, and both load again', async () => {
    away.asked.length = 0
    const copy = await duplicateTrack(d, 'lead')
    expect(copy.ok).toBe(true)
    expect(away.asked).toEqual([])
    const twin = copy.nodeIds.visitor
    expect(d.missing().map(m => m.nodeId)).toEqual(['visitor', twin])
    expect([...d.project.node(twin).settings]).toEqual([['rate', 3]])
    expect(reaches(d, copy.nodeIds.first, copy.nodeIds.last)).toBe(true)
    away.mode = 'up'
    expect((await d.loadAgain()).loaded).toEqual(['visitor', twin])
    await d.undo()
    expect(d.project.tracks.map(t => t.id)).toEqual(['lead'])
  })

  it('is told to an agent, who can load it again', async () => {
    const tools = createTools({ dispatcher: d })
    const call = (name, input) => tools.find(t => t.name === name).handler(input)
    expect((await call('status')).missing).toMatchObject([{ nodeId: 'visitor', plugin: `${AWAY}plugins/tremolo/` }])
    expect((await call('diagnostics')).nodes.find(n => n.id === 'visitor')).toMatchObject({ loaded: false, failed: expect.stringMatching(/Failed to fetch/) })
    expect((await call('node_load_again', { nodeIds: 'visitor' })).error).toMatch(/list of node ids/)
    expect((await call('node_load_again', { nodeIds: ['first'] })).error).toMatch(/loaded already/)
    away.mode = 'up'
    expect(await call('node_load_again', {})).toMatchObject({ ok: true, loaded: ['visitor'], missing: [] })
    expect(await call('status')).not.toHaveProperty('missing')
  })
})

describe('an effect added to the master behind a missing one', () => {
  it('is in the path at once, and after the missing one when that loads again', async () => {
    const { away, engine, dispatcher: d } = host()
    away.mode = 'down'
    await openProject(d, { changes: [{ op: 'addTrack', id: 'lead' }, tremolo(AWAY, 'visitor', { track: 'master' }), { op: 'setMaster', audioInput: 'visitor' }] })
    const { nodeId } = await d.addPlugin(`${SITE}plugins/tremolo/`, { track: 'master', appendMaster: true })
    const heads = () => d.project.connections.map(c => `${c.from.node}>${c.to.node}`)
    expect(heads()).toEqual([`visitor>${nodeId}`])
    expect(d.engineNode(nodeId).node.connections.map(c => c.destination)).toEqual([engine.trackInput('master')])
    away.mode = 'up'
    expect((await d.loadAgain()).loaded).toEqual(['visitor'])
    expect(reaches(d, 'visitor', nodeId)).toBe(true)
  })
})

describe('a plugin that is gone when undo wants it back', () => {
  it('comes back as a kept place, joined and set as it was', async () => {
    const { away, dispatcher: d } = host()
    await openProject(d, { changes: PIECE })
    d.apply([{ op: 'removeNode', id: 'visitor' }])
    away.mode = 'down'
    expect((await d.undo()).ok).toBe(true)
    expect(d.missing().map(m => m.nodeId)).toEqual(['visitor'])
    expect(d.project.connections).toHaveLength(2)
    expect(d.project.envelopes).toHaveLength(1)
    expect(d.project.track('lead').audioInput).toBe('visitor')
    expect(d.canUndo()).toBe(false)
    away.mode = 'up'
    expect((await d.loadAgain()).loaded).toEqual(['visitor'])
  })
})

describe('a plugin host that has gone quiet', () => {
  const guests = ['g1', 'g2', 'g3'].map(id => tremolo(AWAY, id))
  it('is waited for once in an opening, and once when everything is tried again', async () => {
    const { away, dispatcher: d } = host()
    away.mode = 'quiet'
    const opened = await openProject(d, { changes: [{ op: 'addTrack', id: 'lead' }, ...guests, tremolo(SITE, 'ours')] })
    expect(away.asked).toHaveLength(1)
    expect([...opened.loaded]).toEqual(['ours'])
    expect(opened.errors[2]).toMatch(/^g3: https:\/\/away\.test had already stopped answering/)
    await d.loadAgain()
    expect(away.asked).toHaveLength(2)
    away.mode = 'up'
    expect((await d.loadAgain()).loaded).toEqual(['g1', 'g2', 'g3'])
  })

  it('is asked for every plugin when it answers with failures, since the next may be there', async () => {
    const { away, dispatcher: d } = host()
    away.mode = 'down'
    await openProject(d, { changes: [{ op: 'addTrack', id: 'lead' }, ...guests] })
    expect(away.asked).toHaveLength(3)
  })

  it('is one origin and not the others', () => {
    const quiet = new QuietHosts()
    quiet.note({ ok: false, message: 'a 404' })
    expect(quiet.reason(`${AWAY}p/`)).toBeNull()
    quiet.note({ quietUrl: `${AWAY}p/module.wasm` })
    expect(quiet.reason(`${AWAY}q/`)).toMatch(/away\.test/)
    expect(quiet.reason(`${SITE}q/`)).toBeNull()
  })
})

describe('a render of a piece with a plugin missing', () => {
  it('leaves it out without asking for it, and says so unless it is bypassed', async () => {
    const live = host()
    await openProject(live.dispatcher, { changes: PIECE })
    const render = async bypassed => {
      const { away, dispatcher } = host()
      live.dispatcher.apply([{ op: 'setNode', id: 'visitor', bypassed }])
      const opened = await openProject(dispatcher, { changes: changesFor(live.dispatcher.project.snapshot()) }, { missing: id => (id === 'visitor' ? 'not there' : null) })
      expect(away.asked).toEqual([])
      expect(dispatcher.missing()).toHaveLength(1)
      return opened.errors
    }
    expect(await render(false)).toEqual(['visitor: not there'])
    expect(await render(true)).toEqual([])
  })
})
