// src/engine/ExportFormat.js
//
// What an exported mix goes through between the render and the file: one channel or two, the sample rate, and a level. The render itself
// always runs at the rate the project plays at, since a plugin may sound different at another, and is converted here afterwards.
//
// Levels are set with one gain for the whole file and nothing else. There is no limiter, so a loudness that would take the true peak over
// the ceiling is not reached, and the caller is told by how much.
import { measureLoudness, measureStereo } from './AudioAnalysis.js'

export { BIT_DEPTHS, EXPORT_FORMAT, FILE_TYPES, MOST_TAIL_SECONDS, NORMALIZE, SAMPLE_RATES, exportFormat } from '../model/ExportOptions.js'

const divisor = (a, b) => b === 0 ? a : divisor(b, a % b)

/** The zeroth-order Bessel function, for a Kaiser window. */
function bessel (x) {
  let sum = 1
  for (let k = 1, term = 1; term > sum * 1e-17; k++) { term *= (x / (2 * k)) ** 2; sum += term }
  return sum
}

const CROSSINGS = 48
const KAISER = 10

/**
 * Channels at another rate, by a windowed sinc. Flat to 20 kHz at 44.1 kHz and up, and what cannot be held at the new rate is taken out:
 * its images fall above 20 kHz and more than 85 dB down. The sound stays where it was in time.
 */
export function resample (channels, from, to) {
  if (from === to) return channels
  const common = divisor(from, to)
  const phases = to / common
  const step = from / common
  const cutoff = Math.min(1, to / from)
  const half = Math.ceil(CROSSINGS / cutoff)
  const taps = 2 * half
  // One row for each place an output sample can have between two input samples.
  const rows = new Float64Array(phases * taps)
  for (let phase = 0; phase < phases; phase++) {
    let sum = 0
    for (let k = 0; k < taps; k++) {
      const t = k - half + 1 - phase / phases
      const x = Math.PI * t * cutoff
      const window = Math.abs(t) >= half ? 0 : bessel(KAISER * Math.sqrt(1 - (t / half) ** 2))
      sum += rows[phase * taps + k] = (t === 0 ? 1 : Math.sin(x) / x) * window
    }
    // A constant keeps its level.
    for (let k = 0; k < taps; k++) rows[phase * taps + k] /= sum
  }
  return channels.map(channel => {
    const out = new Float32Array(Math.round(channel.length * to / from))
    for (let i = 0; i < out.length; i++) {
      const at = i * step
      const first = Math.floor(at / phases) - half + 1
      const row = (at % phases) * taps
      const last = Math.min(taps, channel.length - first)
      let sum = 0
      for (let k = Math.max(0, -first); k < last; k++) sum += rows[row + k] * channel[first + k]
      out[i] = sum
    }
    return out
  })
}

const bufferOf = (channels, sampleRate) => ({
  sampleRate, length: channels[0].length, numberOfChannels: channels.length, getChannelData: c => channels[c]
})

/** The levels of a file's samples. One channel is measured as it is heard, from both sides. */
function levelsOf (channels, sampleRate) {
  const both = bufferOf(channels.length === 1 ? [channels[0], channels[0]] : channels, sampleRate)
  return { ...measureStereo(both, 0), loudness: measureLoudness(both, 0) }
}

/**
 * The samples to write for a rendered `buffer`, as `{ buffer, levels, gainDb, shortByDb }`. `levels` are the file's. `shortByDb` is how
 * far below the loudness asked for the ceiling kept it, and 0 when it got there. What is silent, or too short to have a loudness, is left as it is.
 */
export function prepareExport (rendered, format) {
  const channels = Array.from({ length: rendered.numberOfChannels }, (_, c) => rendered.getChannelData(c))
  const [left, right] = channels
  const mixed = format.channels === 1 && right ? [left.map((x, i) => (x + right[i]) / 2)] : channels
  const sampleRate = format.sampleRate ?? rendered.sampleRate
  const converted = resample(mixed, rendered.sampleRate, sampleRate)
  const levels = levelsOf(converted, sampleRate)
  const { integratedLufs, truePeakDbTP } = levels.loudness
  const unchanged = { buffer: bufferOf(converted, sampleRate), levels, gainDb: 0, shortByDb: 0 }
  if (format.normalize === 'none' || levels.nonFinite || truePeakDbTP === null) return unchanged
  if (format.normalize === 'loudness' && integratedLufs === null) return unchanged
  const room = format.ceilingDbTP - truePeakDbTP
  const wanted = format.normalize === 'peak' ? room : format.targetLufs - integratedLufs
  const gainDb = Math.min(wanted, room)
  const gain = 10 ** (gainDb / 20)
  const set = converted.map(channel => channel.map(x => x * gain))
  return { buffer: bufferOf(set, sampleRate), levels: levelsOf(set, sampleRate), gainDb, shortByDb: wanted - gainDb }
}
