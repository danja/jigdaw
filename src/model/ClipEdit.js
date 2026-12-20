// src/model/ClipEdit.js
//
// Clip editing as changesets over the existing Ops: split and duplicate are
// composites of setClip, addClip and setClipNotes, so undo takes back the whole
// gesture and the dispatcher stays the only path. Pure: they read the project
// and return the changes, or throw an Error saying why not.
//
// A looped MIDI clip (ClipLoop.js) is cut by what it plays: splitting it, or trimming its start, writes the repeats
// into the notes and clears the loop, since the pieces no longer start where the pattern does.
import { playedContent } from './ClipLoop.js'

/**
 * Controller and pitch bend events cut at `at` (a beat inside the clip). A controller holds its value until it changes, so the
 * second half starts with the value each controller had at the cut, at its beat zero, unless it has an event of its own there:
 * a bend held up at the cut must still be up in the second half.
 */
function partitionControllers (events, at) {
  const left = []
  const right = []
  const held = new Map()
  for (const e of events) {
    if (e.atBeat < at) { left.push({ ...e }); held.set(e.controller, e.value) } else right.push({ ...e, atBeat: e.atBeat - at })
  }
  for (const [controller, value] of held) {
    if (!right.some(e => e.controller === controller && e.atBeat === 0)) right.push({ atBeat: 0, controller, value })
  }
  return { left, right }
}

/** Notes inside a clip are placed from the clip's own start. */
function partition (notes, at) {
  const left = []
  const right = []
  for (const note of notes) {
    const end = note.startBeat + note.lengthBeats
    if (end <= at) left.push({ ...note })
    else if (note.startBeat >= at) right.push({ ...note, startBeat: note.startBeat - at })
    else {
      // A note across the cut is two notes, so neither half loses its sound.
      left.push({ ...note, lengthBeats: at - note.startBeat })
      right.push({ ...note, startBeat: 0, lengthBeats: end - at })
    }
  }
  return { left, right }
}

/**
 * Cut a clip in two at a beat inside it. `transport` (secondsAtBeat) is needed
 * for an audio clip, whose second half starts further into the same file.
 * The first half keeps the clip's id, so a selection on it stays valid.
 */
export function splitClip (project, id, atBeat, { transport = null, newId = project.nextId('clip') } = {}) {
  const clip = project.clip(id)
  if (!clip) throw new Error(`no such clip: ${id}`)
  if (!(atBeat > clip.startBeat && atBeat < clip.startBeat + clip.lengthBeats)) {
    throw new Error('the cut must fall inside the clip')
  }
  const first = atBeat - clip.startBeat
  const second = clip.lengthBeats - first
  if (clip.kind === 'midi') {
    const played = playedContent(clip)
    const { left, right } = partition(played.notes, first)
    const events = partitionControllers(played.controllers, first)
    return [
      { op: 'setClip', id, lengthBeats: first, ...(clip.loopBeats ? { loopBeats: null } : {}) },
      { op: 'setClipNotes', id, notes: left },
      ...(played.controllers.length ? [{ op: 'setClipControllers', id, controllers: events.left }] : []),
      { op: 'addClip', id: newId, track: clip.track, kind: 'midi', startBeat: atBeat, lengthBeats: second, muted: clip.muted, ...(clip.label ? { label: clip.label } : {}), notes: right, controllers: events.right }
    ]
  }
  if (!transport) throw new Error('splitting an audio clip needs the transport, to turn beats into seconds')
  const offsetSeconds = clip.offsetSeconds + (transport.secondsAtBeat(atBeat) - transport.secondsAtBeat(clip.startBeat))
  // The cut ends the first half's sound and starts the second's, so the fade in stays with the
  // first half and the fade out goes with the second.
  return [
    { op: 'setClip', id, lengthBeats: first, fadeOutBeats: 0 },
    { op: 'addClip', id: newId, track: clip.track, kind: 'audio', startBeat: atBeat, lengthBeats: second, muted: clip.muted, ...(clip.label ? { label: clip.label } : {}), source: clip.source, offsetSeconds, fadeOutBeats: clip.fadeOutBeats }
  ]
}

