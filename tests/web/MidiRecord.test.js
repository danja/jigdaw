// tests/web/MidiRecord.test.js
//
// What the Rec MIDI button does: when a take runs, which messages it keeps and for which track, and what it hands the
// dispatcher. How messages become notes is tested in tests/model/MidiTake.test.js.
import { describe, it, expect, beforeEach } from 'vitest'
import { parseHTML } from 'linkedom'
import { createMidiRecord } from '../../web/app/MidiRecord.js'
import { Project } from '../../src/model/Project.js'
import { Transport } from '../../src/engine/Transport.js'

let document
beforeEach(() => {
  ({ document } = parseHTML('<!doctype html><body><button id="record-midi" aria-pressed="false">Rec MIDI</button><button id="record-overdub" aria-pressed="false">Overdub</button></body>'))
})

function setup ({ instruments = true, playing = false } = {}) {
  const project = new Project()
  project.apply([
    { op: 'addTrack', label: 'Keys' },
    { op: 'addNode', id: 'synth', track: 'track-1', pluginIri: 'https://example.org/p/' },
    ...(instruments ? [{ op: 'setTrack', id: 'track-1', midiInput: 'synth' }] : []),
    { op: 'addNode', id: 'other', track: 'track-1', pluginIri: 'https://example.org/q/' }
  ])
  const logs = []
  const applied = []
  let beat = 0
  let isPlaying = playing
  const ctx = {
    document,
    $: id => document.getElementById(id),
    log: (...a) => logs.push(a),
    runtime: { ensureRunning: async () => {} },
    dispatcher: { project, apply: changes => { applied.push(changes); return project.apply(changes) && { ok: true } } },
    // The real transport, so a take while looping sees the wrapped beat and the pass a page would. `at(b)` is how far into
    // the play it is, as a beat had the loop not come round; at one frame a second, elapsed frames are seconds.
    transport: {
      playing: () => isPlaying,
      play: async () => { isPlaying = true },
      untilStart: async () => {},
      position: () => {
        const t = Transport.fromProject(project, 1)
        return t.positionAtElapsed(t.secondsAtBeat(beat), { startBeat: 0, playedFrom: 0 })
      }
    }
  }
  return { ctx, project, logs, applied, record: createMidiRecord(ctx), at: b => { beat = b } }
}
const button = () => document.getElementById('record-midi')

describe('the MIDI take', () => {
  it('keeps what is sent to the plugin a track plays into, and makes a clip from where it began', async () => {
    const { record, at, project, logs, applied } = setup()
    at(4)
    await record.toggle()
    expect(button().getAttribute('aria-pressed')).toBe('true')
    at(4.5); record.capture('synth', [0x90, 60, 100])
    at(5.5); record.capture('synth', [0x80, 60, 0])
    at(8)
    await record.toggle()
    expect(button().getAttribute('aria-pressed')).toBe('false')
    expect(applied).toHaveLength(1)
    const [clip] = project.clips
    expect([clip.track, clip.startBeat, clip.lengthBeats]).toEqual(['track-1', 4, 4])
    expect(clip.notes).toEqual([{ startBeat: 0.5, lengthBeats: 1, pitch: 60, velocity: 100 }])
    expect(logs.at(-1)).toEqual(['kept 1 note and 0 controller events on 1 track from beat 4.00', 'ok'])
  })

  it('starts the transport if it is stopped, and leaves it alone if it is already playing', async () => {
    const stopped = setup()
    await stopped.record.toggle()
    expect(stopped.ctx.transport.playing()).toBe(true)
    const running = setup({ playing: true })
    let played = 0
    running.ctx.transport.play = async () => { played++ }
    await running.record.toggle()
    expect(played).toBe(0)
  })

  it('ignores messages sent while no take is running, and to a plugin no track plays into', async () => {
    const { record, project, applied } = setup()
    record.capture('synth', [0x90, 60, 100])
    await record.toggle()
    record.capture('other', [0x90, 62, 100])
    record.capture('nowhere', [0x90, 64, 100])
    await record.toggle()
    expect(applied).toEqual([])
    expect(project.clips).toEqual([])
  })

  it('says so, and keeps no clip, when nothing was played', async () => {
    const { record, logs, applied } = setup()
    await record.toggle()
    await record.toggle()
    expect(applied).toEqual([])
    expect(logs.at(-1)).toEqual(['no MIDI was played, so no clip was kept', 'info'])
  })

  it('will not start with no instrument to play, saying why', async () => {
    const { record, logs } = setup({ instruments: false })
    await record.toggle()
    expect(record.isRecording()).toBe(false)
    expect(button().getAttribute('aria-pressed')).toBe('false')
    expect(logs.at(-1)[1]).toBe('error')
    expect(logs.at(-1)[0]).toMatch(/no track has an instrument/)
  })

  it('can be finished from Stop when idle, with nothing happening', async () => {
    const { record, applied } = setup()
    await record.finishTake()
    expect(applied).toEqual([])
  })

  it('keeps the wheel and controllers as events, and is one edit', async () => {
    const { record, at, project, applied } = setup()
    await record.toggle()
    at(1); record.capture('synth', [0xe0, 0x00, 0x60]); record.capture('synth', [0xb0, 1, 90])
    at(2)
    await record.toggle()
    expect(applied).toHaveLength(1)
    expect(project.clips[0].controllers).toEqual([{ atBeat: 1, controller: 1, value: 90 }, { atBeat: 1, controller: 'pitchBend', value: 4096 }])
  })
})

