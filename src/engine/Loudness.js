// src/engine/Loudness.js
//
// Loudness to ITU-R BS.1770-4 and EBU Tech 3341, for a stereo signal: momentary (400 ms), short-term (3 s) and gated
// integrated, in LUFS, and the true peak. The live meter (meter-processor.js) runs it in the audio thread and an offline
// measurement (AudioAnalysis.js) on the main one, so both mean the same thing by a figure.
//
// It follows the method of jig-dsp's loudness.rs, kweight.rs and truepeak.rs in jig-essentials, which JigMeter is made of. The
// memory is fixed for any length: the signal is taken in blocks of 100 ms, and what is gated goes into a histogram of
// 0.1 LU steps that keeps the exact sum of its energies, so only the gate's own place is rounded. `process` allocates nothing.

const SHORT_BLOCKS = 30
const MOMENTARY_BLOCKS = 4
const FLOOR = -70
const STEP = 0.1
const STEPS = 800

const lufs = energy => energy > 0 ? -0.691 + 10 * Math.log10(energy) : -Infinity

/** The two filters of the K-weighting for any rate, from the analogue prototype, as [b0, b1, b2, a1, a2] of each. */
export function kWeighting (sampleRate) {
  const shelf = (() => {
    const k = Math.tan(Math.PI * 1681.974450955533 / sampleRate)
    const q = 0.7071752369554196
    const vh = 10 ** (3.999843853973347 / 20)
    const vb = vh ** 0.4996667741545416
    const a0 = 1 + k / q + k * k
    return [(vh + vb * k / q + k * k) / a0, 2 * (k * k - vh) / a0, (vh - vb * k / q + k * k) / a0, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0]
  })()
  const highPass = (() => {
    const k = Math.tan(Math.PI * 38.13547087602444 / sampleRate)
    const q = 0.5003270373238773
    const a0 = 1 + k / q + k * k
    return [1, -2, 1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0]
  })()
  return { shelf, highPass }
}

/** One side's K-weighting. */
class Weighting {
  constructor (sampleRate) {
    const { shelf, highPass } = kWeighting(sampleRate)
    this.c = Float64Array.from([...shelf, ...highPass])
    this.z = new Float64Array(4)
  }

  process (x) {
    const { c, z } = this
    const y = c[0] * x + z[0]
    z[0] = c[1] * x - c[3] * y + z[1]
    z[1] = c[2] * x - c[4] * y
    const w = c[5] * y + z[2]
    z[2] = c[6] * y - c[8] * w + z[3]
    z[3] = c[7] * y - c[9] * w
    return w
  }

  reset () { this.z.fill(0) }
}

const PHASES = 4
const TAPS = 16

/** The three rows of a windowed sinc that give the points between samples. The fourth is the samples themselves. */
const BETWEEN = (() => {
  const length = PHASES * TAPS
  const prototype = Array.from({ length }, (_, n) => {
    const t = (n - length / 2) / PHASES
    const x = n / length
    return (t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t)) * (0.42 - 0.5 * Math.cos(2 * Math.PI * x) + 0.08 * Math.cos(4 * Math.PI * x))
  })
  const rows = new Float64Array((PHASES - 1) * TAPS)
  for (let p = 1; p < PHASES; p++) {
    const row = Array.from({ length: TAPS }, (_, k) => prototype[p + PHASES * k])
    const sum = row.reduce((a, b) => a + b, 0)
    // Backwards, since the oldest sample comes first in the history, and to a sum of one, so a constant keeps its level.
    row.reverse().forEach((c, k) => { rows[(p - 1) * TAPS + k] = c / sum })
  }
  return rows
})()

/** One side's level at four times the rate, which sees a peak that falls between two samples. */
class TruePeak {
  constructor () {
    // Written twice, so the last TAPS samples are always in one piece.
    this.history = new Float64Array(2 * TAPS)
    this.at = 0
  }

