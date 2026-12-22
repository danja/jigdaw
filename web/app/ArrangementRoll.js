// web/app/ArrangementRoll.js
import { createPianoRoll } from '../../src/ui/PianoRoll.js'
import { describeNoteTransform } from '../../src/model/NoteTransform.js'
import { describeEuclidean } from '../../src/model/Euclidean.js'

export function createArrangementRoll (ctx, edit) {
  const { document, log } = ctx

  /**
   * Sound a note through the open clip's track, as it is placed or chosen: a
   * quarter of a second, at the stream position the clock has reached. Into
   * the track's MIDI input, where the clip itself plays, and into nothing on a
   * track without one, which is also what the clip would do.
   */
  function audition (pitch, velocity) {
    const { dispatcher, engine } = ctx
    const clip = dispatcher?.project.clip(pianoRoll.clipId)
    const nodeId = clip && dispatcher.project.track(clip.track)?.midiInput
    if (!nodeId || !engine) return
    const { currentTime, sampleRate } = engine.context
    const frame = Math.round(currentTime * sampleRate)
    dispatcher.sendEvents(nodeId, [
      { frame, bytes: Uint8Array.from([0x90, pitch, velocity]) },
      { frame: frame + Math.round(0.25 * sampleRate), bytes: Uint8Array.from([0x80, pitch, 0]) }
    ])
  }

  const pianoRoll = createPianoRoll(document, {
    // A note drawn past the clip's end brings the clip's new length with it,
    // and both go as one edit, so one undo takes back both.
    onChange: (id, notes, { lengthBeats } = {}) => edit([
      ...(lengthBeats === undefined ? [] : [{ op: 'setClip', id, lengthBeats }]),
      { op: 'setClipNotes', id, notes }
    ]),
    onAudition: audition,
    // The events of a clip replace as one edit, like its notes.
    onControllers: (id, controllers) => edit([{ op: 'setClipControllers', id, controllers }]),
    onLoop: (id, loopBeats) => edit([{ op: 'setClip', id, loopBeats }]),
    onTransform: (name, options, { indices = null } = {}) => {
      let changes
      try { changes = describeNoteTransform(ctx.dispatcher.project, pianoRoll.clipId, name, options, { indices }) } catch (error) { log(error.message, 'error'); return error.message }
      const result = edit(changes)
      return result.ok ? undefined : result.message
    },
    // A rhythm laid into the open clip: one edit, so one undo. Returns the reason if it was refused.
    onEuclid: (id, options) => {
      let changes
      try { changes = describeEuclidean(ctx.dispatcher.project, id, options) } catch (error) { return error.message }
      const result = edit(changes)
      return result.ok ? undefined : result.message
    },
    onClose: () => {
      const id = pianoRoll.clipId
      pianoRoll.hide()
      ctx.selection.clear()
      ctx.dock.update()
      document.getElementById(`clip-${id}`)?.focus()
    }
  })

  /** A clip's notes, in the piano roll, for a person to edit. */
  function showInRoll (id) {
    const { project } = ctx.dispatcher
    const clip = project.clip(id)
    if (!clip || clip.kind !== 'midi') return
    const track = project.tracks.find(t => t.id === clip.track)
    pianoRoll.show(clip, { beatsPerBar: project.transport.beatsPerBar, label: ctx.rack.trackLabel(track, project.tracks.indexOf(track)) })
    // The dock sits below the timeline, off screen on a short window, so opening the roll looked like nothing happened.
    pianoRoll.element.scrollIntoView?.({ block: 'nearest' })
  }

  return { pianoRoll, showInRoll }
}
