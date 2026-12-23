// src/visual/Film.js
//
// The pictures for a finished piece, one after another at a steady rate. Each is worked out from the samples around its own moment and
// not from a clock, so how fast the machine is makes no difference to what is drawn.
import { createListener, WINDOW } from './Listener.js'
import { createVisualiser } from './Visualiser.js'

/**
 * Every frame of a video of `wav` (`{ sampleRate, frames, mono(start, into) }`, decodeWav in src/host/Wav.js), as RGB bytes. The same array
 * is filled each time, so use one before asking for the next.
 */
export function * film (wav, { width, height, fps, look, seed }) {
  const visualiser = createVisualiser({ width, height, look, seed })
  const listener = createListener({ sampleRate: wav.sampleRate })
  const pixels = new Uint8Array(width * height * 3)
  const samples = new Float32Array(WINDOW)
  const count = Math.ceil(wav.frames / wav.sampleRate * fps)
  for (let k = 0; k < count; k++) {
    wav.mono(Math.round(k / fps * wav.sampleRate) - WINDOW / 2, samples)
    visualiser.frame(listener.hear(samples, 1 / fps), 1 / fps, pixels, 3)
    yield pixels
  }
}
