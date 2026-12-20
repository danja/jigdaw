// src/model/Bars.js
//
// Where the bars are, given the transport's signature and its signature changes. A beat is the project's unit of time
// throughout (the tempo map is in beats); a signature says how many beats make a bar from where it starts. Everything
// that counts bars reads one of these: the position read-out, the click's accent, the transport message, the ruler, the
// "bar 3 beat 2" in a label, and snapping to the bar. Without changes every bar is `beatsPerBar` long.
//
// A change falls on a bar line of the signature before it (checkSignaturePoints), so bars are whole and are numbered
// on through every change.
import { checkSignaturePoints } from './ArrangementOps.js'

const EPSILON = 1e-9

/**
 * `beatsPerBar` and `beatUnit` hold from beat zero; `signaturePoints` are `[{ atBeat, beatsPerBar, beatUnit }]`, the
 * project transport's own list. Returns
 *   at(beat)        `{ bar, beatInBar, beatsPerBar, beatUnit, start }`, `bar` counted from zero, `start` its first beat
 *   startOf(bar)    the beat bar `bar` (from zero) starts on
 *   until(beat)     every bar that starts before `beat`: `[{ bar, start, beatsPerBar, beatUnit }]`
 *   barLine(beat)   the first bar line at or after `beat`
 *   uniform         true when there are no changes, so a caller may draw bars as one repeating length
 */
export function createBars ({ beatsPerBar, beatUnit, signaturePoints }) {
  if (!Number.isInteger(beatsPerBar) || beatsPerBar < 1) throw new Error(`a bar has at least one beat: ${beatsPerBar}`)
  if (!Number.isInteger(beatUnit) || beatUnit < 1) throw new Error(`a beat unit is a note value: ${beatUnit}`)
  const points = checkSignaturePoints(beatsPerBar, signaturePoints)
  // Each stretch of one signature: where it starts, the number of its first bar, and its signature.
  const spans = [{ start: 0, bar: 0, beatsPerBar, beatUnit }]
  for (const p of points) {
    const last = spans[spans.length - 1]
    spans.push({ start: p.atBeat, bar: last.bar + Math.round((p.atBeat - last.start) / last.beatsPerBar), beatsPerBar: p.beatsPerBar, beatUnit: p.beatUnit })
  }
  const spanAtBeat = beat => {
    let found = spans[0]
    for (const s of spans) if (s.start <= beat + EPSILON) found = s
    return found
  }
  const spanOfBar = bar => {
    let found = spans[0]
    for (const s of spans) if (s.bar <= bar) found = s
    return found
  }
  const startOf = bar => {
    const s = spanOfBar(bar)
    return s.start + (bar - s.bar) * s.beatsPerBar
  }
  return Object.freeze({
    uniform: spans.length === 1,
    at (beat) {
      const s = spanAtBeat(beat)
      // Before beat zero (a count-in) the first signature runs backwards, as the click counts it.
      const bar = s.bar + Math.floor((beat - s.start) / s.beatsPerBar + EPSILON)
      const start = startOf(bar)
      return { bar, beatInBar: Math.max(0, beat - start), beatsPerBar: s.beatsPerBar, beatUnit: s.beatUnit, start }
    },
    startOf,
    barLine (beat) {
      const at = this.at(beat)
      return at.beatInBar < EPSILON ? at.start : startOf(at.bar + 1)
    },
    until (beat) {
      const bars = []
      for (let bar = 0; startOf(bar) < beat - EPSILON; bar++) {
        const s = spanOfBar(bar)
        bars.push({ bar, start: startOf(bar), beatsPerBar: s.beatsPerBar, beatUnit: s.beatUnit })
      }
      return bars
    }
  })
}

/**
 * Bars of one length throughout, for a view given only a number of beats in a bar. The beat unit is not known there, so
 * it is null rather than a guess.
 */
export function uniformBars (beatsPerBar) {
  const bars = createBars({ beatsPerBar, beatUnit: 1, signaturePoints: [] })
  return Object.freeze({ ...bars, at: beat => ({ ...bars.at(beat), beatUnit: null }), until: beat => bars.until(beat).map(b => ({ ...b, beatUnit: null })) })
}

/** The bar map of a project's transport: its signature and its signature changes. */
export function barsOf (transport) {
  return createBars({ beatsPerBar: transport.beatsPerBar, beatUnit: transport.beatUnit, signaturePoints: transport.signaturePoints })
}
