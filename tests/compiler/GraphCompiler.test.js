// tests/compiler/GraphCompiler.test.js
import { describe, it, expect } from 'vitest'
import { Project } from '../../src/model/Project.js'
import { compileGraph, stronglyConnected } from '../../src/compiler/GraphCompiler.js'

const IRI = 'https://strandz.it/jigdaw/plugins/cascade/'
const AUDIO = 'http://purl.org/stuff/transmissions/Audio'
const MIDI = 'http://purl.org/stuff/transmissions/Midi'

/** Build a project from ids and edges, so a test reads as a graph. */
function graph (ids, edges) {
  const project = new Project()
  project.apply([{ op: 'addTrack', id: 't' }, ...ids.map(id => ({ op: 'addNode', id, track: 't', pluginIri: IRI }))])
  if (edges.length > 0) {
    project.apply(edges.map(([from, to, over = {}]) => ({
      op: 'addConnection',
      from: { node: from, portIndex: 0 },
      to: { node: to, portIndex: over.toPort ?? 0 },
      signalKind: over.kind ?? AUDIO
    })))
  }
  return project
}

const latencies = map => id => map[id] ?? 0

describe('stronglyConnected', () => {
  it('finds a simple loop', () => {
    const edges = { a: ['b'], b: ['c'], c: ['a'] }
    const components = stronglyConnected(['a', 'b', 'c'], id => edges[id] ?? [])
    expect(components).toHaveLength(1)
    expect(components[0].sort()).toEqual(['a', 'b', 'c'])
  })

  it('separates independent nodes', () => {
    const edges = { a: ['b'], b: [] }
    expect(stronglyConnected(['a', 'b'], id => edges[id] ?? [])).toHaveLength(2)
  })

  it('handles a graph deep enough to overflow a recursive implementation', () => {
    // Iterative on purpose: a stack overflow during compilation reads as a
    // crash rather than as the project being large.
    const ids = Array.from({ length: 20000 }, (_, i) => `n${i}`)
    const next = id => {
      const i = Number(id.slice(1))
      return i + 1 < ids.length ? [`n${i + 1}`] : []
    }
    expect(stronglyConnected(ids, next)).toHaveLength(20000)
  })
})

describe('ordering and latency compensation', () => {
  it('orders a chain', () => {
    const result = compileGraph(graph(['a', 'b', 'c'], [['a', 'b'], ['b', 'c']]))
    expect(result.ok).toBe(true)
    expect(result.order).toEqual(['a', 'b', 'c'])
  })

  it('delays the fast path so parallel paths arrive together', () => {
    // The case that has no visible symptom: two paths from one source, mixed
    // back together, one of them 512 frames late.
    const project = graph(['src', 'slow', 'fast', 'mix'],
      [['src', 'slow'], ['src', 'fast'], ['slow', 'mix'], ['fast', 'mix', { toPort: 1 }]])
    const result = compileGraph(project, { latencyOf: latencies({ slow: 512 }) })

    expect(result.compensation).toHaveLength(1)
    expect(result.compensation[0].delayFrames).toBe(512)
    // The compensated edge is the one from the plugin with no latency.
    const compensated = project.connection(result.compensation[0].connection)
    expect(compensated.from.node).toBe('fast')
  })

  it('reports the latency the graph really has, rather than claiming zero', () => {
    // Compensation aligns paths; it does not abolish delay.
    const project = graph(['a', 'b'], [['a', 'b']])
    expect(compileGraph(project, { latencyOf: latencies({ a: 256, b: 128 }) }).totalLatency).toBe(384)
  })

  it('adds nothing when every path is already aligned', () => {
    const project = graph(['src', 'l', 'r', 'mix'],
      [['src', 'l'], ['src', 'r'], ['l', 'mix'], ['r', 'mix', { toPort: 1 }]])
    expect(compileGraph(project, { latencyOf: latencies({ l: 128, r: 128 }) }).compensation).toEqual([])
  })

  it('accumulates along the longest path, not the last one seen', () => {
    const project = graph(['src', 'a', 'b', 'c', 'mix'],
      [['src', 'a'], ['a', 'b'], ['b', 'mix'], ['src', 'c'], ['c', 'mix', { toPort: 1 }]])
    const result = compileGraph(project, { latencyOf: latencies({ a: 100, b: 200, c: 50 }) })
    expect(result.arrival.get('mix')).toBe(300)
    expect(result.compensation[0].delayFrames).toBe(250)
  })
})

