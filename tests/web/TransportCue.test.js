// tests/web/TransportCue.test.js
//
// Stopped, a seek leaves a cue: the playhead is drawn there and Play starts there. The readout and "at the playhead"
// (paste, split, trim, a new marker) must mean the same place; they read beat zero while the line was drawn elsewhere.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createTransport } from '../../web/app/Transport.js'
import { Transport } from '../../src/engine/Transport.js'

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
