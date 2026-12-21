// tests/ui/TempoRow.test.js
//
// The lane that says the tempo and the signature where they change. It reads the tempo map the engine plays, so a tempo
// automation lane, when there is one, is what it says.
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { createTempoRow, tempoMarks } from '../../src/ui/TempoRow.js'
import { TimeView } from '../../src/ui/TimeView.js'
import { tempoMap } from '../../src/model/ProjectRules.js'

const base = { beatsPerBar: 4, beatUnit: 4, signaturePoints: [] }

describe('tempoMarks', () => {
  it('says the tempo and the signature at the start, the case every piece has', () => {
    expect(tempoMarks({ ...base, tempoPoints: [{ atBeat: 0, bpm: 120 }] }))
      .toEqual([{ atBeat: 0, text: '120 4/4', spoken: '120 beats per minute, 4 4 time' }])
  })

  it('puts a tempo change and a signature change at the same beat in one entry, and each alone in its own', () => {
    const marks = tempoMarks({
      ...base,
      tempoPoints: [{ atBeat: 0, bpm: 128 }, { atBeat: 32, bpm: 140 }, { atBeat: 64, bpm: 96.5 }],
      signaturePoints: [{ atBeat: 32, beatsPerBar: 7, beatUnit: 8 }, { atBeat: 46, beatsPerBar: 4, beatUnit: 4 }]
    })
    expect(marks.map(m => [m.atBeat, m.text])).toEqual([[0, '128 4/4'], [32, '140 7/8'], [46, '4/4'], [64, '96.5']])
  })

  it('marks a tempo reached by a ramp, which a step does not', () => {
    const marks = tempoMarks({ ...base, tempoPoints: [{ atBeat: 0, bpm: 100, curve: 'linear' }, { atBeat: 16, bpm: 140, curve: 'step' }, { atBeat: 32, bpm: 90 }] })
    expect(marks.map(m => m.text)).toEqual(['100 4/4', '\u2197 140', '90'])
    expect(marks[1].spoken).toBe('rising or falling to 140 beats per minute')
  })
})

describe('the tempo map it is given', () => {
  it('is the tempo automation lane when there is one with points, and the transport\'s points otherwise', () => {
    const transport = { tempoPoints: [{ atBeat: 0, bpm: 120 }] }
    expect(tempoMap({ transport, envelopes: [] })).toEqual([{ atBeat: 0, bpm: 120 }])
    const lane = { target: { kind: 'tempo' }, points: [{ atBeat: 0, value: 90, curve: 'linear' }, { atBeat: 8, value: 150, curve: 'step' }] }
    expect(tempoMap({ transport, envelopes: [lane] })).toEqual([{ atBeat: 0, bpm: 90, curve: 'linear' }, { atBeat: 8, bpm: 150, curve: 'step' }])
    expect(tempoMap({ transport, envelopes: [{ ...lane, points: [] }] })).toEqual([{ atBeat: 0, bpm: 120 }])
  })
})

describe('the tempo lane', () => {
  it('is a list whose entries say their bar and beat, placed by beat', () => {
    const { document } = parseHTML('<html><body></body></html>')
    const view = new TimeView()
    const row = createTempoRow(document, { view, bpb: () => 4 })
    row.draw({ marks: tempoMarks({ ...base, tempoPoints: [{ atBeat: 0, bpm: 120 }, { atBeat: 16, bpm: 140 }] }), width: 900 })
    const items = [...row.element.querySelectorAll('li')]
    expect(row.element.tagName).toBe('UL')
    expect(items.map(i => i.getAttribute('aria-label'))).toEqual(['bar 1 beat 1: 120 beats per minute, 4 4 time', 'bar 5 beat 1: 140 beats per minute'])
    expect(items[1].style.left).toBe(`${16 * view.pixelsPerBeat}px`)
  })
})