describe('feedback', () => {
  it('refuses a cycle carrying no delay, and names it', () => {
    // Web Audio outputs silence for such a cycle. Going quiet is the worst
    // available failure, so this is refused instead.
    const result = compileGraph(graph(['a', 'b'], [['a', 'b'], ['b', 'a']]))
    expect(result.ok).toBe(false)
    expect(result.errors[0].kind).toBe('undelayed-cycle')
    expect(result.errors[0].nodes.sort()).toEqual(['a', 'b'])
    expect(result.errors[0].message).toContain('silence')
  })

  it('refuses a node fed from its own output', () => {
    expect(compileGraph(graph(['a'], [['a', 'a']])).ok).toBe(false)
  })

  it('accepts a cycle once a full quantum of latency is in it', () => {
    const project = graph(['a', 'b'], [['a', 'b'], ['b', 'a']])
    const result = compileGraph(project, { quantum: 128, latencyOf: latencies({ a: 64, b: 64 }) })
    expect(result.ok).toBe(true)
    expect(result.cycles).toHaveLength(1)
  })

  it('takes no delay from a connection, which has none', () => {
    const project = graph(['a', 'b'], [['a', 'b']])
    project.apply([{ op: 'addConnection', from: { node: 'b', portIndex: 0 }, to: { node: 'a', portIndex: 0 }, signalKind: AUDIO, delayFrames: 4096 }])
    expect(project.connections.some(c => 'delayFrames' in c)).toBe(false)
    expect(compileGraph(project).errors[0].kind).toBe('undelayed-cycle')
  })

  it('names one connection of a loop to carry a quantum of delay, since latency in a plugin is no DelayNode', () => {
    // Firefox is silent for a loop without a DelayNode, however late its plugins are.
    const project = graph(['src', 'a', 'b'], [['src', 'a'], ['a', 'b'], ['b', 'a']])
    const result = compileGraph(project, { quantum: 128, latencyOf: latencies({ a: 256 }) })
    expect(result.loopDelays).toEqual([{ connection: project.connections[2].id, delayFrames: 128 }])
  })

  it('leaves no loop without a delay when loops share plugins, and delays nothing outside them', () => {
    const edges = [['a', 'b'], ['b', 'c'], ['c', 'a'], ['b', 'a'], ['c', 'c'], ['c', 'out'], ['a', 'out', { toPort: 1 }]]
    // Every order the nodes can come in, since the walk starts from the first.
    for (const ids of [['a', 'b', 'c', 'out'], ['c', 'a', 'out', 'b'], ['out', 'b', 'c', 'a']]) {
      const project = graph(ids, edges)
      const result = compileGraph(project, { latencyOf: latencies({ a: 128, b: 128, c: 128 }) })
      const delayed = new Set(result.loopDelays.map(l => l.connection))
      const open = project.connections.filter(c => !delayed.has(c.id))
      const left = stronglyConnected(ids, id => open.filter(c => c.from.node === id).map(c => c.to.node))
      expect(left.every(component => component.length === 1)).toBe(true)
      expect(open.some(c => c.from.node === c.to.node)).toBe(false)
      expect(open.filter(c => c.to.node === 'out')).toHaveLength(2)
    }
  })

  it('names nothing in a graph with no loop, even where paths join', () => {
    const project = graph(['s', 'a', 'b', 'm'], [['s', 'a'], ['s', 'b'], ['a', 'm'], ['b', 'm', { toPort: 1 }]])
    expect(compileGraph(project).loopDelays).toEqual([])
  })

  it('refuses a cycle carrying some delay but less than a quantum', () => {
    const project = graph(['a', 'b'], [['a', 'b'], ['b', 'a']])
    const result = compileGraph(project, { quantum: 128, latencyOf: latencies({ a: 64 }) })
    expect(result.ok).toBe(false)
    expect(result.errors[0].message).toContain('64 frames')
  })

  it('never compensates an edge inside a cycle', () => {
    // The delay in a feedback loop is the effect the user asked for. To align
    // a cycle with itself is to ask for the signal before it exists.
    const project = graph(['a', 'b'], [['a', 'b'], ['b', 'a']])
    const result = compileGraph(project, { latencyOf: latencies({ a: 64, b: 256 }) })
    expect(result.ok).toBe(true)
    expect(result.compensation).toEqual([])
  })

  it('still compensates the acyclic part of a graph that contains a loop', () => {
    const project = graph(['src', 'loopA', 'loopB', 'dry', 'mix'], [
      ['loopA', 'loopB'], ['loopB', 'loopA'],
      ['src', 'loopA'], ['loopB', 'mix'], ['src', 'dry'], ['dry', 'mix', { toPort: 1 }]
    ])
    const result = compileGraph(project, { latencyOf: latencies({ loopA: 512 }) })
    expect(result.ok).toBe(true)
    expect(result.compensation.length).toBeGreaterThan(0)
  })
})