/** A copy of a clip, by default straight after it on the same track. The project mints its id, so several can be made at once. */
export function duplicateClip (project, id, { track, startBeat } = {}) {
  const clip = project.clip(id)
  if (!clip) throw new Error(`no such clip: ${id}`)
  const at = startBeat ?? clip.startBeat + clip.lengthBeats
  const where = track ?? clip.track
  return [clip.kind === 'midi'
    ? { op: 'addClip', track: where, kind: 'midi', startBeat: at, lengthBeats: clip.lengthBeats, muted: clip.muted, ...(clip.label ? { label: clip.label } : {}), notes: clip.notes.map(n => ({ ...n })), controllers: (clip.controllers ?? []).map(e => ({ ...e })), ...(clip.loopBeats ? { loopBeats: clip.loopBeats } : {}) }
    : { op: 'addClip', track: where, kind: 'audio', startBeat: at, lengthBeats: clip.lengthBeats, muted: clip.muted, ...(clip.label ? { label: clip.label } : {}), source: clip.source, offsetSeconds: clip.offsetSeconds, fadeInBeats: clip.fadeInBeats, fadeOutBeats: clip.fadeOutBeats }]
}

/**
 * Reaper's Ctrl with a drag on an empty track (its Mouse Modifiers, read 2026-12-19): draw a copy of the selected clip over
 * the span dragged. Drawn shorter, the copy keeps the start of the clip; drawn longer, a MIDI copy repeats the clip, as a
 * Reaper item loops its source (believed, not yet watched in REAPER), and an audio copy stops at the clip's own length,
 * since an audio clip cannot loop here.
 */
export function drawCopy (project, id, { track, startBeat, lengthBeats }) {
  const clip = project.clip(id)
  if (!clip) throw new Error(`no such clip: ${id}`)
  if (!(lengthBeats > 0)) throw new Error('a drawn copy needs a length')
  const [add] = duplicateClip(project, id, { track, startBeat })
  if (clip.kind === 'audio') return [{ ...add, lengthBeats: Math.min(lengthBeats, clip.lengthBeats), ...(lengthBeats < clip.lengthBeats ? { fadeOutBeats: 0 } : {}) }]
  const loop = lengthBeats > clip.lengthBeats && !clip.loopBeats ? { loopBeats: clip.lengthBeats } : {}
  return [{ ...add, lengthBeats, ...loop }]
}

/**
 * Shorten a clip from the front and/or the back, to beats inside it, without
 * moving what is left: a MIDI clip's notes are shifted and cut so they stay
 * where they sounded, an audio clip begins further into its file. `from` and
 * `to` are absolute beats; leave one out to keep that edge.
 */
export function trimClip (project, id, { from, to } = {}, { transport = null } = {}) {
  const clip = project.clip(id)
  if (!clip) throw new Error(`no such clip: ${id}`)
  const end = clip.startBeat + clip.lengthBeats
  const start = from ?? clip.startBeat
  const stop = to ?? end
  if (!(start >= clip.startBeat && stop <= end && stop > start)) {
    throw new Error('a trim must leave some of the clip, between its start and its end')
  }
  const cut = start - clip.startBeat
  const change = { op: 'setClip', id, startBeat: start, lengthBeats: stop - start }
  if (clip.kind === 'audio') {
    // A fade belongs to the edge it was made for: cutting that edge away takes it too.
    if (from !== undefined && from > clip.startBeat) change.fadeInBeats = 0
    if (to !== undefined && to < end) change.fadeOutBeats = 0
    if (cut > 0) {
      if (!transport) throw new Error('trimming the start of an audio clip needs the transport, to turn beats into seconds')
      change.offsetSeconds = clip.offsetSeconds + (transport.secondsAtBeat(start) - transport.secondsAtBeat(clip.startBeat))
    }
    return [change]
  }
  // Shortening the end leaves the pattern where it was, so a loop stays.
  if (cut === 0) return [change]
  const played = playedContent(clip)
  const { right } = partition(played.notes, cut)
  if (clip.loopBeats) change.loopBeats = null
  return [change, { op: 'setClipNotes', id, notes: right }, ...(played.controllers.length ? [{ op: 'setClipControllers', id, controllers: partitionControllers(played.controllers, cut).right }] : [])]
}

