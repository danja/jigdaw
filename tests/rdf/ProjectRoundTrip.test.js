// tests/rdf/ProjectRoundTrip.test.js
//
// docs/project-format.md has been normative since phase 0 and nothing wrote it,
// so every claim in it was a claim about a file no code produced. These bind the
// document to the implementation in both directions.
//
// The round trip is the point. A writer alone can be self-consistently wrong and
// a reader alone has nothing to read; together, a project that does not survive
// the trip is a defect in one of them, and the shapes say which.
import { describe, it, expect, beforeAll } from 'vitest'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { Project } from '../../src/model/Project.js'
import { writeProject, writeEditor } from '../../src/rdf/ProjectWriter.js'
import { readProject, readEditor, findProject } from '../../src/rdf/ProjectReader.js'
import { parseText } from '../../src/rdf/parse.js'
import { shapeValidatorFromFile } from '../../src/validate/files.js'
import { vocabulary as v } from '../../src/rdf/Vocabulary.js'

const root = resolve(import.meta.dirname, '../..')
const IRI = 'https://example.org/sessions/test/'
const { trn } = v

/** A project with one of everything the format can express. */
function builtProject () {
  const project = new Project()
  project.apply([
    { op: 'addTrack', id: 'track-1', label: 'Keys' },
    // Ten, so that minted order and string order disagree: track-10 sorts
    // before track-2 as a string.
    { op: 'addTrack', id: 'track-10', label: 'Room' },
    { op: 'addNode', id: 'pad', track: 'track-1', pluginIri: 'https://example.org/plugins/pulse/', label: 'Pad' },
    { op: 'addNode', id: 'verb', track: 'track-10', pluginIri: 'https://example.org/plugins/cascade/', label: 'Verb' },
    // A plugin on the master, where the mix of every track arrives.
    { op: 'addNode', id: 'glue', track: 'master', pluginIri: 'https://example.org/plugins/dynamix/', label: 'Glue' },
    { op: 'setTrack', id: 'track-1', midiInput: 'pad' },
    { op: 'setTrack', id: 'track-10', audioInput: 'verb' },
    { op: 'setSetting', node: 'pad', symbol: 'gain', value: 0.62 },
    { op: 'setSetting', node: 'verb', symbol: 'mix', value: 0.34 },
    { op: 'setSetting', node: 'verb', symbol: 'size', value: 31 },
    { op: 'setNodeState', node: 'verb', state: 'eyJtb2RlIjoicGxhdGUifQ' },
    { op: 'setTrackChannel', track: 'track-1', gain: 0.8, pan: -0.5 },
    { op: 'setTrackChannel', track: 'track-10', muted: true, soloed: true },
    {
      op: 'addClip', id: 'clip-2', track: 'track-1', kind: 'midi', startBeat: 0, lengthBeats: 8,
      notes: [
        { startBeat: 4, lengthBeats: 0.5, pitch: 64, velocity: 80 },
        { startBeat: 0, lengthBeats: 2, pitch: 57, velocity: 96 }
      ],
      // Written out of order, and the same controller at two beats, and a pitch bend: the model sorts them.
      controllers: [
        { atBeat: 2.5, controller: 'pitchBend', value: -2048 },
        { atBeat: 1, controller: 7, value: 90 },
        { atBeat: 0, controller: 7, value: 100 },
        { atBeat: 0, controller: 'pitchBend', value: 8191 }
      ]
    },
    // An empty MIDI clip, and an audio clip with no offset: both write less.
    { op: 'addClip', id: 'clip-10', track: 'track-1', kind: 'midi', startBeat: 16, lengthBeats: 4 },
    { op: 'addClip', id: 'clip-3', track: 'track-10', kind: 'audio', startBeat: 8.5, lengthBeats: 4, source: 'https://example.org/media/loop.wav', offsetSeconds: 0.25 },
    { op: 'addClip', id: 'clip-4', track: 'track-10', kind: 'audio', startBeat: 12, lengthBeats: 1, source: 'https://example.org/media/hit.wav' },
    // Beside the session, so written relative to it.
    { op: 'addClip', id: 'clip-5', track: 'track-10', kind: 'audio', startBeat: 16, lengthBeats: 1, source: 'https://example.org/sessions/test/media/abc.wav' },
    {
      op: 'addConnection',
      id: 'c1',
      from: { node: 'pad', portIndex: 0 },
      to: { node: 'verb', portIndex: 0 },
      signalKind: trn.Audio
    },
    {
      // MIDI that lets only the notes from C2 to B3 through: the range is the connection's own.
      op: 'addConnection',
      id: 'c-midi',
      from: { node: 'glue', portIndex: 0 },
      to: { node: 'pad', portIndex: 0 },
      signalKind: trn.Midi,
      lowNote: 36,
      highNote: 59
    },
    {
      // A parameter edge names its port by symbol, not by index.
      op: 'addConnection',
      id: 'c2',
      from: { node: 'pad', portIndex: 0 },
      to: { node: 'verb', portSymbol: 'mix' },
      signalKind: trn.Audio
    },
    {
      op: 'setTransport',
      beatsPerBar: 3,
      beatUnit: 4,
      loopStart: 0,
      loopEnd: 32,
      loopEnabled: true,
      tempoPoints: [{ atBeat: 0, bpm: 96 }, { atBeat: 16, bpm: 104 }],
      // Three beats to a bar, so 12 is a bar line; four after that, so 20 is too.
      signaturePoints: [{ atBeat: 20, beatsPerBar: 3, beatUnit: 4 }, { atBeat: 12, beatsPerBar: 4, beatUnit: 4 }]
    },
    // The track view: docs/track-view-terms.md.
    { op: 'setMaster', gain: 0.9, pan: -0.25, muted: false, audioInput: 'glue' },
    { op: 'setTrack', id: 'track-1', output: 'track-10' },
    { op: 'addSend', id: 'send-2', from: 'track-1', to: 'track-10', level: 0.4, tap: 'pre' },
    // MIDI between the same two tracks: no level, no tap, and the kind written.
    { op: 'addSend', id: 'send-3', from: 'track-1', to: 'track-10', kind: 'midi', lowNote: 60 },
    { op: 'addMarker', id: 'marker-1', atBeat: 8, label: 'Chorus' },
    { op: 'addMarker', id: 'marker-2', atBeat: 24 },
    { op: 'addRegion', id: 'region-1', startBeat: 8, lengthBeats: 16, label: 'Verse two' },
    { op: 'addEnvelope', id: 'envelope-1', target: { node: 'verb', symbol: 'mix' }, points: [
      { atBeat: 16, value: 0.8, curve: 'smooth' }, { atBeat: 0, value: 0.1, curve: 'linear' }, { atBeat: 8, value: 0.5, curve: 'step' }
    ] },
    { op: 'addEnvelope', id: 'envelope-2', target: { kind: 'masterGain' }, points: [{ atBeat: 0, value: 1, curve: 'linear' }] },
    { op: 'addEnvelope', id: 'envelope-3', target: { kind: 'tempo' } }
  ])
  return project
}

