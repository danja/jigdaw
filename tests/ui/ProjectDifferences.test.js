// tests/ui/ProjectDifferences.test.js
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Project } from '../../src/model/Project.js'
import { projectDifferences, same } from '../../src/ui/ProjectDifferences.js'
import { parseText } from '../../src/rdf/parse.js'
import { readProject } from '../../src/rdf/ProjectReader.js'
import { writeProject } from '../../src/rdf/ProjectWriter.js'
import { vocabulary } from '../../src/rdf/Vocabulary.js'

const IRI = 'https://example.org/s/'
const { trn } = vocabulary
const words = { pluginName: iri => iri.split('/').at(-2), parameter: (node, symbol) => ({ name: symbol, text: v => `${v} dB`, initial: symbol === 'mix' ? 1 : undefined }) }
const taken = project => ({ ...project.snapshot(), info: project.info })

function built () {
  const project = new Project()
  project.apply([
    { op: 'addTrack', id: 'keys', label: 'Keys' }, { op: 'addTrack', id: 'room' },
    { op: 'addNode', id: 'pad', track: 'keys', pluginIri: 'https://example.org/plugins/pulse/', label: 'Pad' },
    { op: 'addNode', id: 'verb', track: 'room', pluginIri: 'https://example.org/plugins/cascade/' },
    { op: 'setSetting', node: 'pad', symbol: 'gain', value: 0.1 + 0.2 },
    { op: 'setNodeState', node: 'verb', state: '{"mode":"plate"}' },
    { op: 'addClip', id: 'c1', track: 'keys', kind: 'midi', startBeat: 0, lengthBeats: 4, notes: [{ startBeat: 0, lengthBeats: 1, pitch: 60, velocity: 90 }, { startBeat: 1, lengthBeats: 1 / 3, pitch: 62, velocity: 90 }] },
    { op: 'addClip', id: 'c2', track: 'room', kind: 'audio', startBeat: 4, lengthBeats: 4, source: `${IRI}media/a.wav`, offsetSeconds: 0.25, label: 'Rain' },
    { op: 'addConnection', id: 'w', from: { node: 'pad', portIndex: 0 }, to: { node: 'pad', portSymbol: 'mix' }, signalKind: trn.Audio },
    { op: 'addSend', id: 'send-1', from: 'keys', to: 'room', level: 0.4 },
    { op: 'addMarker', id: 'm', atBeat: 8, label: 'Chorus' }, { op: 'addRegion', id: 'r', startBeat: 8, lengthBeats: 8 },
    { op: 'addEnvelope', id: 'e', target: { node: 'verb', symbol: 'mix' }, points: [{ atBeat: 0, value: 0.1, curve: 'linear' }] }
  ])
  return project
}
/** The lines after `changes` to that project, under their headings. */
function after (...changes) {
  const project = built()
  const was = taken(project)
  project.apply(changes)
  return Object.fromEntries(projectDifferences(was, taken(project), words).map(g => [g.heading, g.lines]))
}
const reread = async project => {
  const read = readProject(await parseText(writeProject(project, { iri: IRI, created: '2026-01-01T00:00:00Z' }), IRI))
  const again = new Project()
  again.apply(read.changes)
  return { ...again.snapshot(), info: read.info }
}