  process (x) {
    const { history } = this
    history[this.at] = x
    history[this.at + TAPS] = x
    this.at = (this.at + 1) % TAPS
    let peak = Math.abs(x)
    for (let row = 0; row < BETWEEN.length; row += TAPS) {
      let y = 0
      for (let k = 0; k < TAPS; k++) y += BETWEEN[row + k] * history[this.at + k]
      const size = y < 0 ? -y : y
      if (size > peak) peak = size
    }
    return peak
  }

  reset () { this.history.fill(0) }
}

export class Loudness {
  constructor (sampleRate) {
    if (!(sampleRate > 0)) throw new Error(`Loudness needs a sample rate: ${sampleRate}`)
    this.blockFrames = Math.round(sampleRate / 10)
    this.left = new Weighting(sampleRate)
    this.right = new Weighting(sampleRate)
    this.peakLeft = new TruePeak()
    this.peakRight = new TruePeak()
    this.ring = new Float64Array(SHORT_BLOCKS)
    this.counts = new Uint32Array(STEPS)
    this.energies = new Float64Array(STEPS)
    this.reset()
  }

  /** Begin again, as if nothing had been heard. */
  reset () {
    this.left.reset()
    this.right.reset()
    this.peakLeft.reset()
    this.peakRight.reset()
    this.counts.fill(0)
    this.energies.fill(0)
    this.frames = 0
    this.blocks = 0
    this.sum = 0
    this.inBlock = 0
    this.truePeak = 0
    this.momentary = -Infinity
    this.shortTerm = -Infinity
    this.momentaryMax = -Infinity
    this.shortTermMax = -Infinity
  }

  /** Take one sample of each side. One that is not a number is taken as silence, since it would stay in the filters for ever. */
  process (left, right) {
    const l = Number.isFinite(left) ? left : 0
    const r = Number.isFinite(right) ? right : 0
    const peakLeft = this.peakLeft.process(l)
    const peakRight = this.peakRight.process(r)
    if (peakLeft > this.truePeak) this.truePeak = peakLeft
    if (peakRight > this.truePeak) this.truePeak = peakRight
    const wl = this.left.process(l)
    const wr = this.right.process(r)
    this.sum += wl * wl + wr * wr
    this.frames += 1
    this.inBlock += 1
    if (this.inBlock === this.blockFrames) this.closeBlock()
  }

  closeBlock () {
    this.ring[this.blocks % SHORT_BLOCKS] = this.sum / this.blockFrames
    this.blocks += 1
    this.sum = 0
    this.inBlock = 0
    if (this.blocks >= MOMENTARY_BLOCKS) {
      const energy = this.meanOfLast(MOMENTARY_BLOCKS)
      this.momentary = lufs(energy)
      if (this.momentary > this.momentaryMax) this.momentaryMax = this.momentary
      if (this.momentary >= FLOOR) {
        const step = Math.min(STEPS - 1, Math.floor((this.momentary - FLOOR) / STEP))
        this.counts[step] += 1
        this.energies[step] += energy
      }
    }
    if (this.blocks >= SHORT_BLOCKS) {
      this.shortTerm = lufs(this.meanOfLast(SHORT_BLOCKS))
      if (this.shortTerm > this.shortTermMax) this.shortTermMax = this.shortTerm
    }
  }

  meanOfLast (count) {
    let sum = 0
    for (let n = 1; n <= count; n++) sum += this.ring[(this.blocks - n) % SHORT_BLOCKS]
    return sum / count
  }

  /** Of the blocks above -70 LUFS, those above 10 LU below their own mean. */
  integrated () { return this.gated(this.gated(-Infinity) - 10) }

  gated (above) {
    let count = 0
    let energy = 0
    for (let step = 0; step < STEPS; step++) {
      if (FLOOR + (step + 0.5) * STEP <= above) continue
      count += this.counts[step]
      energy += this.energies[step]
    }
    return count > 0 ? lufs(energy / count) : -Infinity
  }
}
