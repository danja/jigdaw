// src/ui/RollEdits.js
//
// The note edits the piano roll's Reaper keys make (docs/key-bindings.md): move notes by a semitone or a grid step
// (Ctrl with the arrows), split a note at the edit cursor (S), duplicate notes after themselves (Ctrl+D). Pure: each
// takes the clip's notes and the ones to change, and returns the new notes, or a refusal saying why, so the roll only
// sends what is returned and speaks what is refused.

const keyOf = note => `${note.startBeat}:${note.pitch}`

/**
 * Move `targets` (notes of `notes`) by `semitones` and `beats`. Refused where a note would leave the 128 pitches or start
 * before the clip. Returns `{ ok, notes, moved }` with the moved notes, or `{ ok: false, message }`.
 */
export function moveNotes (notes, targets, { semitones = 0, beats = 0 }) {
  if (targets.length === 0) return { ok: false, message: 'No note to move: put the cursor on one, or choose some' }
  const keys = new Set(targets.map(keyOf))
  const moved = targets.map(n => ({ ...n, pitch: n.pitch + semitones, startBeat: n.startBeat + beats }))
  if (moved.some(n => n.pitch < 0 || n.pitch > 127)) return { ok: false, message: 'That would take a note outside the range of notes' }
  if (moved.some(n => n.startBeat < 0)) return { ok: false, message: 'That would move a note before the start of the clip' }
  return { ok: true, notes: [...notes.filter(n => !keys.has(keyOf(n))), ...moved], moved }
}

/** Split `note` in two at `beat`, which has to fall inside it and not on its start. */
export function splitNoteAt (notes, note, beat) {
  if (!note) return { ok: false, message: 'No note at the cursor to split' }
  const end = note.startBeat + note.lengthBeats
  if (!(beat > note.startBeat && beat < end)) return { ok: false, message: 'The cursor is on the start of the note: move it into the note to split it there' }
  const first = { ...note, lengthBeats: beat - note.startBeat }
  const second = { ...note, startBeat: beat, lengthBeats: end - beat }
  return { ok: true, notes: [...notes.filter(n => n !== note), first, second], parts: [first, second] }
}

/**
 * Copy `targets` to start where the last of them ends, as Reaper's Duplicate events does, keeping their spacing. Refused
 * where a copy would start at or past `clipLength`, since a note there is not played.
 */
export function duplicateNotes (notes, targets, clipLength) {
  if (targets.length === 0) return { ok: false, message: 'No note to duplicate: put the cursor on one, or choose some' }
  const start = Math.min(...targets.map(n => n.startBeat))
  const end = Math.max(...targets.map(n => n.startBeat + n.lengthBeats))
  const copies = targets.map(n => ({ ...n, startBeat: n.startBeat + (end - start) }))
  if (copies.some(n => n.startBeat >= clipLength)) return { ok: false, message: 'There is no room in the clip after these notes: make the clip longer first' }
  const taken = new Set(notes.map(keyOf))
  const fresh = copies.filter(n => !taken.has(keyOf(n)))
  return { ok: true, notes: [...notes, ...fresh], copies: fresh }
}
