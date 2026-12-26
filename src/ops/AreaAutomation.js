// src/ops/AreaAutomation.js
//
// The automation of the plugins on some tracks, taken along with a razor area (src/model/RazorEdit.js): a stretch of each envelope copied to
// another time, or taken out with what follows brought back. Pure: it gives changes to go in the same edit as the clips'.
//
// An envelope belongs to one plugin, so its stretch only goes to another time and never to another track. Where a stretch is taken from, the envelope
// stays as it was: with nothing playing there it is not heard, and there is no better value to put in its place.
import { valueAtSeconds } from '../engine/Automation.js'

// Two points cannot be at one beat, so a jump is a point this much before it that holds. At 120 beats a minute it is half a millisecond.
const EDGE = 1 / 1024
// Part of a smooth curve is no smooth curve, so one that is cut is drawn in this many straight pieces, within half a hundredth of its height.
const PIECES = 16

/**
 * The envelope from one beat up to another, or to its own start or end for null. A point made here says so, and one that only ends a curve
 * just before a cut has in `reach` the value that the curve was going to. The last point of all holds, whatever its curve, which is kept in `last`.
 */
function between (points, from, to, transport) {
  const timed = points.map(p => ({ t: transport.secondsAtBeat(p.atBeat), value: p.value, curve: p.curve }))
  const valueAt = beat => valueAtSeconds(timed, transport.secondsAtBeat(beat))
  const start = from ?? points[0].atBeat
  const end = to ?? Infinity
  const out = []
  if (start < points[0].atBeat) out.push({ atBeat: start, value: points[0].value, curve: 'step', made: true })
  points.forEach((a, i) => {
    const next = points[i + 1]?.atBeat ?? Infinity
    const lo = Math.max(a.atBeat, start)
    const hi = Math.min(next, end)
    if (!(hi > lo)) return
    const cut = lo > a.atBeat || hi < next
    if (!cut) out.push({ ...a })
    else if (a.curve === 'step' || next === Infinity) out.push({ atBeat: lo, value: a.value, curve: 'step', made: lo > a.atBeat, ...(next === Infinity ? { last: a.curve } : {}) })
    else if (a.curve === 'linear') out.push({ atBeat: lo, value: valueAt(lo), curve: 'linear', made: lo > a.atBeat })
    else {
      const piece = (next - a.atBeat) / PIECES
      out.push({ atBeat: lo, value: valueAt(lo), curve: 'linear', made: lo > a.atBeat })
      for (let k = Math.floor((lo - a.atBeat) / piece) + 1; a.atBeat + k * piece < hi - EDGE; k++) {
        const atBeat = a.atBeat + k * piece
        if (atBeat > lo + EDGE) out.push({ atBeat, value: valueAt(atBeat), curve: 'linear', made: true })
      }
    }
    if (hi === end && a.curve !== 'step' && next !== Infinity && hi - EDGE > lo) {
      out.push({ atBeat: hi - EDGE, value: valueAt(hi - EDGE), curve: 'step', made: true, reach: valueAt(hi) })
    }
  })
  return out
}

const moved = (points, by) => points.map(p => ({ ...p, atBeat: p.atBeat + by }))
const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))

/** Stretches one after another as one envelope, without the points made here that change nothing. */
function joined (...stretches) {
  const all = []
  for (const stretch of stretches) {
    const last = all.at(-1)
    // A curve that arrives where the next stretch begins needs no end of its own.
    if (last?.reach !== undefined && stretch.length && near(last.reach, stretch[0].value)) all.pop()
    all.push(...stretch)
  }
  const kept = []
  all.forEach((p, i) => {
    const before = kept.at(-1)
    const next = all[i + 1]
    const idle = p.made && before && near(before.value, p.value) &&
      (next === undefined || near(next.value, p.value) || (p.curve === 'step' && before.curve === 'step'))
    if (!idle) kept.push(p)
  })
  return kept.map(({ atBeat, value, curve, last }, i) => ({ atBeat, value, curve: i === kept.length - 1 ? last ?? curve : curve }))
}

/** The envelopes of the plugins on these tracks, each with its `track`. */
export function envelopesOn (project, trackIds) {
  return project.envelopes.flatMap(e => {
    const track = e.target.node === undefined ? undefined : project.node(e.target.node)?.track
    return e.points.length > 0 && trackIds.includes(track) ? [{ ...e, track }] : []
  })
}

function changed (envelope, points) {
  const same = points.length === envelope.points.length && points.every((p, i) => ['atBeat', 'value', 'curve'].every(k => p[k] === envelope.points[i][k]))
  return same ? [] : [{ op: 'setEnvelope', id: envelope.id, points }]
}

/** What the envelopes on the area's tracks do in it, for `pasteAutomation`. It outlives an edit, as a copied clip does. */
export function copyAutomation (project, { fromBeat, toBeat, trackIds }, { transport }) {
  return {
    lengthBeats: toBeat - fromBeat,
    envelopes: envelopesOn(project, trackIds).map(e => ({ id: e.id, track: e.track, points: moved(between(e.points, fromBeat, toBeat, transport), -fromBeat) }))
  }
}

/** Put it in place of what the same envelopes do from `startBeat`. One that has gone since, or for which `goes(track)` is false, is left out. */
export function pasteAutomation (project, { lengthBeats, envelopes }, { startBeat, goes = () => true }, { transport }) {
  return envelopes.flatMap(({ id, track, points }) => {
    const envelope = envelopesOn(project, [track]).find(e => e.id === id)
    if (!envelope || !goes(track)) return []
    const end = startBeat + lengthBeats
    const before = startBeat > envelope.points[0].atBeat ? between(envelope.points, null, startBeat, transport)
      // The first value holds from the start of the piece, which the stretch must not change.
      : startBeat > 0 ? [{ atBeat: 0, value: envelope.points[0].value, curve: 'step', made: false }] : []
    return changed(envelope, joined(before, moved(points, startBeat), between(envelope.points, end, null, transport)))
  })
}

/** Take the area's time out of the envelopes on its tracks, and bring what follows back. */
export function closeAutomation (project, { fromBeat, toBeat, trackIds }, { transport }) {
  return envelopesOn(project, trackIds).flatMap(envelope => {
    const { points } = envelope
    const first = points[0].atBeat
    // Nothing happens before the first point, so where all of the area is before it the envelope only moves.
    if (toBeat <= first) return changed(envelope, moved(points, fromBeat - toBeat))
    const before = fromBeat > first ? between(points, null, fromBeat, transport)
      : fromBeat > 0 ? [{ atBeat: 0, value: points[0].value, curve: 'step', made: true }] : []
    return changed(envelope, joined(before, moved(between(points, toBeat, null, transport), fromBeat - toBeat)))
  })
}
