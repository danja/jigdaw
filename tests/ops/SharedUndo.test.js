// tests/ops/SharedUndo.test.js
//
// Undo when more than one hand has been at work: a step takes back what it did and nothing else. The groups are run with the
// real loader and processors, held at a gate while the person edits, because the wait for a plugin is where the hands overlap.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { resolve } from 'node:path'
import { PluginLoader } from '../../src/host/PluginLoader.js'
import { shapeValidatorFromFile } from '../../src/validate/files.js'
import { parseText } from '../../src/rdf/parse.js'
import { detectCapabilities } from '../../src/host/Capabilities.js'
import { Engine } from '../../src/engine/Engine.js'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'
import { signedDispatcher } from '../../src/ops/Attribution.js'
import { duplicateTrack } from '../../src/ops/DuplicateTrack.js'
import { OfflineContext, OfflineWorkletNode, sitePlugins } from '../../src/testing/OfflineHost.js'

const root = resolve(import.meta.dirname, '../..')
const ORIGIN = 'https://strandz.it/jigdaw/'
const BOOST = `${ORIGIN}plugins/boost/`
const TREMOLO = `${ORIGIN}plugins/tremolo/`

/** The project without what is not an edit: its revision, and the order things are listed in. */
const content = d => {
  const { revision, label, ...rest } = d.project.snapshot()
  return Object.fromEntries(Object.entries(rest).map(([key, v]) => [key, Array.isArray(v) ? [...v].sort((a, b) => a.id.localeCompare(b.id)) : v]))
}

