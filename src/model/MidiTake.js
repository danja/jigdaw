// src/model/MidiTake.js
//
// What was played while recording MIDI, as clips. Pure: the page keeps the messages it heard (each with the beat it came at)
// and this turns them into one MIDI clip a track, in one changeset, so one undo takes the whole take back.
//
// Notes are paired as a keyboard sends them: a note on with a velocity, ended by a note off (or a note on of velocity 0) for
// the same pitch. A note still held when the take ends stops there. Controller and pitch bend messages become events, thinned
// as a hand on a wheel sends far more than anyone wants to edit: they are placed on a grid of 96 to the beat, one event for a
// controller on one point of it (the last), and one that only repeats the value before it is dropped. The channel messages
// (controller 120 and up: all notes off and the rest) are not music and are left out.
//
// A take recorded while looping arrives on one timeline (each message's beat is where it would be had the loop not come
// round; the page works it out from the transport's pass count) and is folded back into the loop, so every pass is kept in
// one clip over the loop range: Reaper's MIDI overdub. Reaper's default makes a take of each pass instead, and Jiggy has no
// takes yet (TODO.md). With `overdub`, a take that meets an existing MIDI clip on its track goes into that clip.
import { playedContent } from './ClipLoop.js'

/** The shortest note a take keeps, in beats: a key struck and released at once still sounds. */
const MIN_NOTE_BEATS = 0.05
const GRID = 96

/** `{ notes, controllers }` in absolute beats from `[{ beat, bytes }]` in the order heard. */
export function readTake (messages, { endBeat }) {
  const notes = []
  const open = new Map()
  const events = new Map()
  const stop = (pitch, beat) => {
    const started = open.get(pitch)?.shift()
    if (started) notes.push({ startBeat: started.beat, lengthBeats: Math.max(MIN_NOTE_BEATS, beat - started.beat), pitch, velocity: started.velocity })
  }
  for (const { beat, bytes } of messages) {
    const [status, a, b] = bytes
    const kind = status & 0xf0
    if (kind === 0x90 && b > 0) {
      if (!open.has(a)) open.set(a, [])
      open.get(a).push({ beat, velocity: Math.min(127, b) })
    } else if (kind === 0x80 || (kind === 0x90 && b === 0)) stop(a, beat)
    else if (kind === 0xb0 && a < 120) events.set(`${a}@${Math.round(beat * GRID)}`, { atBeat: Math.round(beat * GRID) / GRID, controller: a, value: b })
    else if (kind === 0xe0) events.set(`bend@${Math.round(beat * GRID)}`, { atBeat: Math.round(beat * GRID) / GRID, controller: 'pitchBend', value: ((b << 7) | a) - 8192 })
  }
  for (const pitch of open.keys()) while (open.get(pitch).length > 0) stop(pitch, endBeat)
  // In time order, each controller alone, so a value that repeats the one before it can be seen and dropped.
  const last = new Map()
  const controllers = [...events.values()].sort((x, y) => x.atBeat - y.atBeat).filter(e => {
    if (last.get(e.controller) === e.value) return false
    last.set(e.controller, e.value)
    return true
  })
  notes.sort((x, y) => x.startBeat - y.startBeat || x.pitch - y.pitch)
  return { notes, controllers }
}

/**
 * Fold what was heard on one timeline back into the loop `{ start, end }`. A note held across the loop end is cut there, since
 * the next pass begins at the loop start.
 */
export function foldIntoLoop ({ notes, controllers }, loop) {
  const length = loop.end - loop.start
  if (!(length > 0)) throw new Error('a loop to fold into ends after it starts')
  const fold = beat => (beat < loop.end ? beat : loop.start + ((beat - loop.start) % length))
  return {
    notes: notes.map(n => {
      const startBeat = fold(n.startBeat)
      return { ...n, startBeat, lengthBeats: Math.max(MIN_NOTE_BEATS, Math.min(n.lengthBeats, loop.end - startBeat)) }
    }).sort((x, y) => x.startBeat - y.startBeat || x.pitch - y.pitch),
    controllers: controllers.map(e => ({ ...e, atBeat: fold(e.atBeat) })).sort((x, y) => x.atBeat - y.atBeat)
  }
}