describe('a take while looping, and overdub', () => {
  it('keeps every pass round the loop in one clip over it, a silent pass included', async () => {
    const { record, at, project, logs } = setup()
    project.apply([{ op: 'setTransport', loopEnabled: true, loopStart: 0, loopEnd: 4 }])
    at(1)
    await record.toggle()
    at(2); record.capture('synth', [0x90, 60, 100])
    at(3); record.capture('synth', [0x80, 60, 0])
    // The second pass is silent; on the third, beat 1.5 of the loop.
    at(9.5); record.capture('synth', [0x90, 62, 100])
    at(10); record.capture('synth', [0x80, 62, 0])
    at(11)
    await record.toggle()
    expect(project.clips).toHaveLength(1)
    const [clip] = project.clips
    expect([clip.startBeat, clip.lengthBeats]).toEqual([0, 4])
    expect(clip.notes.map(n => [n.startBeat, n.lengthBeats, n.pitch])).toEqual([[1.5, 0.5, 62], [2, 1, 60]])
    expect(logs.at(-1)[0]).toMatch(/3 passes round the loop in one clip/)
  })

  it('pairs a note held across the loop end, and folds a take whose passes after the first were all silent', async () => {
    const { record, at, project } = setup()
    project.apply([{ op: 'setTransport', loopEnabled: true, loopStart: 0, loopEnd: 4 }])
    at(1)
    await record.toggle()
    // Struck at 3.5 and let go half a beat into the next pass: held for a beat, and cut at the loop end.
    at(3.5); record.capture('synth', [0x90, 60, 100])
    at(4.5); record.capture('synth', [0x80, 60, 0])
    at(10)
    await record.toggle()
    const [clip] = project.clips
    expect([clip.startBeat, clip.lengthBeats]).toEqual([0, 4])
    expect(clip.notes.map(n => [n.startBeat, n.lengthBeats])).toEqual([[3.5, 0.5]])
    project.apply([{ op: 'removeClip', id: clip.id }])
    at(1)
    await record.toggle()
    at(2); record.capture('synth', [0x90, 62, 100])
    at(2.5); record.capture('synth', [0x80, 62, 0])
    at(9)
    await record.toggle()
    expect([project.clips[0].startBeat, project.clips[0].lengthBeats]).toEqual([0, 4])
  })

  it('writes the take into the clip it meets with Overdub pressed, and on top of it without', async () => {
    const { record, at, project, logs } = setup()
    project.apply([{ op: 'addClip', id: 'old', track: 'track-1', kind: 'midi', startBeat: 0, lengthBeats: 8, notes: [{ startBeat: 0, lengthBeats: 1, pitch: 48, velocity: 90 }] }])
    const play = async () => {
      at(2); await record.toggle()
      at(3); record.capture('synth', [0x90, 60, 100])
      at(4); record.capture('synth', [0x80, 60, 0])
      at(5); await record.toggle()
    }
    await play()
    expect(project.clips).toHaveLength(2)
    project.apply([{ op: 'removeClip', id: project.clips[1].id }])
    record.toggleOverdub()
    expect(document.getElementById('record-overdub').getAttribute('aria-pressed')).toBe('true')
    expect(record.overdub()).toBe(true)
    await play()
    expect(project.clips).toHaveLength(1)
    expect(project.clip('old').notes.map(n => [n.startBeat, n.pitch])).toEqual([[0, 48], [3, 60]])
    expect(logs.at(-1)[0]).toMatch(/into the clip it met/)
  })
})

describe('the places a person plays from', () => {
  // A note played live is sent to a plugin from two places. A third that forgot to tell Rec MIDI would play and not be kept,
  // and nothing else would notice.
  it('each tell Rec MIDI what they send', async () => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const root = resolve(import.meta.dirname, '../..')
    for (const file of ['web/app/MidiIn.js', 'web/app/RackSlot.js']) {
      expect(readFileSync(resolve(root, file), 'utf8'), file).toContain('ctx.midiRecord.capture(')
    }
  })
})
