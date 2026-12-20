// src/ui/RollKeys.js
//
// The piano roll's keys, on its grid: moving the cursor, editing the note at it or the chosen notes, and step input. The keys
// are Reaper's MIDI editor's where it has one (docs/key-bindings.md), and every one is listed in KeyTable.js. The roll keeps
// the clip, the cursor and the choice; they are lent here as `g`, as to RollPointer.js, with the roll's own functions for
// drawing, speaking, sending and removing.
//
//   g.clip()                     the open clip
//   g.cursor, g.preview          the roll's cursor `{ pitch, step }`, and the drag being drawn (Escape leaves a drag alone)
//   g.chosen                     the Set of note keys chosen, changed in place or replaced
//   stepInput                    RollStep.js: whether it is on, its length, octave and chord switch
//   quantize                     a function that quantizes as the roll's own button does, or null where the roll has no tools
//
// Returns `{ enterStep, stepRest, stepBack }`, which the step input's own buttons call.
import { STEP_KEYS, pitchFor } from './RollStep.js'
import { STEPS_PER_BEAT, spokenName, keyOf, beats, noteAt } from './RollNotes.js'
import { moveNotes, splitNoteAt, duplicateNotes } from './RollEdits.js'

const beatOf = step => step / STEPS_PER_BEAT

