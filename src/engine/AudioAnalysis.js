// src/engine/AudioAnalysis.js
import { fft } from './Fft.js'
import { Loudness } from './Loudness.js'

// Silence has no finite logarithm. Keep it distinct from 0 dBFS on the MCP wire.
export const db = amplitude => amplitude === 0 ? null : 20 * Math.log10(amplitude)

export function measureStereo (buffer, firstChannel) {
  const left = buffer.getChannelData(firstChannel)
  const right = buffer.getChannelData(firstChannel + 1)
  if (!buffer.length || left?.length !== buffer.length || right?.length !== buffer.length) {
    throw new Error('Missing or incomplete stereo capture')
  }
  const total = { frames: buffer.length, peakLeft: 0, peakRight: 0, sumLeft: 0, sumRight: 0, sumProduct: 0, fullScale: 0, nonFinite: 0 }
  let silentFrames = 0
  let silentSpans = 0
  let longestSilence = 0
  let run = 0
  for (let frame = 0; frame < buffer.length; frame++) {
    const l = left[frame]
    const r = right[frame]
    if (l === 0 && r === 0) {
      if (run === 0) silentSpans++
      silentFrames++
      longestSilence = Math.max(longestSilence, ++run)
      continue
    }
    run = 0
    const absLeft = Math.abs(l)
    const absRight = Math.abs(r)
    if (Number.isFinite(l)) {
      if (absLeft > total.peakLeft) total.peakLeft = absLeft
      if (absLeft >= 1) total.fullScale++
      total.sumLeft += l * l
    } else total.nonFinite++
    if (Number.isFinite(r)) {
      if (absRight > total.peakRight) total.peakRight = absRight
      if (absRight >= 1) total.fullScale++
      total.sumRight += r * r
    } else total.nonFinite++
    total.sumProduct += l * r
  }
  return { ...levelsOf(total), silentFrames, silentSpans, longestSilentFrames: longestSilence }
}

/**
 * Levels from what was added up over a stretch of stereo sound: the peak, the sum of squares on each side and the sum of the
 * two sides' product. One calculation for the live meters (Metering.js) and an offline render. Null is silence, or a
 * signal holding a sample that is not a number.
 */
export function levelsOf ({ frames, peakLeft, peakRight, sumLeft, sumRight, sumProduct, fullScale, nonFinite }) {
  const valid = frames > 0 && nonFinite === 0
  const level = amplitude => valid ? db(amplitude) : null
  const power = Math.sqrt(sumLeft * sumRight)
  return {
    peakDbFS: level(Math.max(peakLeft, peakRight)),
    rmsDbFS: level(Math.sqrt((sumLeft + sumRight) / (2 * frames))),
    left: { peakDbFS: level(peakLeft), rmsDbFS: level(Math.sqrt(sumLeft / frames)) },
    right: { peakDbFS: level(peakRight), rmsDbFS: level(Math.sqrt(sumRight / frames)) },
    correlation: valid && power > 0 ? sumProduct / power : null,
    fullScale,
    nonFinite
  }
}

/** LUFS figures and a true peak as they go out: null where there was nothing to measure, or not yet enough. */
export function loudnessOf (figures, truePeak) {
  return {
    ...Object.fromEntries(Object.entries(figures).map(([name, value]) => [name, Number.isFinite(value) ? value : null])),
    truePeakDbTP: db(truePeak)
  }
}

/** The loudness of a passage: gated over all of it, the loudest 400 ms and 3 s in it, and its true peak. */
export function measureLoudness (buffer, firstChannel) {
  const left = buffer.getChannelData(firstChannel)
  const right = buffer.getChannelData(firstChannel + 1)
  const loudness = new Loudness(buffer.sampleRate)
  for (let i = 0; i < buffer.length; i++) loudness.process(left[i], right[i])
  return loudnessOf({
    integratedLufs: loudness.integrated(), momentaryMaxLufs: loudness.momentaryMax, shortTermMaxLufs: loudness.shortTermMax
  }, loudness.truePeak)
}

/** Where each band starts, in Hz. It ends where the next starts, and the last at half the sample rate. */
export const BANDS = Object.freeze({ sub: 0, bass: 60, lowMid: 250, mid: 500, highMid: 2000, high: 6000 })
const WINDOW = 4096

/**
 * How the RMS level is shared out over the bands, in dBFS, as `{ sub, bass, ... }`: the bands' powers add up to the power
 * `measureStereo` reports as `rmsDbFS`. Both sides count, each by its own power, so an inverted side does not cancel.
 */
export function measureBands (buffer, firstChannel) {
  const left = buffer.getChannelData(firstChannel)
  const right = buffer.getChannelData(firstChannel + 1)
  const names = Object.keys(BANDS)
  const edges = Object.values(BANDS).map(hz => hz * WINDOW / buffer.sampleRate)
  const bandOf = Uint8Array.from({ length: WINDOW / 2 + 1 }, (_, bin) => edges.findLastIndex(edge => bin >= edge))
  const hann = Float64Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / WINDOW))
  const re = new Float64Array(WINDOW)
  const im = new Float64Array(WINDOW)
  const powers = new Float64Array(names.length)
  let square = 0
  for (let i = 0; i < buffer.length; i++) square += left[i] * left[i] + right[i] * right[i]
  if (Number.isFinite(square) && square > 0) {
    // Half a window before the start to half a window after the end, so the first and last samples are weighed as the rest are.
    for (let start = -WINDOW / 2; start < buffer.length; start += WINDOW / 2) {
      let loud = false
      for (let i = 0; i < WINDOW; i++) {
        const at = start + i
        const inside = at >= 0 && at < buffer.length
        re[i] = inside ? left[at] * hann[i] : 0
        im[i] = inside ? right[at] * hann[i] : 0
        loud ||= re[i] !== 0 || im[i] !== 0
      }
      if (!loud) continue
      // Two real signals in one transform: the powers of a bin and its mirror add up to those of both sides at that frequency.
      fft(re, im)
      for (let bin = 0; bin <= WINDOW / 2; bin++) {
        const mirror = (WINDOW - bin) % WINDOW
        powers[bandOf[bin]] += re[bin] * re[bin] + im[bin] * im[bin] + (mirror === bin ? 0 : re[mirror] * re[mirror] + im[mirror] * im[mirror])
      }
    }
  }
  const all = powers.reduce((a, b) => a + b, 0)
  return Object.fromEntries(names.map((name, i) => [name, all > 0 ? db(Math.sqrt(powers[i] / all * square / (2 * buffer.length))) : null]))
}

export function compareLevels (before, after) {
  const delta = key => before[key] === null || after[key] === null ? null : after[key] - before[key]
  return { peakDb: delta('peakDbFS'), rmsDb: delta('rmsDbFS') }
}

// Equal peak and RMS can hide a different performance. Check the actual frames too.
export function baselineVariation (original, repeat, reference, buffer, firstChannel) {
  const delta = compareLevels(original, repeat)
  if (original.nonFinite || repeat.nonFinite) return { ...delta, status: 'invalid' }
  for (let channel = 0; channel < 2; channel++) {
    const samples = buffer.getChannelData(firstChannel + channel)
    const saved = reference[firstChannel + channel]
    for (let i = 0; i < samples.length; i++) {
      if (samples[i] !== saved[i]) return { ...delta, status: 'variable' }
    }
  }
  return { ...delta, status: 'identical' }
}