describe('an agent undoing its own edit under somebody else\'s', () => {
  let d
  let bass
  beforeEach(() => {
    d = new OpDispatcher()
    d.apply([{ op: 'addTrack', id: 't1', label: 'Bass' }, { op: 'addTrack', id: 't2', label: 'Keys' }])
    d.clearHistory()
    bass = signedDispatcher(d, 'bass')
  })

  it('takes back only its own, and puts it back', async () => {
    bass.setTrackChannel('t1', { gain: 0.5 })
    d.setTrackChannel('t2', { gain: 0.3 })
    const both = content(d)
    expect((await bass.undo({ own: true })).ok).toBe(true)
    expect([d.project.track('t1').channel.gain, d.project.track('t2').channel.gain]).toEqual([1, 0.3])
    expect(d.history()).toEqual({ done: ['Change level, pan, mute or solo'], undone: ['Change level, pan, mute or solo, by bass'] })
    expect((await bass.redo({ own: true })).ok).toBe(true)
    expect(content(d)).toEqual(both)
  })

  it('goes field by field, so two hands on one strip do not collide', async () => {
    bass.setTrackChannel('t1', { gain: 0.5 })
    d.setTrackChannel('t1', { pan: -0.4 })
    await bass.undo({ own: true })
    expect(d.project.track('t1').channel).toMatchObject({ gain: 1, pan: -0.4 })
  })

  it('is refused, changing nothing, where the same thing was changed since', async () => {
    bass.setTrackChannel('t1', { gain: 0.5 })
    d.setTrackChannel('t1', { gain: 0.7 })
    const now = content(d)
    expect(await bass.undo({ own: true })).toMatchObject({ ok: false, kind: 'later-work', message: expect.stringMatching(/later work on t1/) })
    expect(content(d)).toEqual(now)
    expect(d.history().done).toHaveLength(2)
  })

  it('is refused where somebody has since put work on what it added', async () => {
    bass.apply([{ op: 'addTrack', id: 't3' }])
    d.apply([{ op: 'addClip', id: 'c', track: 't3', kind: 'midi', startBeat: 0, lengthBeats: 4 }])
    expect((await bass.undo({ own: true })).message).toMatch(/later work on c/)
    expect(d.project.clip('c')).not.toBeNull()
  })

  it('is refused where what it removed has nowhere to go back to', async () => {
    d.apply([{ op: 'addClip', id: 'c', track: 't1', kind: 'midi', startBeat: 0, lengthBeats: 4 }])
    bass.apply([{ op: 'removeClip', id: 'c' }])
    d.apply([{ op: 'removeTrack', id: 't1' }])
    expect((await bass.undo({ own: true })).kind).toBe('later-work')
  })

  it('puts back a plugin that has only been drawn somewhere else since', async () => {
    d.apply([{ op: 'addNode', id: 'n', track: 't1', pluginIri: BOOST }])
    d.clearHistory()
    bass.apply([{ op: 'setNode', id: 'n', bypassed: true }])
    d.project.moveNode('n', 40, 60)
    bass.apply([{ op: 'addNode', id: 'm', track: 't1', pluginIri: BOOST }])
    d.project.moveNode('m', 10, 20)
    expect((await bass.undo({ own: true })).ok).toBe(true)
    expect(d.project.nodes.map(n => n.id)).toEqual(['n'])
  })

  it('clears a track input that names a plugin its own undo takes away', async () => {
    bass.apply([{ op: 'addNode', id: 'n', track: 't1', pluginIri: BOOST }])
    d.apply([{ op: 'addNode', id: 'm', track: 't1', pluginIri: TREMOLO }, { op: 'setTrack', id: 't1', audioInput: 'n', midiInput: 'n' }])
    expect((await bass.undo({ own: true })).ok).toBe(true)
    expect(d.project.track('t1')).toMatchObject({ audioInput: null, midiInput: null })
    expect(d.project.nodes.map(n => n.id)).toEqual(['m'])
  })

  it('sends a track back to the master when its bus goes, and the master\'s input with its plugin', async () => {
    bass.apply([{ op: 'addTrack', id: 'bus' }, { op: 'addNode', id: 'limit', track: 'master', pluginIri: BOOST }])
    d.apply([{ op: 'setTrack', id: 't1', output: 'bus' }, { op: 'setMaster', audioInput: 'limit' }])
    expect((await bass.undo({ own: true })).ok).toBe(true)
    expect(d.project.tracks.map(t => t.id)).toEqual(['t1', 't2'])
    expect([d.project.track('t1').output, d.project.master.audioInput]).toEqual([null, null])
  })

  for (const [name, route, ends, away, gone] of [
    ['a bus', { op: 'setTrack', id: 't1', output: 'bus' }, 'bus', { op: 'setTrack', id: 't1', output: null }, { op: 'removeTrack', id: 'bus' }],
    ['a track\'s instrument', { op: 'setTrack', id: 't1', midiInput: 'synth' }, 'synth', { op: 'setTrack', id: 't1', midiInput: null }, { op: 'removeNode', id: 'synth' }],
    ['the master\'s input', { op: 'setMaster', audioInput: 'limit' }, 'limit', { op: 'setMaster', audioInput: null }, { op: 'removeNode', id: 'limit' }]
  ]) {
    it(`is refused where it would route to ${name} that has gone, and the person's Undo leaves the route off`, async () => {
      d.apply([{ op: 'addTrack', id: 'bus' }, { op: 'addNode', id: 'synth', track: 't1', pluginIri: BOOST },
        { op: 'addNode', id: 'limit', track: 'master', pluginIri: BOOST }, route])
      d.clearHistory()
      bass.apply([away])
      await d.withoutRecording(quiet => quiet.apply([gone]))
      const now = content(d)
      expect(await bass.undo({ own: true })).toMatchObject({ kind: 'later-work', message: expect.stringContaining(ends) })
      expect((await d.undo()).ok).toBe(true)
      expect(content(d)).toEqual(now)
    })
  }

  it('leaves the person\'s own Undo taking back the last edit, whoever made it', async () => {
    bass.setTrackChannel('t1', { gain: 0.5 })
    expect((await d.undo()).ok).toBe(true)
    expect(d.project.track('t1').channel.gain).toBe(1)
  })

  it('then lets the person undo theirs, and ends where it began', async () => {
    const start = content(d)
    bass.apply([{ op: 'addMarker', id: 'm', atBeat: 4 }, { op: 'setTransport', loopStart: 0, loopEnd: 8 }])
    d.apply([{ op: 'addClip', id: 'c', track: 't1', kind: 'midi', startBeat: 0, lengthBeats: 4 }])
    await bass.undo({ own: true })
    await d.undo()
    expect(content(d)).toEqual(start)
  })
})

