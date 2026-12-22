// tests/ops/Attribution.test.js
//
// Whose an edit was. The case that decides the design is the last one: the person works while an agent's plugin loads.
import { describe, it, expect, beforeEach } from 'vitest'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'
import { signedDispatcher, SIGNED } from '../../src/ops/Attribution.js'
import { openProject } from '../../src/ops/OpenProject.js'

const IRI = 'https://strandz.it/jigdaw/plugins/cascade/'
let d
let agent
let edited
beforeEach(() => {
  d = new OpDispatcher()
  d.apply([{ op: 'addTrack', id: 't' }, { op: 'addNode', id: 'a', track: 't', pluginIri: IRI }])
  d.clearHistory()
  agent = signedDispatcher(d, 'bass')
  edited = []
  d.subscribe(e => { if (e.type === 'edited') edited.push([e.action, e.by]) })
})

describe('a dispatcher that signs', () => {
  it('names only methods there are, at an argument they take', () => {
    for (const name of Object.keys(SIGNED)) expect(typeof d[name], name).toBe('function')
  })

  it('signs every edit it can make without a plugin host', async () => {
    agent.apply([{ op: 'addTrack', id: 'u' }])
    agent.setParameter('a', 'mix', 0.1)
    agent.setParameters([{ nodeId: 'a', symbol: 'mix', value: 0.2 }])
    agent.resetParameter('a', 'mix')
    agent.setTrackChannel('t', { gain: 0.5 })
    await agent.grouped(g => g.apply([{ op: 'removeTrack', id: 'u' }]))
    await agent.undo()
    await agent.redo()
    expect(edited).toEqual([...Array(6).fill(['edit', 'bass']), ['undo', 'bass'], ['redo', 'bass']])
  })

  it('keeps the options it was given', () => {
    expect(agent.apply([{ op: 'addTrack' }], { expectedRevision: 99 }).ok).toBe(false)
    expect(agent.apply([{ op: 'addTrack' }], { dryRun: true }).applied).toBe(false)
    expect(edited).toEqual([])
  })

  it('is the same dispatcher otherwise', () => {
    expect(agent.project).toBe(d.project)
    expect(agent.revision).toBe(d.revision)
    expect(agent.compile().ok).toBe(true)
  })

  it('leaves the person\'s own edits unsigned', () => {
    d.setTrackChannel('t', { gain: 0.5 })
    expect(edited).toEqual([['edit', null]])
    expect(d.nextUndo()).toEqual({ label: 'Change level, pan, mute or solo', by: null })
  })

  it('needs a name', () => {
    expect(() => signedDispatcher(d, '')).toThrow(/needs the name/)
  })
})

describe('whose the history says an edit was', () => {
  it('keeps the name through undo and redo, and says it in the list', async () => {
    agent.setTrackChannel('t', { gain: 0.5 })
    expect(d.history().done).toEqual(['Change level, pan, mute or solo, by bass'])
    await d.undo()
    expect(d.nextRedo().by).toBe('bass')
    expect(edited.at(-1)).toEqual(['undo', null])
    await d.redo()
    expect(d.nextUndo().by).toBe('bass')
  })

  it('says nothing for a group that changed nothing, or an undo with nothing to undo', async () => {
    await agent.grouped(() => {})
    await agent.undo()
    expect(edited).toEqual([])
  })

  it('says one thing for opening a session, and leaves nothing to step back into', async () => {
    const opened = await openProject(d, { changes: [{ op: 'addTrack', id: 'x' }, { op: 'addTrack', id: 'y' }] }, { by: 'bass' })
    expect(opened.ok).toBe(true)
    expect(edited).toEqual([['edit', 'bass']])
    expect(d.canUndo()).toBe(false)
  })
})

describe('the person working while an agent\'s plugin loads', () => {
  it('signs each edit with the hand that made it', async () => {
    let arrive
    const loading = new Promise(resolve => { arrive = resolve })
    const profile = { iri: IRI, label: 'Cascade', ports: [], audioInputs: 1, audioOutputs: 1, accepts: [], produces: [] }
    const engine = {
      addPlugin: async () => { await loading; return { id: 'e1', profile, ready: { latencyFrames: 0 } } },
      get: () => ({ id: 'e1', profile, ready: { latencyFrames: 0 } }), remove () {}, trackIds: () => []
    }
    const host = new OpDispatcher({ engine: new Proxy(engine, { get: (t, k) => t[k] ?? (() => null) }) })
    host.apply([{ op: 'addTrack', id: 't' }])
    const signs = []
    host.subscribe(e => { if (e.type === 'edited') signs.push([e.label, e.by]) })
    const added = signedDispatcher(host, 'bass').addPlugin(IRI, { track: 't' })
    host.apply([{ op: 'setTrackChannel', track: 't', muted: true }])
    arrive()
    expect((await added).ok).toBe(true)
    expect(signs).toEqual([['Change level, pan, mute or solo', null], ['Add a plugin', 'bass']])
  })
})
