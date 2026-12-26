// tests/ops/AreaAutomation.test.js
//
// The value at every moment, before and after: a copied stretch sounds the same somewhere else, and everything outside it sounds as it did.
import { describe, it, expect } from 'vitest'
import { Project } from '../../src/model/Project.js'
import { Transport } from '../../src/engine/Transport.js'
import { valueAtSeconds } from '../../src/engine/Automation.js'
import { closeAutomation, copyAutomation, pasteAutomation } from '../../src/ops/AreaAutomation.js'

const p = (atBeat, value, curve = 'linear') => ({ atBeat, value, curve })
const SHAPES = {
  lines: [p(2, 0), p(6, 1), p(9, 0.25), p(20, 0.75)],
  steps: [p(0, 0.1, 'step'), p(4, 0.9, 'step'), p(8, 0.3, 'step'), p(13, 0.6, 'step')],
  curves: [p(1, 0, 'smooth'), p(9, 1, 'smooth'), p(15, 0.2, 'step'), p(18, 0.8)],
  one: [p(7, 0.4)],
  flat: [p(3, 0.5), p(12, 0.5)]
}
function build (points) {
  const project = new Project()
  project.apply([
    { op: 'addTrack', id: 't' }, { op: 'addTrack', id: 'u' }, { op: 'addNode', id: 'n', pluginIri: 'https://s.test/p', track: 't' }, { op: 'addNode', id: 'o', pluginIri: 'https://s.test/p', track: 'u' },
    { op: 'addEnvelope', id: 'e', target: { node: 'n', symbol: 'cutoff' }, points }, { op: 'addEnvelope', id: 'other', target: { node: 'o', symbol: 'cutoff' }, points },
    { op: 'addEnvelope', id: 'master', target: { kind: 'masterGain' }, points }
  ])
  return { project, transport: Transport.fromProject(project, 48000) }
}
const valuesOf = (points, transport) => beat => valueAtSeconds(points.map(x => ({ ...x, t: transport.secondsAtBeat(x.atBeat) })), transport.secondsAtBeat(beat))
const AREAS = [[0, 4], [4, 8], [3, 5], [6, 9], [2, 20], [5, 14.5], [10, 12], [21, 24], [0, 1]]
const cases = Object.entries(SHAPES).flatMap(([name, points]) => AREAS.map(([from, to]) => ({ name, points, from, to })))
// Beside the grid, so that no sample falls in the half millisecond in which a value jumps. A curve cut in pieces is within a hundredth.
const BEATS = Array.from({ length: 240 }, (_, i) => i / 8 + 0.03)

describe('automation that goes with a razor area', () => {
  it.each(cases)('is the same in its new place, and unchanged around it: $name, $from to $to', ({ points, from, to }) => {
    for (const startBeat of [0, 1.5, 5, 10, 26]) {
      const { project, transport } = build(points)
      const was = valuesOf(project.envelopes.find(e => e.id === 'e').points, transport)
      const area = { fromBeat: from, toBeat: to, trackIds: ['t'] }
      project.apply(pasteAutomation(project, copyAutomation(project, area, { transport }), { startBeat }, { transport }))
      const [e, other, master] = project.envelopes
      const is = valuesOf(e.points, transport)
      for (const beat of BEATS) {
        const inside = beat >= startBeat && beat < startBeat + to - from
        expect(Math.abs(is(beat) - was(inside ? beat - startBeat + from : beat)), `at ${beat} with the stretch at ${startBeat}`).toBeLessThan(0.006)
      }
      expect([other.points, master.points]).toEqual([points, points])
    }
  })

  it.each(cases)('closes with the clips: $name, $from to $to', ({ points, from, to }) => {
    const { project, transport } = build(points)
    const was = valuesOf(points, transport)
    project.apply(closeAutomation(project, { fromBeat: from, toBeat: to, trackIds: ['t'] }, { transport }))
    const [e, other] = project.envelopes
    const is = valuesOf(e.points, transport)
    for (const beat of BEATS) expect(Math.abs(is(beat) - was(beat < from ? beat : beat + to - from)), `at ${beat}`).toBeLessThan(0.006)
    expect(other.points).toEqual(points)
  })

  it('adds no point that changes nothing', () => {
    const { project, transport } = build(SHAPES.lines)
    const area = { fromBeat: 6, toBeat: 9, trackIds: ['t'] }
    // Put back where it came from, and taken from where the value rests.
    expect(pasteAutomation(project, copyAutomation(project, area, { transport }), { startBeat: 6 }, { transport })).toEqual([])
    expect(closeAutomation(project, { fromBeat: 21, toBeat: 24, trackIds: ['t'] }, { transport })).toEqual([])
    // Before the first point the envelope only moves.
    expect(closeAutomation(project, { fromBeat: 0.5, toBeat: 1.5, trackIds: ['t'] }, { transport })[0].points).toEqual(SHAPES.lines.map(x => ({ ...x, atBeat: x.atBeat - 1 })))
    const flat = build(SHAPES.flat)
    const copied = copyAutomation(flat.project, area, { transport })
    expect(pasteAutomation(flat.project, copied, { startBeat: 5 }, { transport })).toEqual([])
  })

  it('leaves out an envelope that has gone, and a track that it does not go to', () => {
    const { project, transport } = build(SHAPES.lines)
    const copied = copyAutomation(project, { fromBeat: 2, toBeat: 4, trackIds: ['t', 'u'] }, { transport })
    expect(copied.envelopes.map(e => e.track)).toEqual(['t', 'u'])
    expect(pasteAutomation(project, copied, { startBeat: 12, goes: track => track === 'u' }, { transport }).map(c => c.id)).toEqual(['other'])
    project.apply([{ op: 'removeEnvelope', id: 'e' }])
    expect(pasteAutomation(project, copied, { startBeat: 12 }, { transport }).map(c => c.id)).toEqual(['other'])
  })
})