export function attachRollKeys (grid, { g, stepInput, snap, onAudition, onClose, send, remove, toggle, toggleChosen, chooseAll, draw, say, where, quantize }) {
  const stepSteps = () => Math.max(1, Math.round(stepInput.lengthBeats * STEPS_PER_BEAT))
  const here = () => noteAt(g.clip().notes, g.cursor.pitch, beatOf(g.cursor.step))
  const nothingHere = () => say(`No note at ${spokenName(g.cursor.pitch)}, ${where(g.cursor.step)}`)

  /** A note of the step length at the cursor, then on to the next step unless `advance` is false (a chord). */
  function enterStep (pitch, { advance = true } = {}) {
    if (!(pitch >= 0 && pitch <= 127)) { say(`${pitch} is outside the range of notes`); return }
    const clip = g.clip()
    const startBeat = beatOf(g.cursor.step)
    const note = { startBeat, lengthBeats: stepInput.lengthBeats, pitch: snap(pitch), velocity: 100 }
    // Entering the same note again at the same place replaces it rather than doubling it.
    const rest = clip.notes.filter(n => !(n.startBeat === startBeat && n.pitch === note.pitch))
    onAudition(note.pitch, note.velocity)
    const at = g.cursor.step
    g.cursor = { pitch: note.pitch, step: g.cursor.step + (advance ? stepSteps() : 0) }
    send([...rest, note], `Entered ${spokenName(note.pitch)} at ${where(at)}, ${beats(note.lengthBeats)}${advance ? '' : ', staying for a chord'}`)
  }

  function stepRest () {
    g.cursor = { ...g.cursor, step: g.cursor.step + stepSteps() }
    draw()
    say(`Rest, now at ${where(g.cursor.step)}`)
  }

  /** Back one step, and clear the notes that start where it lands. */
  function stepBack () {
    const clip = g.clip()
    const to = Math.max(0, g.cursor.step - stepSteps())
    const startBeat = beatOf(to)
    g.cursor = { ...g.cursor, step: to }
    const kept = clip.notes.filter(n => n.startBeat !== startBeat)
    if (kept.length === clip.notes.length) { draw(); say(`Back at ${where(to)}`); return }
    const cleared = clip.notes.length - kept.length
    send(kept, `Back at ${where(to)}, cleared ${cleared} note${cleared === 1 ? '' : 's'}`)
  }

  /** The keys of step input; true when the key was one of them. */
  function stepKey (event) {
    const { key } = event
    const semitone = STEP_KEYS[key.toLowerCase()]
    if (semitone !== undefined && key.length === 1) {
      event.preventDefault()
      enterStep(pitchFor(stepInput.octave, semitone), { advance: !(event.shiftKey || stepInput.chord) })
    } else if (key === 'z' || key === 'Z' || key === 'x' || key === 'X') {
      event.preventDefault()
      stepInput.setOctave(stepInput.octave + (key.toLowerCase() === 'x' ? 1 : -1))
      say(`Octave ${stepInput.octave}`)
    } else if (key === ' ') { event.preventDefault(); stepRest() }
    else if (key === 'Backspace') { event.preventDefault(); stepBack() }
    else return false
    return true
  }

  function adjust (change, message) {
    const note = here()
    if (!note) { nothingHere(); return }
    const next = change(note)
    if (!next) return
    send(g.clip().notes.map(n => (n === note ? next : n)), message(next))
  }

  /** The notes a key edits: the chosen ones, or else the one under the cursor, as Reaper edits the selected events. */
  function targets () {
    if (g.chosen.size > 0) return g.clip().notes.filter(n => g.chosen.has(keyOf(n)))
    const note = here()
    return note ? [note] : []
  }

  /** Send an edit from RollEdits.js, or say why not. `after(result)` keeps the choice and the cursor with the notes. */
  function apply (result, message, after = () => {}) {
    if (!result.ok) { say(result.message); return }
    after(result)
    send(result.notes, message)
  }

  /** Ctrl with an arrow: the notes a semitone or a step, the cursor and the choice going with them. */
  function moveTargets (semitones, stepsBy) {
    const wasChosen = g.chosen.size > 0
    apply(moveNotes(g.clip().notes, targets(), { semitones, beats: stepsBy / STEPS_PER_BEAT }),
      `${semitones > 0 ? 'Up a semitone' : semitones < 0 ? 'Down a semitone' : stepsBy > 0 ? 'Later by a step' : 'Earlier by a step'}`,
      ({ moved }) => {
        if (wasChosen) g.chosen = new Set(moved.map(keyOf))
        g.cursor = { pitch: g.cursor.pitch + semitones, step: g.cursor.step + stepsBy }
      })
  }

  grid.addEventListener('keydown', event => {
    const clip = g.clip()
    if (!clip) return
    const move = (pitch, step) => { event.preventDefault(); g.cursor = { pitch: g.cursor.pitch + pitch, step: g.cursor.step + step }; draw() }
    const { key, shiftKey, altKey } = event
    const ctrl = event.ctrlKey || event.metaKey
    if (stepInput.active && !ctrl && !altKey && stepKey(event)) return
    // Reaper's MIDI editor (docs/key-bindings.md): Ctrl with the arrows moves the notes, Ctrl+D duplicates them, S splits,
    // I inserts, Q quantizes. Space is left to the transport.
    if (ctrl && !altKey && !shiftKey && (key === 'ArrowUp' || key === 'ArrowDown')) { event.preventDefault(); moveTargets(key === 'ArrowUp' ? 1 : -1, 0); return }
    if (ctrl && !altKey && !shiftKey && (key === 'ArrowLeft' || key === 'ArrowRight')) { event.preventDefault(); moveTargets(0, key === 'ArrowRight' ? 1 : -1); return }
    if (ctrl && !altKey && !shiftKey && key.toLowerCase() === 'd') {
      event.preventDefault()
      const wasChosen = g.chosen.size > 0
      apply(duplicateNotes(clip.notes, targets(), clip.lengthBeats), 'Duplicated after themselves', ({ copies }) => { if (wasChosen) g.chosen = new Set(copies.map(keyOf)) })
      return
    }
    if (ctrl && !altKey && key === ' ') {
      event.preventDefault()
      const note = here()
      if (note) toggleChosen(note)
      else nothingHere()
      return
    }
    if (altKey && shiftKey && !ctrl && (key === 'ArrowUp' || key === 'ArrowDown')) { move(key === 'ArrowUp' ? 12 : -12, 0); return }
    if (shiftKey && !altKey && !ctrl && (key === 'ArrowUp' || key === 'ArrowDown')) { move(key === 'ArrowUp' ? 1 : -1, 0); return }
    if (!ctrl && !altKey && (key === 'i' || key === 'I')) {
      event.preventDefault()
      if (here()) say(`There is already a note at ${spokenName(g.cursor.pitch)}, ${where(g.cursor.step)}`)
      else toggle()
      return
    }
    if (!ctrl && !altKey && !shiftKey && (key === 'q' || key === 'Q') && quantize) {
      event.preventDefault()
      quantize()
      return
    }
    if (ctrl && !altKey && !shiftKey && (key === 'a' || key === 'A')) { event.preventDefault(); chooseAll(); return }
    if (ctrl || (altKey && key !== 'ArrowUp' && key !== 'ArrowDown')) return
    if (altKey && (key === 'ArrowUp' || key === 'ArrowDown')) {
      event.preventDefault()
      const by = key === 'ArrowUp' ? 10 : -10
      adjust(n => {
        const velocity = Math.max(1, Math.min(127, n.velocity + by))
        return velocity === n.velocity ? null : { ...n, velocity }
      }, n => `Velocity ${n.velocity}`)
    } else if (shiftKey && (key === 'ArrowLeft' || key === 'ArrowRight')) {
      event.preventDefault()
      const by = (key === 'ArrowRight' ? 1 : -1) / STEPS_PER_BEAT
      adjust(n => {
        const lengthBeats = n.lengthBeats + by
        return lengthBeats <= 0 ? null : { ...n, lengthBeats }
      }, n => `Length ${beats(n.lengthBeats)}`)
    } else if (key === 'ArrowUp') move(1, 0)
    else if (key === 'ArrowDown') move(-1, 0)
    else if (key === 'ArrowLeft') move(0, -1)
    else if (key === 'ArrowRight') move(0, 1)
    else if (key === 'PageUp') move(12, 0)
    else if (key === 'PageDown') move(-12, 0)
    else if (key === 'Home') move(0, -g.cursor.step)
    // The clip's own last step; the arrows reach the bar past it.
    else if (key === 'End') move(0, Math.round(clip.lengthBeats * STEPS_PER_BEAT) - 1 - g.cursor.step)
    else if (key === 'Enter') { event.preventDefault(); toggle() }
    // A drag in progress is not closed under the pointer; Escape then leaves the drag to its own release.
    else if (key === 'Escape' && g.preview === null) {
      event.preventDefault()
      if (g.chosen.size > 0) { g.chosen = new Set(); draw(); say('No notes chosen') } else onClose()
    } else if (key === 's' || key === 'S') {
      event.preventDefault()
      apply(splitNoteAt(clip.notes, here(), beatOf(g.cursor.step)), `Split at ${where(g.cursor.step)}`)
    } else if (key === 'Delete' || key === 'Backspace') {
      event.preventDefault()
      if (g.chosen.size > 0) {
        const count = g.chosen.size
        const kept = clip.notes.filter(n => !g.chosen.has(keyOf(n)))
        g.chosen = new Set()
        send(kept, `Deleted ${count} chosen note${count === 1 ? '' : 's'}`)
        return
      }
      const note = here()
      if (note) remove(note)
      else nothingHere()
    }
  })

  return { enterStep, stepRest, stepBack }
}