/**
 * The changes that keep a take: for each track in `captured` (a Map of track id to the messages it heard) with anything in it, one
 * MIDI clip from `startBeat`, long enough to hold it in whole bars. Throws an Error saying why when nothing was played.
 *
 * `loop` is the loop `{ start, end }` when the take came round it, and the clip then runs from where the take began (or the
 * loop start, if later) to the loop end. With `overdub`, a take that overlaps an unlocked MIDI clip on its track is written
 * into the first such clip, which grows to hold it; a locked one is left alone and the take gets a clip of its own.
 */
export function describeMidiTake (project, captured, { startBeat, endBeat, loop = null, overdub = false }) {
  const bar = project.transport.beatsPerBar
  const changes = []
  let notes = 0
  let controllers = 0
  let merged = 0
  const tracks = new Set()
  for (const [track, messages] of captured) {
    if (!project.track(track)) continue
    const read = readTake(messages, { endBeat })
    const heard = loop ? foldIntoLoop(read, loop) : read
    if (heard.notes.length === 0 && heard.controllers.length === 0) continue
    const from = loop ? Math.min(startBeat, loop.start) : startBeat
    const lengthBeats = loop
      ? loop.end - from
      : Math.max(1, Math.ceil((Math.max(endBeat, ...heard.notes.map(n => n.startBeat + n.lengthBeats)) - startBeat) / bar)) * bar
    const take = {
      notes: heard.notes.map(n => ({ ...n, startBeat: Math.max(0, n.startBeat - from) })),
      controllers: heard.controllers.map(e => ({ ...e, atBeat: Math.max(0, e.atBeat - from) }))
    }
    const into = overdub
      ? project.clips
        .filter(c => c.track === track && c.kind === 'midi' && !c.locked && c.startBeat < from + lengthBeats && c.startBeat + c.lengthBeats > from)
        .sort((a, b) => a.startBeat - b.startBeat)[0]
      : undefined
    if (into) {
      changes.push(...mergeInto(into, take, { from, lengthBeats }))
      merged++
    } else {
      changes.push({ op: 'addClip', track, kind: 'midi', startBeat: from, lengthBeats, ...take })
    }
    tracks.add(track)
    notes += heard.notes.length
    controllers += heard.controllers.length
  }
  if (changes.length === 0) throw new Error('nothing was played')
  return { changes, tracks: tracks.size, notes, controllers, merged }
}

/** Write a take (relative to `from`) into an existing clip, which grows to hold it. A looped clip's repeats are written out. */
function mergeInto (clip, take, { from, lengthBeats }) {
  const start = Math.min(clip.startBeat, from)
  const end = Math.max(clip.startBeat + clip.lengthBeats, from + lengthBeats)
  const own = playedContent(clip)
  const shiftOwn = clip.startBeat - start
  const shiftTake = from - start
  const notes = [...own.notes.map(n => ({ ...n, startBeat: n.startBeat + shiftOwn })), ...take.notes.map(n => ({ ...n, startBeat: n.startBeat + shiftTake }))]
    .sort((x, y) => x.startBeat - y.startBeat || x.pitch - y.pitch)
  const controllers = [...own.controllers.map(e => ({ ...e, atBeat: e.atBeat + shiftOwn })), ...take.controllers.map(e => ({ ...e, atBeat: e.atBeat + shiftTake }))]
    .sort((x, y) => x.atBeat - y.atBeat)
  return [
    { op: 'setClip', id: clip.id, startBeat: start, lengthBeats: end - start, ...(clip.loopBeats ? { loopBeats: null } : {}) },
    { op: 'setClipNotes', id: clip.id, notes },
    ...(controllers.length ? [{ op: 'setClipControllers', id: clip.id, controllers }] : [])
  ]
}