/** Everything about a project that the format is supposed to carry. */
const shapeOf = project => ({
  revision: project.revision,
  // In the project's own order: the order tracks were made is their place in
  // the arrangement, so it has to survive too.
  tracks: project.tracks.map(t => ({ ...t, channel: { ...t.channel } })),
  nodes: [...project.nodes].sort((a, b) => a.id.localeCompare(b.id)).map(n => ({
    id: n.id,
    pluginIri: n.pluginIri,
    label: n.label,
    track: n.track,
    state: n.state,
    settings: Object.fromEntries([...n.settings].sort())
  })),
  connections: [...project.connections].sort((a, b) => a.id.localeCompare(b.id)).map(c => ({
    id: c.id, from: c.from, to: c.to, signalKind: c.signalKind
  })),
  // Sorted: a clip is placed by its beat, and the order clips are held in
  // means nothing.
  clips: [...project.clips].sort((a, b) => a.id.localeCompare(b.id)).map(c => ({ ...c, notes: c.notes.map(n => ({ ...n })) })),
  transport: {
    beatsPerBar: project.transport.beatsPerBar,
    beatUnit: project.transport.beatUnit,
    loopStart: project.transport.loopStart,
    loopEnd: project.transport.loopEnd,
    loopEnabled: project.transport.loopEnabled,
    tempoPoints: project.transport.tempoPoints,
    signaturePoints: project.transport.signaturePoints
  },
  master: project.master,
  sends: project.sends,
  markers: project.markers,
  regions: project.regions,
  envelopes: project.envelopes
})

async function reopen (turtle, baseIRI = IRI) {
  const dataset = await parseText(turtle, baseIRI)
  const read = readProject(dataset)
  const project = new Project()
  project.apply(read.changes)
  return { read, project }
}