describe('the person editing while an agent\'s step loads a plugin', () => {
  let validator
  beforeAll(async () => { validator = await shapeValidatorFromFile(resolve(root, 'vocabs/shapes.ttl')) })

  /** A host whose next processor load waits, once `hold` is called, until it is let go. */
  function host () {
    let gate = null
    const site = sitePlugins(ORIGIN, resolve(root, 'plugins'))
    const loader = new PluginLoader({
      fetch: async (...args) => { if (gate) { gate.reached(); await gate.open } return site.fetch(...args) },
      parse: parseText, validator, capabilities: detectCapabilities({}), processorUrl: site.processorUrl
    })
    const engine = new Engine({ context: new OfflineContext({ sampleRate: 48000 }), loader, AudioWorkletNode: OfflineWorkletNode })
    const d = new OpDispatcher({ engine })
    return {
      d,
      agent: signedDispatcher(d, 'bass'),
      hold () {
        const held = {}
        held.open = new Promise(resolve => { held.release = () => { gate = null; resolve() } })
        held.waiting = new Promise(resolve => { held.reached = resolve })
        gate = held
        return held
      }
    }
  }

  for (const [name, run] of [
    ['a swap', (agent, trackId, nodeId) => agent.swapPlugin(nodeId, TREMOLO)],
    ['a track copy', (agent, trackId) => duplicateTrack(agent, trackId)]
  ]) {
    it(`keeps the two apart through ${name}, whichever is undone`, async () => {
      const { d, agent, hold } = host()
      const { trackId, nodeId } = await d.addPlugin(BOOST)
      d.apply([{ op: 'addTrack', id: 'other' }])
      d.clearHistory()
      const start = content(d)
      // A plugin already fetched is not fetched again, so the copy has to be given something to wait for.
      const held = hold()
      const running = run(agent, trackId, nodeId)
      const met = await Promise.race([held.waiting.then(() => true), new Promise(resolve => setTimeout(() => resolve(false), 200))])
      expect(met, 'the load never waited, so nothing overlapped').toBe(true)
      d.setTrackChannel('other', { gain: 0.3 })
      held.release()
      const result = await running
      expect(result.ok, result.message).toBe(true)
      expect(d.history().done).toEqual(['Change level, pan, mute or solo', expect.stringMatching(/, by bass$/)])

      expect((await agent.undo({ own: true })).ok).toBe(true)
      expect(d.project.track('other').channel.gain).toBe(0.3)
      expect(d.project.tracks).toHaveLength(2)
      expect(d.project.nodes.map(n => n.pluginIri)).toEqual([BOOST])
      expect(d.engineNode(nodeId)).toBeTruthy()

      await d.undo()
      expect(content(d)).toEqual(start)
      await d.redo()
      expect((await d.redo()).ok).toBe(true)
      expect(d.project.track('other').channel.gain).toBe(0.3)
      expect(d.project.nodes.some(n => n.pluginIri === TREMOLO) || d.project.tracks.length === 3).toBe(true)
    })
  }

  it('leaves no step for a copy that was taken back, and keeps the person\'s edit', async () => {
    const { d, agent, hold } = host()
    const { nodeId } = await d.addPlugin(BOOST)
    d.apply([{ op: 'addTrack', id: 'other' }])
    d.clearHistory()
    const held = hold()
    const running = agent.swapPlugin(nodeId, `${ORIGIN}plugins/no-such-plugin/`)
    await held.waiting
    d.setTrackChannel('other', { gain: 0.3 })
    held.release()
    expect((await running).ok).toBe(false)
    expect(d.history().done).toEqual(['Change level, pan, mute or solo'])
  })

  it('records an edit the person makes while an undo reloads a plugin, and keeps it', async () => {
    const { d, hold } = host()
    const { nodeId } = await d.addPlugin(BOOST)
    d.apply([{ op: 'addTrack', id: 'other' }])
    d.apply([{ op: 'removeNode', id: nodeId }])
    const held = hold()
    const undoing = d.undo()
    await held.waiting
    d.setTrackChannel('other', { gain: 0.3 })
    held.release()
    expect((await undoing).ok).toBe(true)
    expect(d.engineNode(nodeId)).toBeTruthy()
    expect(d.project.track('other').channel.gain).toBe(0.3)
    expect(d.nextUndo().label).toBe('Change level, pan, mute or solo')
  })

  it('makes a second undo wait for the first', async () => {
    const { d, hold } = host()
    const { nodeId } = await d.addPlugin(BOOST)
    d.setTrackChannel(d.project.tracks[0].id, { gain: 0.5 })
    d.apply([{ op: 'removeNode', id: nodeId }])
    const held = hold()
    const both = [d.undo(), d.undo()]
    await held.waiting
    await new Promise(resolve => setTimeout(resolve, 5))
    // The first is still loading the plugin, so the second, which only moves a fader, has not run.
    expect(d.project.tracks[0].channel.gain).toBe(0.5)
    held.release()
    expect((await Promise.all(both)).map(r => r.ok)).toEqual([true, true])
    expect(d.project.tracks[0].channel.gain).toBe(1)
    expect(d.engineNode(nodeId)).toBeTruthy()
  })
})
