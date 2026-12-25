// tests/web/TransportCue.test.js
//
// Stopped, a seek leaves a cue: the playhead is drawn there and Play starts there. The readout and "at the playhead"
// (paste, split, trim, a new marker) must mean the same place; they read beat zero while the line was drawn elsewhere.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createTransport } from '../../web/app/Transport.js'
import { Transport } from '../../src/engine/Transport.js'
import { Project } from '../../src/model/Project.js'

afterEach(() => { vi.useRealTimers() })

function build () {
  const shown = { position: { textContent: '' }, clock: { textContent: '' } }
  const drawn = []
  const timing = new Transport({ tempoPoints: [{ atBeat: 0, bpm: 120 }], sampleRate: 48000, beatsPerBar: 4 })
  const ctx = {
    document: {},
    $: id => shown[id] ?? { setAttribute () {} },
    log () {},
    dispatcher: { transport: () => timing },
    arrangement: { playhead: beat => drawn.push(beat) }
  }
  return { transport: createTransport(ctx), shown, drawn }
}

describe('a seek while stopped', () => {
  it('is where the transport says it is, the first time and after another seek', () => {
    const { transport, drawn } = build()
    expect(transport.position().beat).toBe(0)
    transport.seek(18)
    expect(drawn).toEqual([18])
    expect(transport.position().beat).toBe(18)
    transport.seek(4)
    expect(transport.position().beat).toBe(4)
  })

  it('shows in the readout as its bar and beat', () => {
    vi.useFakeTimers()
    const { transport, shown } = build()
    transport.seek(18)
    transport.positionLoop()
    expect(shown.position.textContent).toBe('5 . 3')
  })
})

describe('play while already playing', () => {
  function playing () {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', () => 0)
    vi.stubGlobal('cancelAnimationFrame', () => {})
    const timing = new Transport({ tempoPoints: [{ atBeat: 0, bpm: 120 }], sampleRate: 48000, beatsPerBar: 4 })
    const project = new Project()
    const audioContext = { state: 'running', currentTime: 10, sampleRate: 48000 }
    const sent = []
    const calls = { loudness: 0 }
    const dispatcher = { project, transport: () => timing, sendTransport: (frames, { playedFrom }) => sent.push(playedFrom), sendEvents () {} }
    const ctx = {
      document: {}, $: () => ({ setAttribute () {} }), log () {}, dispatcher, audioContext,
      hostConfig: { schedulerLookaheadMs: 100, schedulerTickMs: 25 },
      runtime: { ensureRunning: async () => dispatcher },
      engine: { context: audioContext, nodes: () => [], post () {}, inputTrackIds: () => ['none'] },
      clipPlayer: { stopAll () {}, load: async () => {}, failure: () => null },
      metering: { resetLoudness: () => { calls.loudness++ } },
      arrangement: { playhead () {} }, rack: { draw () {} },
      record: { isRecording: () => false }, midiRecord: { isRecording: () => false }
    }
    return { ctx, audioContext, sent, calls, transport: createTransport(ctx) }
  }
  afterEach(() => vi.unstubAllGlobals())

  it('moves to fromBeat, and starts what is heard and its loudness again from there', async () => {
    const { transport, audioContext, sent, calls } = playing()
    await transport.play({ fromBeat: 4 })
    audioContext.currentTime = 13
    expect(transport.position().beat).toBe(10)
    await transport.play({ fromBeat: 64 })
    expect(transport.position().beat).toBe(64)
    expect(transport.playingSince()).toBe(13)
    expect(sent.at(-1)).toBe(32)
    expect(calls.loudness).toBe(2)
  })

  it('plays on when no beat is asked for', async () => {
    const { transport, audioContext, calls } = playing()
    await transport.play({ fromBeat: 4 })
    audioContext.currentTime = 13
    await transport.play()
    expect(transport.position().beat).toBe(10)
    expect(calls.loudness).toBe(1)
  })

  it('refuses a beat that is not one, and any move while a take is recorded, and plays on', async () => {
    const { ctx, transport, audioContext } = playing()
    await transport.play({ fromBeat: 4 })
    audioContext.currentTime = 13
    await expect(transport.play({ fromBeat: -1 })).rejects.toThrow(/at or after zero/)
    for (const which of ['record', 'midiRecord']) {
      ctx[which].isRecording = () => true
      await expect(transport.play({ fromBeat: 64 }), which).rejects.toThrow(/take is being recorded/)
      ctx[which].isRecording = () => false
    }
    expect(transport.position().beat).toBe(10)
  })
})