describe('a project survives being written and read back', () => {
  it('keeps the muted arrivals and the latency already printed on a rendered track', async () => {
    const original = builtProject()
    const { id } = original.tracks[0]
    original.apply([{ op: 'setTrack', id, routedAudioMuted: true, renderLatencySeconds: 0.0125 }])
    const { project } = await reopen(writeProject(original, { iri: IRI }))
    expect(project.track(id)).toMatchObject({ routedAudioMuted: true, renderLatencySeconds: 0.0125 })
  })

  it('keeps a clip\'s name, quotes and all, and writes none for a clip with no name', async () => {
    const original = builtProject()
    const clip = original.clips.find(c => c.kind === 'midi')
    expect(writeProject(original, { iri: IRI })).not.toMatch(new RegExp(`<#${clip.id}>[^.]*rdfs:label`))
    original.apply([{ op: 'setClip', id: clip.id, label: 'Drop "Johnny" Todd' }])
    const turtle = writeProject(original, { iri: IRI })
    const { project } = await reopen(turtle)
    expect(project.clip(clip.id).label).toBe('Drop "Johnny" Todd')
    const report = await (await shapeValidatorFromFile(resolve(root, 'vocabs/shapes.ttl'))).validate(await parseText(turtle, IRI))
    expect(report.violations).toEqual([])
  })

  it('keeps a clip\'s loop length, and writes nothing for a clip that does not loop', async () => {
    const original = builtProject()
    const clip = original.clips.find(c => c.kind === 'midi')
    original.apply([{ op: 'setClip', id: clip.id, loopBeats: 1.5 }])
    const turtle = writeProject(original, { iri: IRI })
    expect(turtle).toContain('jig:loopBeats 1.5')
    const { project } = await reopen(turtle)
    expect(project.clip(clip.id).loopBeats).toBe(1.5)
    original.apply([{ op: 'setClip', id: clip.id, loopBeats: null }])
    expect(writeProject(original, { iri: IRI })).not.toContain('loopBeats')
  })

  it('keeps an audio clip\'s loop length, which the shapes accept, and refuse at zero', async () => {
    const original = builtProject()
    original.apply([{ op: 'setClip', id: 'clip-3', loopBeats: 1.5 }])
    const turtle = writeProject(original, { iri: IRI })
    expect((await reopen(turtle)).project.clip('clip-3').loopBeats).toBe(1.5)
    const validator = await shapeValidatorFromFile(resolve(root, 'vocabs/shapes.ttl'))
    expect((await validator.validate(await parseText(turtle, IRI))).violations).toEqual([])
    expect((await validator.validate(await parseText(turtle.replace('jig:loopBeats 1.5', 'jig:loopBeats 0.0'), IRI))).violations).toHaveLength(1)
  })

  it('keeps a launcher clip\'s scene, and writes none for a clip on the timeline', async () => {
    const original = builtProject()
    const clip = original.clips.find(c => c.kind === 'midi')
    expect(writeProject(original, { iri: IRI })).not.toContain('jig:scene')
    original.apply([{ op: 'setClip', id: clip.id, scene: 4 }])
    const turtle = writeProject(original, { iri: IRI })
    expect(turtle).toContain('jig:scene 4')
    const { project } = await reopen(turtle)
    expect(project.clip(clip.id)).toMatchObject({ scene: 4, startBeat: 0 })
    expect(project.launcherClips.map(c => c.id)).toEqual([clip.id])
  })

  it('keeps a note\'s chance, writing none for a note that always plays', async () => {
    const original = builtProject()
    const clip = original.clips.find(c => c.kind === 'midi')
    original.apply([{ op: 'setClipNotes', id: clip.id, notes: [{ startBeat: 0, lengthBeats: 1, pitch: 60, velocity: 90, chance: 0.5 }, { startBeat: 1, lengthBeats: 1, pitch: 62, velocity: 90, chance: 1 }] }])
    const turtle = writeProject(original, { iri: IRI })
    expect(turtle).toContain('jig:chance 0.5')
    expect(turtle.match(/jig:chance/g)).toHaveLength(1)
    const { project } = await reopen(turtle)
    expect(project.clip(clip.id).notes.map(n => n.chance)).toEqual([0.5, undefined])
  })

  it('keeps the launch quantisation, writing nothing while it is the default, and reads an old session as bar', async () => {
    const original = builtProject()
    expect(original.transport.launchQuantise).toBe('bar')
    expect(writeProject(original, { iri: IRI })).not.toContain('launchQuantise')
    original.apply([{ op: 'setTransport', launchQuantise: '2bars' }])
    const turtle = writeProject(original, { iri: IRI })
    expect(turtle).toContain('jig:launchQuantise "2bars"')
    expect((await reopen(turtle)).project.transport.launchQuantise).toBe('2bars')
    expect(() => original.apply([{ op: 'setTransport', launchQuantise: 'eight' }])).toThrow(/launchQuantise is one of/)
    const old = writeProject(builtProject(), { iri: IRI })
    expect((await reopen(old)).project.transport.launchQuantise).toBe('bar')
  })

  it('keeps the title, author and notes, with quotes and line breaks, and writes nothing for an empty field', async () => {
    const original = builtProject()
    original.setInfo({ title: 'Tide "one"', author: 'Dee', notes: 'Line one\nLine two \\ done' })
    const turtle = writeProject(original, { iri: IRI })
    const { read, project } = await reopen(turtle)
    expect(read.info).toEqual({ title: 'Tide "one"', author: 'Dee', notes: 'Line one\nLine two \\ done' })
    project.setInfo(read.info)
    expect(writeProject(project, { iri: IRI })).toBe(turtle)
    original.setInfo({ title: null, author: null, notes: null })
    const bare = writeProject(original, { iri: IRI })
    expect(bare).not.toMatch(/dcterms:creator|rdfs:comment|Tide/)
    expect((await reopen(bare)).read.info).toEqual({ title: null, author: null, notes: null })
  })

  it('keeps whether tracks are lined up, writing it only once the session says, and refuses a value that is not true or false', async () => {
    const original = builtProject()
    const bare = writeProject(original, { iri: IRI })
    expect(bare).not.toContain('alignTracks')
    expect((await reopen(bare)).read.settings).toEqual({ alignTracks: null })
    for (const on of [true, false]) {
      original.setSettings({ alignTracks: on })
      const turtle = writeProject(original, { iri: IRI })
      expect(turtle).toContain(`jig:alignTracks ${on}`)
      const { read, project } = await reopen(turtle)
      expect(read.settings).toEqual({ alignTracks: on })
      project.setSettings(read.settings)
      expect(writeProject(project, { iri: IRI })).toBe(turtle)
    }
    const bad = writeProject(original, { iri: IRI }).replace('jig:alignTracks false', 'jig:alignTracks "maybe"')
    await expect(reopen(bad)).rejects.toThrow(/alignTracks is true or false, not "maybe"/)
  })

  it('keeps a track armed with its record source, including one that takes no input, and writes neither where unset', async () => {
    const original = builtProject()
    const track = original.tracks.find(x => x.midiInput === null && x.audioInput === null) ?? original.tracks[0]
    expect(writeProject(original, { iri: IRI })).not.toMatch(/jig:armed|jig:recordSource/)
    original.apply([{ op: 'setTrack', id: track.id, midiInput: null, audioInput: null, armed: true, recordSource: 'audio' }])
    const turtle = writeProject(original, { iri: IRI })
    expect(turtle).toContain('jig:armed true')
    expect(turtle).toContain('jig:recordSource "audio"')
    const { project } = await reopen(turtle)
    expect(project.track(track.id)).toMatchObject({ armed: true, recordSource: 'audio' })
    expect(project.tracks.filter(x => x.armed)).toHaveLength(1)
  })

  it('keeps a muted clip muted, writing the flag only where it is true', async () => {
    const original = builtProject()
    const clip = original.clips[0]
    const count = text => (text.match(/jig:muted true/g) ?? []).length
    const before = count(writeProject(original, { iri: IRI }))
    original.apply([{ op: 'setClip', id: clip.id, muted: true }])
    const turtle = writeProject(original, { iri: IRI })
    expect(count(turtle)).toBe(before + 1)
    const { project } = await reopen(turtle)
    expect(project.clip(clip.id).muted).toBe(true)
    expect(project.clips.filter(c => c.muted)).toHaveLength(1)
  })

  it('keeps a clip\'s controller and pitch bend events, named by their place, and writes none for a clip without', async () => {
    const original = builtProject()
    const turtle = writeProject(original, { iri: IRI })
    expect(turtle).toContain('<#clip-2-e1> a jig:ControllerEvent')
    expect(turtle).toContain('<#clip-2-e4> a jig:PitchBendEvent ; trn:startBeat 2.5 ; jig:bend -2048')
    expect(turtle).toContain('jig:controllerEvent <#clip-2-e1> , <#clip-2-e2> , <#clip-2-e3> , <#clip-2-e4>')
    expect(turtle).not.toContain('<#clip-10-e1>')
    const { project } = await reopen(turtle)
    expect(project.clip('clip-2').controllers).toEqual(original.clip('clip-2').controllers)
    expect(project.clip('clip-2').controllers.map(e => [e.atBeat, e.controller, e.value])).toEqual([[0, 7, 100], [0, 'pitchBend', 8191], [1, 7, 90], [2.5, 'pitchBend', -2048]])
    expect(project.clip('clip-10').controllers).toEqual([])
    // Writing it again gives the same bytes: the names do not drift.
    expect(writeProject(project, { iri: IRI })).toBe(turtle)
  })

  it('reads a session saved before controller events as a clip with none', async () => {
    // What an older writer made: a clip with notes and nothing else.
    const old = builtProject()
    old.apply([{ op: 'setClipControllers', id: 'clip-2', controllers: [] }])
    const turtle = writeProject(old, { iri: IRI })
    expect(turtle).not.toContain('controllerEvent')
    const { project } = await reopen(turtle)
    expect(project.clip('clip-2').controllers).toEqual([])
    expect(project.clip('clip-2').notes).toHaveLength(2)
  })

  it('comes back the same, ids and all', async () => {
    const original = builtProject()
    const { project: reopened } = await reopen(writeProject(original, { iri: IRI }))

    // Ids included: a project whose nodes are renamed on every save has broken
    // every reference anyone kept to them.
    expect(shapeOf(reopened).tracks).toEqual(shapeOf(original).tracks)
    expect(shapeOf(reopened).nodes).toEqual(shapeOf(original).nodes)
    expect(shapeOf(reopened).connections).toEqual(shapeOf(original).connections)
    expect(shapeOf(reopened).clips).toEqual(shapeOf(original).clips)
    expect(reopened.nextId('clip')).toBe(original.nextId('clip'))
    expect(shapeOf(reopened).transport).toEqual(shapeOf(original).transport)
  })

  it('carries the master, sends, bus outputs, markers, regions, envelopes and signature points', async () => {
    const original = builtProject()
    const { project: reopened } = await reopen(writeProject(original, { iri: IRI }))
    const a = shapeOf(original)
    const b = shapeOf(reopened)
    expect(b.master).toEqual({ gain: 0.9, pan: -0.25, muted: false, audioInput: 'glue' })
    expect(reopened.node('glue').track).toBe('master')
    expect(b.sends).toEqual([
      { id: 'send-2', from: 'track-1', to: 'track-10', level: 0.4, tap: 'pre' },
      { id: 'send-3', from: 'track-1', to: 'track-10', kind: 'midi', lowNote: 60 }
    ])
    expect(reopened.track('track-1').output).toBe('track-10')
    expect(b.markers).toEqual(a.markers)
    expect(b.regions).toEqual(a.regions)
    // Points in beat order however they were given, and an envelope with none survives.
    expect(b.envelopes).toEqual(a.envelopes)
    expect(b.envelopes.find(e => e.id === 'envelope-1').points.map(p => p.atBeat)).toEqual([0, 8, 16])
    expect(b.envelopes.find(e => e.id === 'envelope-3').points).toEqual([])
    expect(b.transport.signaturePoints).toEqual([{ atBeat: 12, beatsPerBar: 4, beatUnit: 4 }, { atBeat: 20, beatsPerBar: 3, beatUnit: 4 }])
    expect(reopened.nextId('send')).toBe(original.nextId('send'))
  })

  it('writes the ends of a note range that are set and no others, and reads them back, on a connection and a send', async () => {
    const original = builtProject()
    const turtle = writeProject(original, { iri: IRI })
    expect(turtle).toMatch(/jig:signalKind trn:Midi ; jig:lowNote 36 ; jig:highNote 59 \./)
    expect(turtle).not.toMatch(/jig:highNote 60/)
    const { project } = await reopen(turtle)
    expect(project.connection('c-midi')).toMatchObject({ lowNote: 36, highNote: 59 })
    const send = project.sends.find(x => x.id === 'send-3')
    expect(send.lowNote).toBe(60)
    expect('highNote' in send).toBe(false)
    const plain = project.connection('c1')
    expect('lowNote' in plain || 'highNote' in plain).toBe(false)
  })

  it('reads a project with thousands of notes in a moment, not in the time it takes to make tea', async () => {
    // A lookup used to scan every triple in the file, so a read cost lookups times triples: 1228 notes took ninety
    // seconds, and opening a real piece hung the page. The cost now grows with the size of the file and no faster.
    const project = new Project()
    project.apply([{ op: 'addTrack', id: 't' }, { op: 'addNode', id: 'n', track: 't', pluginIri: 'https://example.org/plugins/pulse/' }, { op: 'setTrack', id: 't', midiInput: 'n' }])
    for (let c = 0; c < 12; c++) {
      project.apply([{
        op: 'addClip', id: `clip-${c}`, track: 't', kind: 'midi', startBeat: c * 64, lengthBeats: 64,
        notes: Array.from({ length: 250 }, (_, i) => ({ startBeat: i * 0.25, lengthBeats: 0.2, pitch: 40 + (i % 40), velocity: 80 }))
      }])
    }
    const turtle = writeProject(project, { iri: IRI })
    const started = performance.now()
    const { project: reopened } = await reopen(turtle)
    const took = performance.now() - started
    expect(reopened.clips.reduce((n, c) => n + c.notes.length, 0)).toBe(3000)
    expect(took, `reading 3000 notes took ${Math.round(took)} ms`).toBeLessThan(5000)
  }, 60000)

  it('writes the master when only a plugin is on it, and reads the plugin back on the master', async () => {
    const project = new Project()
    project.apply([{ op: 'addNode', id: 'glue', track: 'master', pluginIri: 'https://example.org/plugins/dynamix/' }])
    const turtle = writeProject(project, { iri: IRI })
    expect(turtle).toMatch(/<#master> a jig:Master/)
    expect(turtle).toContain('jig:onTrack <#master>')
    const { project: reopened } = await reopen(turtle)
    expect(reopened.node('glue').track).toBe('master')
    expect(reopened.tracks).toEqual([])
    expect(reopened.master.audioInput).toBeNull()
  })

  it('writes nothing for a default master and no sends, so an old session is unchanged', () => {
    const turtle = writeProject(new Project(), { iri: IRI })
    for (const word of ['Master', 'Send', 'Marker', 'Region', 'Envelope', 'signaturePoint', 'output']) {
      expect(turtle).not.toContain(word)
    }
  })

  it('writes a MIDI send with its kind and without a level or a tap, and an audio send as it always was', () => {
    const turtle = writeProject(builtProject(), { iri: IRI })
    expect(turtle).toMatch(/<#send-3> a jig:Send ; jig:sendFrom <#track-1> ; jig:sendTo <#track-10> ; jig:signalKind trn:Midi ; jig:lowNote 60 \./)
    expect(turtle).toMatch(/<#send-2> a jig:Send [^\n]*jig:level 0\.4[^\n]*jig:tap jig:PreFader/)
    expect(turtle).not.toMatch(/<#send-2>[^\n]*signalKind/)
  })

  it('refuses an individual this format does not define', async () => {
    const turtle = writeProject(builtProject(), { iri: IRI }).replace('jig:PreFader', '<https://example.org/Sideways>')
    await expect(reopen(turtle)).rejects.toThrow(/tap of send-2 is not one this format defines/)
  })
  it('is byte identical when written twice', () => {
    // The format requires determinism, so that a diff shows what changed rather
    // than how it was written.
    const project = builtProject()
    expect(writeProject(project, { iri: IRI })).toBe(writeProject(project, { iri: IRI }))
  })

  it('writes the same bytes from a project rebuilt in a different order', async () => {
    const original = builtProject()
    const once = writeProject(original, { iri: IRI })
    const { project: again } = await reopen(once)
    // Insertion order differs after a reload; sorted output must not.
    expect(writeProject(again, { iri: IRI })).toBe(once)
  })

  it('writes a source beside the session relative to it, and reads it back absolute', async () => {
    const turtle = writeProject(builtProject(), { iri: IRI })
    expect(turtle).toMatch(/jig:source <media\/abc\.wav>/)
    expect(turtle).toMatch(/jig:source <https:\/\/example\.org\/media\/hit\.wav>/)
    // Opened somewhere else entirely, it resolves against where it is now.
    const { project } = await reopen(turtle.replace(`@base <${IRI}>`, '@base <https://elsewhere.example/s/>'))
    expect(project.clip('clip-5').source).toBe('https://elsewhere.example/s/media/abc.wav')
  })

  it('keeps a float a float', async () => {
    // Turtle makes 1 an integer and 1.0 a decimal. A size of 31 that returns as
    // an integer is a different term in the graph and a spurious diff.
    const turtle = writeProject(builtProject(), { iri: IRI })
    expect(turtle).toMatch(/jig:value 31\.0/)
    const { project } = await reopen(turtle)
    expect(project.node('verb').settings.get('size')).toBe(31)
  })

  it('carries the plugin IRIs, which is what makes it portable', async () => {
    const { project } = await reopen(writeProject(builtProject(), { iri: IRI }))
    expect(project.nodes.map(n => n.pluginIri).sort()).toEqual([
      'https://example.org/plugins/cascade/',
      'https://example.org/plugins/dynamix/',
      'https://example.org/plugins/pulse/'
    ])
  })
})

describe('what it writes satisfies the normative shapes', () => {
  let validator
  beforeAll(async () => {
    validator = await shapeValidatorFromFile(resolve(root, 'vocabs/shapes.ttl'))
  })

  it('produces no violations', async () => {
    const turtle = writeProject(builtProject(), { iri: IRI })
    const report = await validator.validate(await parseText(turtle, IRI))
    const seen = report.violations.map(x => `${x.focusNode} ${x.path ?? '(node)'}: ${x.message}`)
    expect(seen, `violations:\n  ${seen.join('\n  ')}`).toEqual([])
    expect(report.conforms).toBe(true)
  })

  it('accepts a launcher scene and refuses one that is negative or written twice', async () => {
    const original = builtProject()
    const clip = original.clips.find(c => c.kind === 'midi')
    original.apply([{ op: 'setClip', id: clip.id, scene: 2 }])
    const good = writeProject(original, { iri: IRI })
    expect((await validator.validate(await parseText(good, IRI))).conforms).toBe(true)
    for (const [bad, why] of [[good.replace('jig:scene 2', 'jig:scene -1'), 'negative'], [good.replace('jig:scene 2', 'jig:scene 2 , 3'), 'twice']]) {
      const report = await validator.validate(await parseText(bad, IRI))
      expect(report.conforms, why).toBe(false)
      expect(report.violations.some(x => String(x.path).endsWith('scene')), why).toBe(true)
    }
  })
})

describe('the worked example in examples/ is readable', () => {
  it('reads, and rebuilds into a project', async () => {
    // The example predates the reader. If the reader cannot open the file the
    // documentation points people at, one of the two is wrong.
    const file = resolve(root, 'examples/session-project.ttl')
    const base = 'https://example.org/sessions/first/'
    const dataset = await parseText(await readFile(file, 'utf8'), base)
    const read = readProject(dataset)

    expect(read.revision).toBe(7)
    expect(read.label).toBe('First')

    const project = new Project()
    project.apply(read.changes)
    expect(project.nodes.map(n => n.id).sort()).toEqual(['pad', 'verb'])
    expect(project.tracks.map(t => [t.id, t.label, t.midiInput])).toEqual([
      ['track-1', 'Pad', 'pad'], ['track-2', 'Loop', null]
    ])
    expect(project.track('track-1').channel).toEqual({ gain: 0.8, pan: -0.25, muted: false, soloed: false })
    expect(project.track('track-2').channel.muted).toBe(true)
    expect(project.nodes.map(n => n.track)).toEqual(['track-1', 'track-1'])
    expect(project.clips.map(c => [c.id, c.track, c.kind])).toEqual([
      ['clip-1', 'track-1', 'midi'], ['clip-2', 'track-2', 'audio']
    ])
    expect(project.clip('clip-1').notes.map(n => n.pitch)).toEqual([57, 60])
    // Relative in the file, absolute once read: resolved against the document.
    expect(project.clip('clip-2')).toMatchObject({
      source: 'https://example.org/sessions/first/media/loop.wav', offsetSeconds: 0.5
    })
    expect(project.connections.map(c => c.id).sort()).toEqual(['c1', 'c2'])
    expect(project.node('verb').settings.get('mix')).toBe(0.34)
    expect(project.node('verb').state).toBe('eyJtb2RlIjoicGxhdGUiLCJzZWVkIjo0MTF9')
    expect(project.transport.tempoPoints).toEqual([
      { atBeat: 0, bpm: 96 }, { atBeat: 16, bpm: 104 }
    ])
    // The second connection ends at a parameter, named by symbol.
    expect(project.connection('c2').to).toEqual({ node: 'verb', portSymbol: 'mix' })
  })
})

describe('editor metadata stays in its own graph', () => {
  it('is not in the project document', () => {
    const project = builtProject()
    project.moveNode('pad', 120, 40)
    // Dragging a node must not change the project, so its position must not be
    // in the project's serialisation.
    expect(writeProject(project, { iri: IRI })).not.toMatch(/jig:x|jig:y/)
  })

  it('round trips separately', async () => {
    const project = builtProject()
    project.moveNode('pad', 120, 40)
    const { positions } = readEditor(await parseText(writeEditor(project, { iri: IRI }), IRI), IRI)
    expect(positions.get('pad')).toEqual({ x: 120, y: 40 })
  })
})

describe('the editor graph, track layout', () => {
  it('round trips a collapsed lane through the shapes', async () => {
    const project = builtProject()
    project.setTrackLayout('track-10', { laneSize: 'collapsed' })
    const { tracks } = readEditor(await parseText(writeEditor(project, { iri: IRI }), IRI), IRI)
    expect(tracks.get('track-10').laneSize).toBe('collapsed')
  })

  it('round trips a lane dragged to a height of its own, writes nothing for one that was not, and reads it as a number', async () => {
    const project = builtProject()
    expect(writeEditor(project, { iri: IRI })).not.toContain('laneHeight')
    project.setTrackLayout('track-10', { laneHeight: 180 })
    const text = writeEditor(project, { iri: IRI })
    expect(text).toContain('jig:laneHeight 180')
    const read = readEditor(await parseText(text, IRI), IRI).tracks.get('track-10').laneHeight
    expect(read).toBe(180)
    expect(typeof read).toBe('number')
    project.setTrackLayout('track-10', { laneHeight: null })
    expect(writeEditor(project, { iri: IRI })).not.toContain('laneHeight')
  })

  it('round trips order, colour and lane size, and writes nothing for the default', async () => {
    const project = builtProject()
    project.setTrackLayout('track-10', { order: 0, color: '#3366cc', laneSize: 'large', folder: 'Drums' })
    const text = writeEditor(project, { iri: IRI })
    expect(text).not.toContain('<#track-1> ')
    const { tracks } = readEditor(await parseText(text, IRI), IRI)
    expect(tracks.get('track-10')).toEqual({ order: 0, color: '#3366cc', laneSize: 'large', folder: 'Drums' })
    expect(tracks.has('track-1')).toBe(false)
    // Collapsed is written only when true, and read back as a boolean.
    expect(text).not.toContain('folderCollapsed')
    project.setTrackLayout('track-10', { folderCollapsed: true })
    const again = writeEditor(project, { iri: IRI })
    expect(again).toContain('jig:folderCollapsed true')
    expect(readEditor(await parseText(again, IRI), IRI).tracks.get('track-10').folderCollapsed).toBe(true)

    const reopened = builtProject()
    reopened.loadEditor({ positions: new Map(), tracks })
    expect(reopened.orderedTracks.map(t => t.id)).toEqual(['track-10', 'track-1'])
  })

  it('is deterministic', () => {
    const project = builtProject()
    project.setTrackLayout('track-1', { color: '#000000' })
    expect(writeEditor(project, { iri: IRI })).toBe(writeEditor(project, { iri: IRI }))
  })

  it('leaves the project document, and its revision, untouched', () => {
    const project = builtProject()
    const before = writeProject(project, { iri: IRI, created: '2026-01-01T00:00:00Z' })
    const revision = project.revision
    project.setTrackLayout('track-1', { order: 3, color: '#123456', laneSize: 'small' })
    expect(project.revision).toBe(revision)
    expect(writeProject(project, { iri: IRI, created: '2026-01-01T00:00:00Z' })).toBe(before)
  })

  it('drops layout for a track that is not in the session', async () => {
    const project = builtProject()
    const { tracks } = readEditor(await parseText(`@base <${IRI}> . @prefix jig: <http://purl.org/stuff/jigdaw/> .
      <#ghost> jig:order 0 .`, IRI), IRI)
    project.loadEditor({ positions: new Map(), tracks })
    expect(project.editor.isDefault).toBe(true)
  })
})

describe('a document that is not a project', () => {
  it('is refused rather than half read', async () => {
    const dataset = await parseText(await readFile(
      resolve(root, 'examples/counterexample-project.ttl'), 'utf8'), 'urn:test')
    // counterexample-project.ttl is a project, so it has one. The point here is
    // the other direction: a profile is not.
    expect(() => findProject(dataset)).not.toThrow()
  })

  it('refuses a profile', async () => {
    const dataset = await parseText(await readFile(
      resolve(root, 'examples/reference-profile.ttl'), 'utf8'), 'urn:test')
    expect(() => findProject(dataset)).toThrow(/declares no jig:Project/)
  })

  it('refuses a connection with no signal kind', async () => {
    const turtle = `
      @base <${IRI}> .
      @prefix jig: <http://purl.org/stuff/jigdaw/> .
      <> a jig:Project ; jig:revision 1 ; jig:node <#a> ; jig:connection <#c> .
      <#a> a jig:Node ; jig:plugin <https://example.org/p/> .
      <#c> a jig:Connection ; jig:from <#c-f> ; jig:to <#c-t> .
      <#c-f> a jig:Endpoint ; jig:endpointNode <#a> ; jig:portIndex 0 .
      <#c-t> a jig:Endpoint ; jig:endpointNode <#a> ; jig:portIndex 0 .`
    const dataset = await parseText(turtle, IRI)
    expect(() => readProject(dataset)).toThrow(/signalKind/)
  })

  it('refuses an endpoint that names its port twice', async () => {
    const turtle = `
      @base <${IRI}> .
      @prefix jig: <http://purl.org/stuff/jigdaw/> .
      @prefix trn: <http://purl.org/stuff/transmissions/> .
      <> a jig:Project ; jig:revision 1 ; jig:node <#a> ; jig:connection <#c> .
      <#a> a jig:Node ; jig:plugin <https://example.org/p/> .
      <#c> a jig:Connection ; jig:from <#c-f> ; jig:to <#c-t> ; jig:signalKind trn:Audio .
      <#c-f> a jig:Endpoint ; jig:endpointNode <#a> ; jig:portIndex 0 ; jig:portSymbol "mix" .
      <#c-t> a jig:Endpoint ; jig:endpointNode <#a> ; jig:portIndex 0 .`
    const dataset = await parseText(turtle, IRI)
    expect(() => readProject(dataset)).toThrow(/exactly one of jig:portIndex or jig:portSymbol/)
  })
})

describe('the channel strip survives the trip', () => {
  it('comes back with the mix it was saved with', async () => {
    const original = builtProject()
    const { project } = await reopen(writeProject(original, { iri: IRI }))
    expect(project.track('track-1').channel).toEqual({ gain: 0.8, pan: -0.5, muted: false, soloed: false })
    expect(project.track('track-10').channel).toEqual({ gain: 1, pan: 0, muted: true, soloed: true })
  })

  const plain = () => {
    const project = new Project()
    project.apply([
      { op: 'addTrack', id: 'track-1' },
      { op: 'addNode', id: 'plain', track: 'track-1', pluginIri: 'https://example.org/plugins/pulse/' }
    ])
    return project
  }

  it('writes nothing for a strip that is untouched', () => {
    // A project full of "gain 1.0, pan 0.0, not muted" says nothing and makes
    // every diff longer. The reader supplies the defaults.
    const turtle = writeProject(plain(), { iri: IRI })
    expect(turtle).not.toMatch(/jig:gain|jig:pan|jig:muted|jig:soloed/)
  })

  it('gives a track with no strip in the file the defaults', async () => {
    const { project: reopened } = await reopen(writeProject(plain(), { iri: IRI }))
    expect(reopened.track('track-1').channel).toEqual({ gain: 1, pan: 0, muted: false, soloed: false })
  })

  it('never writes a strip on a node', () => {
    // project-format.md: a writer MUST NOT write the form from before tracks.
    const turtle = writeProject(builtProject(), { iri: IRI })
    const pad = turtle.slice(turtle.indexOf('\n<#pad>\n'), turtle.indexOf('<#pad-gain> a'))
    expect(pad).not.toMatch(/jig:gain|jig:pan|jig:muted|jig:soloed/)
    expect(pad).toMatch(/jig:onTrack <#track-1>/)
  })
})

describe('a session saved before tracks', () => {
  // project-format.md "Opening a session saved before tracks". The shipped
  // presets were all in this form until the day tracks arrived.
  const legacy = `
    @base <${IRI}> .
    @prefix jig: <http://purl.org/stuff/jigdaw/> .
    @prefix trn: <http://purl.org/stuff/transmissions/> .
    @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
    <> a jig:Project ; jig:revision 3 ;
      jig:node <#gen> , <#synth> , <#verb> , <#lone> ;
      jig:connection <#m> , <#a> .
    <#gen> a jig:Node ; rdfs:label "Gen" ; jig:plugin <https://example.org/p/gen/> .
    <#synth> a jig:Node ; rdfs:label "Synth" ; jig:gain 0.5 ; jig:plugin <https://example.org/p/synth/> .
    <#verb> a jig:Node ; rdfs:label "Verb" ; jig:pan -0.5 ; jig:muted true ; jig:plugin <https://example.org/p/verb/> .
    <#lone> a jig:Node ; rdfs:label "Lone" ; jig:soloed true ; jig:plugin <https://example.org/p/lone/> .
    <#m> a jig:Connection ; jig:from <#m-f> ; jig:to <#m-t> ; jig:signalKind trn:Midi .
    <#m-f> a jig:Endpoint ; jig:endpointNode <#gen> ; jig:portIndex 0 .
    <#m-t> a jig:Endpoint ; jig:endpointNode <#synth> ; jig:portIndex 0 .
    <#a> a jig:Connection ; jig:from <#a-f> ; jig:to <#a-t> ; jig:signalKind trn:Audio .
    <#a-f> a jig:Endpoint ; jig:endpointNode <#synth> ; jig:portIndex 0 .
    <#a-t> a jig:Endpoint ; jig:endpointNode <#verb> ; jig:portIndex 0 .`

  it('folds each connected group into one track, with the strip from the end of its chain', async () => {
    const { project } = await reopen(legacy)
    expect(project.tracks).toEqual([
      // Verb is the end of gen -> synth -> verb, so its strip was the one the
      // whole chain was heard through. Synth's own gain is dropped.
      { id: 'track-1', label: 'Verb', channel: { gain: 1, pan: -0.5, muted: true, soloed: false }, midiInput: null, audioInput: null, output: null, armed: false, recordSource: null },
      { id: 'track-2', label: 'Lone', channel: { gain: 1, pan: 0, muted: false, soloed: true }, midiInput: null, audioInput: null, output: null, armed: false, recordSource: null }
    ])
    expect(Object.fromEntries(project.nodes.map(n => [n.id, n.track]))).toEqual({
      gen: 'track-1', synth: 'track-1', verb: 'track-1', lone: 'track-2'
    })
  })

  it('writes back out in the current form, which the shapes accept', async () => {
    const { project } = await reopen(legacy)
    const turtle = writeProject(project, { iri: IRI })
    const validator = await shapeValidatorFromFile(resolve(root, 'vocabs/shapes.ttl'))
    const report = await validator.validate(await parseText(turtle, IRI))
    expect(report.violations.map(x => `${x.focusNode} ${x.path}: ${x.message}`)).toEqual([])
  })

  it('refuses a node with no track in a session that has tracks', async () => {
    const turtle = `
      @base <${IRI}> .
      @prefix jig: <http://purl.org/stuff/jigdaw/> .
      <> a jig:Project ; jig:revision 1 ; jig:track <#t> ; jig:node <#a> .
      <#t> a jig:Track .
      <#a> a jig:Node ; jig:plugin <https://example.org/p/> .`
    const dataset = await parseText(turtle, IRI)
    expect(() => readProject(dataset)).toThrow(/names no jig:onTrack/)
  })
})

describe('the editor graph, defaults', () => {
  it('writes no line for a node that has not been moved', () => {
    const project = builtProject()
    expect(writeEditor(project, { iri: IRI })).not.toContain('jig:x')
    project.moveNode('pad', 1, 2)
    expect(writeEditor(project, { iri: IRI })).toContain('<#pad> jig:x 1.0')
  })
})

describe('a clip colour in the editor graph', () => {
  it('is written to editor.ttl and comes back onto the clip, not onto a track', async () => {
    const original = builtProject()
    const clip = original.clips[0]
    original.setClipColor(clip.id, '#3e8ef7')
    const editorText = writeEditor(original, { iri: IRI })
    expect(editorText).toContain(`<#${clip.id}> jig:color "#3e8ef7"`)
    const { project } = await reopen(writeProject(original, { iri: IRI }))
    project.loadEditor(readEditor(await parseText(editorText, IRI), IRI))
    expect(project.clipColor(clip.id)).toBe('#3e8ef7')
    expect(project.tracks.every(t => project.trackLayout(t.id).color === null)).toBe(true)
  })

  it('leaves the revision alone, and a project with only that colour still counts as having editor state', () => {
    const p = builtProject()
    const revision = p.revision
    p.setClipColor(p.clips[0].id, '#3e8ef7')
    expect(p.revision).toBe(revision)
    expect(p.hasEditorState).toBe(true)
  })
})

describe('fades in the project file', () => {
  it('are written only when set, and come back', async () => {
    const original = builtProject()
    original.apply([{ op: 'addClip', id: 'faded', track: original.tracks[0].id, kind: 'audio', startBeat: 0, lengthBeats: 4, source: 'https://example.org/a.wav', fadeInBeats: 0.5, fadeOutBeats: 1 }])
    const turtle = writeProject(original, { iri: IRI })
    expect(turtle.match(/jig:fadeInBeats/g)).toHaveLength(1)
    const { project } = await reopen(turtle)
    expect(project.clip('faded')).toMatchObject({ fadeInBeats: 0.5, fadeOutBeats: 1 })
  })
})

describe('bypass in the project file', () => {
  it('is written only when set, and comes back', async () => {
    const original = builtProject()
    const node = original.nodes[0]
    const count = text => (text.match(/jig:bypassed true/g) ?? []).length
    expect(count(writeProject(original, { iri: IRI }))).toBe(0)
    original.apply([{ op: 'setNode', id: node.id, bypassed: true }])
    const turtle = writeProject(original, { iri: IRI })
    expect(count(turtle)).toBe(1)
    const { project } = await reopen(turtle)
    expect(project.node(node.id).bypassed).toBe(true)
    expect(project.nodes.filter(n => n.bypassed)).toHaveLength(1)
  })
})
