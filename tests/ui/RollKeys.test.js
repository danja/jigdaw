// tests/ui/RollKeys.test.js
//
// The roll's keys alone, with the roll's state lent as it is by PianoRoll.js. The whole roll is driven in PianoRoll.test.js
// and KeyTable.test.js; these are the cases that depend on the lent state itself.
import { describe, it, expect, beforeEach } from 'vitest'
import { parseHTML } from 'linkedom'
import { attachRollKeys } from '../../src/ui/RollKeys.js'
import { keyOf } from '../../src/ui/RollNotes.js'

let document
let window
beforeEach(() => { ({ document, window } = parseHTML('<!doctype html><body></body>')) })

const n = (startBeat, pitch) => ({ startBeat, pitch, lengthBeats: 1, velocity: 100 })

function rig ({ notes = [n(0, 60), n(1, 64)], chosen = [], preview = null, quantize = null } = {}) {
  const grid = document.createElement('div')
  const clip = { id: 'c', lengthBeats: 8, notes }
  const g = { clip: () => clip, cursor: { pitch: 60, step: 0 }, preview, chosen: new Set(chosen.map(keyOf)) }
  const sent = []
  const said = []
  const calls = []
  attachRollKeys(grid, {
    g,
    stepInput: { active: false, lengthBeats: 1, octave: 4, chord: false },
    snap: p => p,
    onAudition: () => {},
    onClose: () => calls.push('close'),
    send: (next, message) => sent.push({ notes: next, message }),
    remove: () => calls.push('remove'),
    toggle: () => calls.push('toggle'),
    toggleChosen: () => calls.push('toggleChosen'),
    chooseAll: () => calls.push('chooseAll'),
    draw: () => {},
    say: m => said.push(m),
    where: step => `step ${step}`,
    quantize
  })
  const press = (key, init = {}) => {
    const event = Object.assign(new window.Event('keydown', { bubbles: true, cancelable: true }), { key, ...init })
    grid.dispatchEvent(event)
    return event
  }
  return { g, sent, said, calls, press }
}

describe('the roll keys, on lent state', () => {
  it('moves the chosen notes and keeps them chosen under their new names, leaving the rest', () => {
    const r = rig({ chosen: [n(1, 64)] })
    r.press('ArrowUp', { ctrlKey: true })
    expect(r.sent[0].notes).toEqual([n(0, 60), n(1, 65)])
    expect([...r.g.chosen]).toEqual([keyOf(n(1, 65))])
    expect(r.g.cursor).toEqual({ pitch: 61, step: 0 })
  })

  it('leaves Escape to a drag in progress, and lets go of a choice before it closes', () => {
    const dragging = rig({ preview: [], chosen: [n(0, 60)] })
    expect(dragging.press('Escape').defaultPrevented).toBe(false)
    expect(dragging.g.chosen.size).toBe(1)
    const r = rig({ chosen: [n(0, 60)] })
    r.press('Escape')
    expect(r.g.chosen.size).toBe(0)
    expect(r.calls).toEqual([])
    r.press('Escape')
    expect(r.calls).toEqual(['close'])
  })

  it('quantizes on Q only where the roll has the tools to, and lets Q go by otherwise', () => {
    let quantized = 0
    expect(rig().press('q').defaultPrevented).toBe(false)
    rig({ quantize: () => { quantized++ } }).press('q')
    expect(quantized).toBe(1)
  })

  it('says why a split did nothing where there is no note', () => {
    const r = rig({ notes: [] })
    r.press('s')
    expect(r.sent).toEqual([])
    expect(r.said.length).toBe(1)
  })
})
