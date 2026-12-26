// src/model/RazorEdit.js
//
// Editing a stretch of time on some tracks, wherever the clips on them begin and end: a razor area, `{ fromBeat, toBeat, trackIds }`. A clip
// that reaches past the stretch is cut at its edge and what is outside stays where it is. Pure, as ClipEdit.js is: each function
// gives the changes for one edit, so one undo takes it back, or throws an Error saying why not.
//
// Automation is not touched, as a razor edit in REAPER leaves it by default.
import { Project } from './Project.js'
import { copyClips, duplicateClip, pasteClips, trimClip } from './ClipEdit.js'

// Beats that differ by less are the same place: a third of a beat added up three times is not exactly one.
const NEAR = 1e-6

/** The area as it can be used in this project. Throws for one with no length, or on a track that is not there. */
export function checkArea (project, { fromBeat, toBeat, trackIds }) {
  if (!Number.isFinite(fromBeat) || !Number.isFinite(toBeat) || fromBeat < 0) throw new Error('the area is from one beat to another, from zero up')
  if (!(toBeat - fromBeat > NEAR)) throw new Error('the area must end after it starts')
  if (!Array.isArray(trackIds) || trackIds.length === 0) throw new Error('the area is on at least one track')
  const missing = trackIds.find(id => !project.track(id))
  if (missing !== undefined) throw new Error(`no such track: ${missing}`)
  return { fromBeat, toBeat, trackIds: [...new Set(trackIds)] }
}

function clipsIn (project, area) {
  const { fromBeat, toBeat, trackIds } = checkArea(project, area)
  return project.arrangementClips
    .filter(c => trackIds.includes(c.track) && c.startBeat < toBeat - NEAR && c.startBeat + c.lengthBeats > fromBeat + NEAR)
    .map(clip => ({ clip, before: clip.startBeat < fromBeat - NEAR, after: clip.startBeat + clip.lengthBeats > toBeat + NEAR }))
}

/** The clips that part of a clip becomes, as `copyClips` holds them: one, or two for an audio clip cut inside a repeat. */
function partOf (project, clip, { from, to }, transport) {
  const scratch = new Project()
  const [copy] = duplicateClip(project, clip.id, { startBeat: clip.startBeat })
  scratch.apply([{ op: 'addTrack', id: clip.track }, { ...copy, id: 'part' }])
  if (from !== undefined || to !== undefined) scratch.apply(trimClip(scratch, 'part', { from, to }, { transport }))
  const first = Math.min(...scratch.clips.map(c => c.startBeat))
  return copyClips(scratch, scratch.clips.map(c => c.id)).map(c => ({ ...c, offset: first + c.offset }))
}

const inside = (project, { clip, before, after }, { fromBeat, toBeat }, transport) =>
  partOf(project, clip, { ...(before ? { from: fromBeat } : {}), ...(after ? { to: toBeat } : {}) }, transport)

/** What is in the area, for `pasteClips`: each clip placed from the start of the area, so that a paste keeps the silence before the first. */
export function copyArea (project, area, { transport }) {
  const found = clipsIn(project, area)
  if (found.length === 0) throw new Error('there is no clip in the area to copy')
  return found.flatMap(f => inside(project, f, area, transport)).map(c => ({ ...c, offset: c.offset - area.fromBeat }))
}

function refuseLocked (clips) {
  const locked = clips.find(c => c.locked)
  if (locked) throw new Error(`${locked.label ?? 'a clip'} is locked, so nothing was changed`)
}

/** Take away what is in the area and leave the gap. A locked clip refuses all of it, so that the tracks are not left out of step. */
export function clearArea (project, area, { transport }) {
  const found = clipsIn(project, area)
  if (found.length === 0) throw new Error('there is no clip in the area')
  return clear(project, area, found, transport)
}

function clear (project, area, found, transport) {
  refuseLocked(found.map(f => f.clip))
  return found.flatMap(({ clip, before, after }) => {
    if (!before && !after) return [{ op: 'removeClip', id: clip.id }]
    if (!before) return trimClip(project, clip.id, { from: area.toBeat }, { transport })
    // The part before keeps the clip's id, as the first half of a split does.
    return [
      ...trimClip(project, clip.id, { to: area.fromBeat }, { transport }),
      ...(after ? pasteClips(project, partOf(project, clip, { from: area.toBeat }, transport), { startBeat: 0 }) : [])
    ]
  })
}

/**
 * Take away what is in the area and bring what comes after it on the same tracks back to where the area began. Other tracks, the markers and the
 * automation stay. A clip that starts later is only moved, so it keeps its id.
 */
export function closeArea (project, area, { transport }) {
  const found = clipsIn(project, area)
  const length = area.toBeat - area.fromBeat
  const isAfter = beat => beat >= area.toBeat - NEAR
  const later = project.arrangementClips.filter(c => area.trackIds.includes(c.track) && isAfter(c.startBeat))
  if (found.length === 0 && later.length === 0) throw new Error('there is no clip in the area or after it')
  refuseLocked(later)
  return [
    // What is left of a clip after the area comes back too, whether it kept its id or is a new clip.
    ...clear(project, area, found, transport).map(c => c.startBeat !== undefined && isAfter(c.startBeat) ? { ...c, startBeat: c.startBeat - length } : c),
    ...later.map(c => ({ op: 'setClip', id: c.id, startBeat: c.startBeat - length }))
  ]
}

/**
 * Move what is in the area to start at `startBeat`, on the track that `trackTo(id)` gives for each of its tracks, over what is there. What is outside the
 * area stays. A clip that is all inside is only moved, so it keeps its id.
 */
export function moveArea (project, area, { startBeat, trackTo = id => id }, { transport }) {
  if (!Number.isFinite(startBeat) || startBeat < 0) throw new Error('an area moves to a beat from zero up')
  const found = clipsIn(project, area)
  if (found.length === 0) throw new Error('there is no clip in the area')
  const by = startBeat - area.fromBeat
  const across = found.filter(f => f.before || f.after)
  const placed = across.flatMap(f => inside(project, f, area, transport)).map(c => ({ ...c, track: trackTo(c.track) }))
  return [
    ...clear(project, area, across, transport),
    ...(placed.length ? pasteClips(project, placed, { startBeat: by }) : []),
    ...found.filter(f => !across.includes(f)).map(({ clip }) => ({ op: 'setClip', id: clip.id, startBeat: clip.startBeat + by, track: trackTo(clip.track) }))
  ]
}

/** Cut the clips at both edges of the area, and keep every part where it is. */
export function splitArea (project, area, { transport }) {
  const across = clipsIn(project, area).filter(f => f.before || f.after)
  if (across.length === 0) throw new Error('no clip crosses an edge of the area')
  refuseLocked(across.map(f => f.clip))
  return across.flatMap(f => {
    const middle = pasteClips(project, inside(project, f, area, transport), { startBeat: 0 })
    const { clip, before, after } = f
    if (!before) return [...trimClip(project, clip.id, { from: area.toBeat }, { transport }), ...middle]
    return [
      ...trimClip(project, clip.id, { to: area.fromBeat }, { transport }), ...middle,
      ...(after ? pasteClips(project, partOf(project, clip, { from: area.toBeat }, transport), { startBeat: 0 }) : [])
    ]
  })
}