describe('what is different between two states of a project', () => {
  it('is nothing after saving and reading back, for one with everything and for every preset', async () => {
    const folder = resolve(import.meta.dirname, '../../web/presets')
    const presets = readdirSync(folder).filter(n => n.endsWith('.ttl'))
    expect(presets.length).toBeGreaterThan(5)
    const projects = [built()]
    for (const name of presets) {
      const project = new Project()
      project.apply(readProject(await parseText(readFileSync(resolve(folder, name), 'utf8'), IRI)).changes)
      projects.push(project)
    }
    for (const project of projects) expect(projectDifferences(await reread(project), taken(project), words)).toEqual([])
  })

  it('is told by track, in a musician\'s words, with what it was', () => {
    expect(after(
      { op: 'setTrackChannel', track: 'keys', gain: 0.5, pan: -0.5, muted: true },
      { op: 'setSetting', node: 'pad', symbol: 'gain', value: 3 },
      { op: 'setNodeState', node: 'verb', state: '{"mode":"hall"}' },
      { op: 'removeClip', id: 'c2' },
      { op: 'setClip', id: 'c1', startBeat: 4 },
      { op: 'setClipNotes', id: 'c1', notes: [{ startBeat: 0, lengthBeats: 1, pitch: 60, velocity: 90 }, { startBeat: 1, lengthBeats: 1, pitch: 62, velocity: 90 }, { startBeat: 2, lengthBeats: 1, pitch: 65, velocity: 90 }] },
      { op: 'setTransport', tempoPoints: [{ atBeat: 0, bpm: 96 }], loopStart: 0, loopEnd: 8, loopEnabled: true },
      { op: 'setMaster', gain: 0.5 },
      { op: 'removeMarker', id: 'm' }
    )).toEqual({
      'Whole project': ['Tempo 96, was 120', 'Loop bar 1 beat 1 to bar 3 beat 1, was none', 'Removed marker “Chorus” at bar 3 beat 1'],
      Keys: ['Level -6.0 dB, was 0.0 dB', 'Pan 50% left, was centre', 'Muted', 'Pad: gain 3 dB, was 0.30000000000000004 dB', 'MIDI clip at bar 2 beat 1: was at bar 1 beat 1', 'MIDI clip at bar 2 beat 1: 2 notes added, 1 note removed'],
      'Track 2': ['cascade: what it keeps for itself, such as a pattern or a loaded file, is different', 'Removed “Rain” at bar 2 beat 1'],
      Master: ['Level -6.0 dB, was 0.0 dB']
    })
  })

  it('names tracks and plugins that came and went, and counts clips when there are many', () => {
    const clip = i => ({ op: 'addClip', track: 'bass', kind: 'midi', startBeat: i * 4, lengthBeats: 4 })
    expect(after({ op: 'addTrack', id: 'bass', label: 'Bass' }, ...[0, 1, 2, 3, 4].map(clip), { op: 'removeNode', id: 'verb' }, { op: 'removeTrack', id: 'room' })).toEqual({
      Bass: ['Added track', 'Added 5 clips'],
      Keys: ['Removed send to Track 2'],
      'Track 2': ['Removed track', 'Removed cascade', 'Removed “Rain” at bar 2 beat 1', 'Removed automation of cascade mix']
    })
  })

  it('takes a parameter that is not set for its initial value', () => {
    expect(after({ op: 'setSetting', node: 'verb', symbol: 'mix', value: 1 })).toEqual({})
    expect(after({ op: 'setSetting', node: 'verb', symbol: 'mix', value: 0.5 })).toEqual({ 'Track 2': ['cascade: mix 0.5 dB, was 1 dB'] })
    // And the other way about: set in the file and not in the open project.
    const set = built()
    set.apply([{ op: 'setSetting', node: 'verb', symbol: 'mix', value: 0.5 }])
    expect(projectDifferences(taken(set), taken(built()), words)).toEqual([{ heading: 'Track 2', lines: ['cascade: mix 1 dB, was 0.5 dB'] }])
  })

  it('leaves out no field of anything the snapshot holds', () => {
    // What is not the piece: where things are drawn, counts of edits, whether it is playing, and what follows from a render told of elsewhere.
    const untold = ['revision', 'label', 'playing', 'position', 'id', 'routedAudioMuted', 'renderLatencySeconds']
    const was = { ...taken(built()) }
    const missed = []
    let tried = 0
    const other = v => typeof v === 'number' ? v + 1 : typeof v === 'boolean' ? !v : typeof v === 'string' ? `${v}x` : v === null ? 'keys' : Array.isArray(v) ? [...v, { atBeat: 40, value: 1, startBeat: 9, lengthBeats: 1, pitch: 70, bpm: 90, beatsPerBar: 4, beatUnit: 4 }] : { ...v, extra: 1 }
    const tryAt = (path, put) => {
      const now = structuredClone(was)
      put(now)
      tried++
      let lines = 0
      try { lines = projectDifferences(was, now, words).length } catch (error) { missed.push(`${path}: ${error.message}`); return }
      if (lines === 0) missed.push(path)
    }
    for (const [kind, value] of Object.entries(was)) {
      if (untold.includes(kind)) continue
      const things = Array.isArray(value) ? value.map((v, i) => [v, now => now[kind][i]]) : [[value, now => now[kind]]]
      expect(things.length, kind).toBeGreaterThan(0)
      for (const [thing, find] of things) for (const key of [...Object.keys(thing), 'somethingNew']) {
        if (untold.includes(key) && !(key === 'label' && Array.isArray(value))) continue
        // The bars the words are counted in need a whole signature.
        if (key === 'channel') { for (const part of Object.keys(thing.channel)) tryAt(`${kind}.channel.${part}`, now => { find(now).channel[part] = other(thing.channel[part]) }); continue }
        const next = key === 'signaturePoints' ? [{ atBeat: 4, beatsPerBar: 3, beatUnit: 4 }] : key === 'loopEnabled' ? null : other(thing[key] ?? null)
        if (next === null) continue
        if (kind === 'transport' && key === 'loopStart') { tryAt('transport.loop', now => Object.assign(find(now), { loopStart: 1, loopEnd: 4 })); continue }
        tryAt(`${kind}.${key}`, now => { find(now)[key] = next })
      }
    }
    expect(tried).toBeGreaterThan(60)
    expect(missed).toEqual([])
  })

  it('counts a missing field, null and a rounding as the same, and nothing else', () => {
    expect([same({ a: null }, {}), same([0.1 + 0.2], [0.3]), same({ a: 0 }, {}), same([1, 2], [2, 1]), same('1', 1)]).toEqual([true, true, false, false, false])
  })
})