/**
 * Move clips together by `byBeats`, as one change, so dragging one of several selected clips moves them all and one undo
 * takes the move back, as in Reaper. The group keeps its shape: a move that would take any clip before beat zero is cut
 * short so the earliest lands on zero, and a locked clip refuses the whole move rather than leaving the group apart.
 */
export function moveClips (project, ids, byBeats) {
  if (!Number.isFinite(byBeats)) throw new Error(`a move is a number of beats: ${byBeats}`)
  const clips = [...new Set(ids)].map(id => {
    const clip = project.clip(id)
    if (!clip) throw new Error(`no such clip: ${id}`)
    return clip
  })
  if (clips.length === 0) throw new Error('nothing to move')
  const locked = clips.find(c => c.locked)
  if (locked) throw new Error(`${locked.label ?? 'a clip'} is locked, so the group was not moved`)
  const by = Math.max(byBeats, -Math.min(...clips.map(c => c.startBeat)))
  if (by === 0) return []
  return clips.map(c => ({ op: 'setClip', id: c.id, startBeat: c.startBeat + by }))
}

/**
 * What a copy holds: the clips as plain data, placed relative to the earliest
 * one, so a paste can put the group down anywhere. Not tied to a project, so it
 * outlives the clips it came from and survives an undo.
 */
export function copyClips (project, ids) {
  const clips = ids.map(id => {
    const clip = project.clip(id)
    if (!clip) throw new Error(`no such clip: ${id}`)
    return clip
  })
  if (clips.length === 0) throw new Error('there is nothing selected to copy')
  const first = Math.min(...clips.map(c => c.startBeat))
  return clips.map(c => ({
    track: c.track, kind: c.kind, offset: c.startBeat - first, lengthBeats: c.lengthBeats, muted: c.muted, ...(c.label ? { label: c.label } : {}),
    ...(c.kind === 'midi' ? { notes: c.notes.map(n => ({ ...n })), controllers: (c.controllers ?? []).map(e => ({ ...e })), ...(c.loopBeats ? { loopBeats: c.loopBeats } : {}) } : { source: c.source, offsetSeconds: c.offsetSeconds, fadeInBeats: c.fadeInBeats, fadeOutBeats: c.fadeOutBeats })
  }))
}

/**
 * Put a copy down with its earliest clip at `startBeat`. Each clip goes back to
 * the track it came from, or all onto `track` when one is given. Ids are minted
 * by the project, so pasting twice gives two sets of clips.
 */
export function pasteClips (project, copied, { startBeat, track = null } = {}) {
  if (!Array.isArray(copied) || copied.length === 0) throw new Error('there is nothing copied to paste')
  return copied.map(c => {
    const where = track ?? c.track
    if (!project.track(where)) throw new Error(`the track this was copied from is gone: ${where}`)
    const common = { op: 'addClip', track: where, kind: c.kind, startBeat: startBeat + c.offset, lengthBeats: c.lengthBeats, muted: c.muted, ...(c.label ? { label: c.label } : {}) }
    return c.kind === 'midi'
      ? { ...common, notes: c.notes.map(n => ({ ...n })), controllers: (c.controllers ?? []).map(e => ({ ...e })), ...(c.loopBeats ? { loopBeats: c.loopBeats } : {}) }
      : { ...common, source: c.source, offsetSeconds: c.offsetSeconds, fadeInBeats: c.fadeInBeats, fadeOutBeats: c.fadeOutBeats }
  })
}
