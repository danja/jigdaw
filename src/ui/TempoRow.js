// src/ui/TempoRow.js
//
// The tempo and the time signature over the timeline, where they change: "120 4/4" at the start and "140" or "7/8"
// further on, as a DAW writes them above its ruler. Read only. A list a screen reader can walk, each entry saying its bar
// and beat as well; the transport bar keeps the controls that set them.
//
// What it draws comes from `tempoMarks`, which takes the tempo map the engine plays (src/model/ProjectRules.js
// `tempoMap`), so the lane cannot say one tempo while the music plays another.

import { barBeat } from './ClipText.js'
import { uniformBars } from '../model/Bars.js'

/** The height of the lane in CSS pixels; index.html draws it at this height. */
export const TEMPO_PX = 22

const number = n => String(Math.round(n * 100) / 100)

/**
 * One entry per beat where the tempo or the signature changes, in order: `{ atBeat, text, spoken }`.
 * `tempoPoints` are `{ atBeat, bpm, curve? }`; a point reached by a ramp is drawn with an arrow, since the tempo got there
 * gradually rather than at that beat. `signaturePoints` are `{ atBeat, beatsPerBar, beatUnit }`, after the transport's
 * own `beatsPerBar` and `beatUnit`, which hold from beat zero.
 */
export function tempoMarks ({ tempoPoints, beatsPerBar, beatUnit, signaturePoints }) {
  const at = new Map()
  const entry = beat => {
    if (!at.has(beat)) at.set(beat, { atBeat: beat, tempo: null, ramp: false, signature: null })
    return at.get(beat)
  }
  const tempos = [...tempoPoints].sort((a, b) => a.atBeat - b.atBeat)
  tempos.forEach((p, i) => {
    const e = entry(p.atBeat)
    e.tempo = p.bpm
    // The curve of a point says how the tempo leaves it, so a point is reached by a ramp when the one before is not a step.
    const before = tempos[i - 1]
    e.ramp = Boolean(before && before.curve && before.curve !== 'step' && before.bpm !== p.bpm)
  })
  entry(0).signature = { beatsPerBar, beatUnit }
  for (const p of signaturePoints) entry(p.atBeat).signature = { beatsPerBar: p.beatsPerBar, beatUnit: p.beatUnit }
  return [...at.values()].sort((a, b) => a.atBeat - b.atBeat).map(e => {
    const parts = []
    const said = []
    if (e.tempo !== null) {
      parts.push(`${e.ramp ? '\u2197 ' : ''}${number(e.tempo)}`)
      said.push(`${e.ramp ? 'rising or falling to ' : ''}${number(e.tempo)} beats per minute`)
    }
    if (e.signature) {
      parts.push(`${e.signature.beatsPerBar}/${e.signature.beatUnit}`)
      said.push(`${e.signature.beatsPerBar} ${e.signature.beatUnit} time`)
    }
    return { atBeat: e.atBeat, text: parts.join(' '), spoken: said.join(', ') }
  })
}

export function createTempoRow (document, { view, bpb, bars = () => uniformBars(bpb()) }) {
  const element = document.createElement('ul')
  element.className = 'tempo-lane'
  element.setAttribute('aria-label', 'Tempo and time signature')
  return {
    element,
    /** Draw `marks` from tempoMarks across `width` pixels. */
    draw ({ marks, width }) {
      element.style.width = `${width}px`
      element.replaceChildren(...marks.map(mark => {
        const item = document.createElement('li')
        item.style.left = `${mark.atBeat * view.pixelsPerBeat}px`
        item.textContent = mark.text
        item.setAttribute('aria-label', `${barBeat(mark.atBeat, bars())}: ${mark.spoken}`)
        return item
      }))
    }
  }
}
