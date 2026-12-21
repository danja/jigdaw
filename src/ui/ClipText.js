// src/ui/ClipText.js
//
// What a clip says about itself in words, to a screen reader and on hover. Pure text, so it is tested on its
// own and Timeline.js re-exports it for the callers that already import it from there.
import { colorName } from './TrackPanel.js'

/**
 * Bar and beat, counting from one, as a musician reads a position. `bars` is the project's bar map (src/model/Bars.js),
 * which follows signature changes, or a number of beats in every bar where the caller has only that.
 */
export function barBeat (beat, bars) {
  const at = typeof bars === 'number' ? { bar: Math.floor(beat / bars), start: Math.floor(beat / bars) * bars } : bars.at(beat)
  const within = beat - at.start + 1
  return `bar ${at.bar + 1} beat ${Number.isInteger(within) ? within : within.toFixed(2).replace(/0+$/, '')}`
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

/** What a clip says about itself to a screen reader, and on hover. */
export function describeClip (clip, { bars, playsIntoNothing = false, color = null }) {
  const what = clip.kind === 'midi' ? `MIDI clip, ${plural(clip.notes.length, 'note')}` : 'Audio clip'
  const loops = clip.loopBeats ? `, looping every ${plural(clip.loopBeats, 'beat')}` : ''
  const where = `${barBeat(clip.startBeat, bars)}, ${plural(clip.lengthBeats, 'beat')}`
  // The name first, as a person calls the clip by it; a clip with none is described by what it holds.
  return `${clip.label ? `${clip.label}, ` : ''}${what}${loops}${clip.muted ? ', muted' : ''}${clip.locked ? ', locked' : ''}${color ? `, coloured ${colorName(color)}` : ''}, ${where}${playsIntoNothing ? ', plays into nothing: this track has no MIDI input' : ''}`
}