describe('signal kinds', () => {
  it('does not apply the Web Audio delay rule to MIDI edges, and refuses a MIDI loop for its own reason', () => {
    // MIDI is host-routed over message ports and creates no Web Audio edge, so
    // it cannot produce the silence the audio rule exists to prevent. It can go
    // round for ever, which is why a MIDI loop is refused as a different error.
    const project = graph(['a', 'b'], [['a', 'b', { kind: MIDI }], ['b', 'a', { kind: MIDI }]])
    const compiled = compileGraph(project)
    expect(compiled.ok).toBe(false)
    expect(compiled.errors.map(e => e.kind)).toEqual(['midi-cycle'])
  })
})

describe('an empty project', () => {
  it('compiles to nothing rather than failing', () => {
    const result = compileGraph(new Project())
    expect(result.ok).toBe(true)
    expect(result.order).toEqual([])
    expect(result.totalLatency).toBe(0)
  })
})

describe('a loop of MIDI connections', () => {
  const MIDI = 'http://purl.org/stuff/transmissions/Midi'
  const build = edges => {
    const p = new Project()
    p.apply([
      { op: 'addTrack', id: 't' },
      ...['a', 'b', 'c'].map(id => ({ op: 'addNode', id, track: 't', pluginIri: 'https://example.org/p/' })),
      ...edges.map(([from, to], i) => ({ op: 'addConnection', id: `m${i}`, from: { node: from, portIndex: 0 }, to: { node: to, portIndex: 0 }, signalKind: MIDI }))
    ])
    return p
  }

  it('is refused, naming the plugins in it, since a MIDI connection carries no delay', () => {
    const compiled = compileGraph(build([['a', 'b'], ['b', 'a']]))
    expect(compiled.ok).toBe(false)
    expect(compiled.errors[0]).toMatchObject({ kind: 'midi-cycle' })
    expect(compiled.errors[0].nodes.sort()).toEqual(['a', 'b'])
  })

  it('is refused for a longer loop and for a plugin sent back to itself', () => {
    expect(compileGraph(build([['a', 'b'], ['b', 'c'], ['c', 'a']])).errors[0].kind).toBe('midi-cycle')
    expect(compileGraph(build([['a', 'a']])).errors[0].kind).toBe('midi-cycle')
  })

  it('leaves a chain, and a fan out that joins again, alone', () => {
    expect(compileGraph(build([['a', 'b'], ['b', 'c']])).ok).toBe(true)
    expect(compileGraph(build([['a', 'b'], ['a', 'c'], ['b', 'c']])).ok).toBe(true)
  })
})
