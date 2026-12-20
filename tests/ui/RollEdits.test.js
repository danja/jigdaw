// tests/ui/RollEdits.test.js
import { describe, it, expect } from 'vitest'
import { moveNotes, splitNoteAt, duplicateNotes } from '../../src/ui/RollEdits.js'

const n = (startBeat, pitch, lengthBeats = 1) => ({ startBeat, pitch, lengthBeats, velocity: 100 })

describe('moving notes', () => {
  it('moves only the targets, by pitch and by time, and says which they became', () => {
    const notes = [n(0, 60), n(1, 64), n(2, 67)]
    const result = moveNotes(notes, [notes[0], notes[2]], { semitones: 1, beats: 0.25 })
    expect(result.ok).toBe(true)
    expect(result.notes).toEqual([n(1, 64), n(0.25, 61), n(2.25, 68)])
    expect(result.moved).toEqual([n(0.25, 61), n(2.25, 68)])
  })

  it('refuses past the range of notes, before the clip, and with nothing to move, changing nothing', () => {
    expect(moveNotes([n(0, 127)], [n(0, 127)], { semitones: 1 }).message).toMatch(/range of notes/)
    expect(moveNotes([n(0, 0)], [n(0, 0)], { semitones: -1 }).message).toMatch(/range of notes/)
    expect(moveNotes([n(0, 60)], [n(0, 60)], { beats: -0.25 }).message).toMatch(/before the start/)
    expect(moveNotes([n(0, 60)], [], { semitones: 1 }).message).toMatch(/No note to move/)
  })
})

describe('splitting a note', () => {
  it('cuts it in two at the cursor, keeping its pitch and velocity', () => {
    const note = n(1, 60, 2)
    const result = splitNoteAt([n(0, 50), note], note, 2.5)
    expect(result.notes).toEqual([n(0, 50), n(1, 60, 1.5), n(2.5, 60, 0.5)])
  })

  it('refuses on the note\'s start and with no note', () => {
    const note = n(1, 60, 2)
    expect(splitNoteAt([note], note, 1).message).toMatch(/start of the note/)
    expect(splitNoteAt([note], null, 1).message).toMatch(/No note/)
  })
})

describe('duplicating notes', () => {
  it('puts the copies where the last target ends, keeping their spacing, and never doubles a note already there', () => {
    const notes = [n(0, 60), n(1, 64, 2), n(3, 60)]
    const result = duplicateNotes(notes, [notes[0], notes[1]], 16)
    // The two span beats 0 to 3, so each moves 3 later: C4 lands on the C4 already at 3 and is not doubled.
    expect(result.copies).toEqual([n(4, 64, 2)])
    expect(result.notes).toEqual([...notes, n(4, 64, 2)])
  })

  it('refuses where a copy would start past the clip, and with nothing chosen', () => {
    expect(duplicateNotes([n(3, 60)], [n(3, 60)], 4).message).toMatch(/no room/)
    expect(duplicateNotes([], [], 4).message).toMatch(/No note to duplicate/)
  })
})
