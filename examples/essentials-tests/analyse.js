// examples/essentials-tests/analyse.js
//
// Measures a rendered WAV: levels, tone, pitch and stereo, addressed in beats. `sound(bytes, bpm)` gives one rendering to ask questions of.
const FFT_SIZE = 8192
export const MIN_DB = -140

const toDb = power => power > 0 ? Math.max(MIN_DB, 10 * Math.log10(power)) : MIN_DB

/** The two channels of a 16-bit stereo WAV, from -1 to 1. */
export function readWav (bytes) {
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a WAV')
  let rate, start, length
  for (let at = 12; at + 8 <= bytes.length;) {
    const id = bytes.toString('ascii', at, at + 4)
    const size = bytes.readUInt32LE(at + 4)
    if (id === 'fmt ') {
      if (bytes.readUInt16LE(at + 10) !== 2 || bytes.readUInt16LE(at + 22) !== 16) throw new Error('not 16-bit stereo')
      rate = bytes.readUInt32LE(at + 12)
    }
    if (id === 'data') { start = at + 8; length = size }
    at += 8 + size + size % 2
  }
  if (!rate || start === undefined) throw new Error('a WAV with no sound in it')
  const frames = length / 4
  const left = new Float64Array(frames)
  const right = new Float64Array(frames)
  for (let i = 0; i < frames; i++) {
    left[i] = bytes.readInt16LE(start + i * 4) / 32768
    right[i] = bytes.readInt16LE(start + i * 4 + 2) / 32768
  }
  return { rate, left, right }
}

/** The power spectrum of one Hann-windowed piece, scaled so that the bins of a signal add up to its mean square. */
function powerSpectrum (samples, from) {
  const n = FFT_SIZE
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  for (let i = 0, j = 0; i < n; i++) {
    re[j] = (samples[from + i] ?? 0) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / n))
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2
    for (let k = 0; k < half; k++) {
      const wr = Math.cos(2 * Math.PI * k / size)
      const wi = -Math.sin(2 * Math.PI * k / size)
      for (let a = k; a < n; a += size) {
        const b = a + half
        const tr = re[b] * wr - im[b] * wi
        const ti = re[b] * wi + im[b] * wr
        re[b] = re[a] - tr; im[b] = im[a] - ti
        re[a] += tr; im[a] += ti
      }
    }
  }
  const power = new Float64Array(n / 2)
  for (let i = 1; i < n / 2; i++) power[i] = 2 * (re[i] ** 2 + im[i] ** 2) / (n * n * 0.375)
  return power
}

export function sound (bytes, bpm) {
  const { rate, left, right } = readWav(bytes)
  const mono = left.map((value, i) => (value + right[i]) / 2)
  const at = beat => Math.min(left.length, Math.max(0, Math.round(beat * 60 / bpm * rate)))
  const beats = left.length / rate * bpm / 60
  const meanSquare = (samples, a, b) => {
    let sum = 0
    for (let i = a; i < b; i++) sum += samples[i] ** 2
    return b > a ? sum / (b - a) : 0
  }

  function spectrum (from, to) {
    const a = at(from)
    const b = Math.max(a + 1, at(to) - FFT_SIZE + 1)
    const total = new Float64Array(FFT_SIZE / 2)
    let count = 0
    for (let start = a; start < b; start += FFT_SIZE / 2, count++) {
      powerSpectrum(mono, start).forEach((value, i) => { total[i] += value })
    }
    return total.map(value => value / count)
  }

  const self = {
    left, right, rate, beats,
    /** Level in dBFS, of both channels or of one. */
    rms (from = 0, to = beats, channel) {
      const [a, b] = [at(from), at(to)]
      if (channel) return toDb(meanSquare(self[channel], a, b))
      return toDb((meanSquare(left, a, b) + meanSquare(right, a, b)) / 2)
    },
    peak (from = 0, to = beats) {
      let top = 0
      for (let i = at(from); i < at(to); i++) top = Math.max(top, Math.abs(left[i]), Math.abs(right[i]))
      return toDb(top ** 2)
    },
    /** Level in dBFS between two frequencies. */
    band (low, high, from = 0, to = beats) {
      const power = spectrum(from, to)
      let sum = 0
      power.forEach((value, i) => { const hz = i * rate / FFT_SIZE; if (hz >= low && hz < high) sum += value })
      return toDb(sum)
    },
    /** How much of the sound is in each pitch class, C first, as a share of 1. By the peaks, since low notes a semitone apart share bins. */
    pitchClasses (from, to, low = 120, high = 1100) {
      const share = new Array(12).fill(0)
      const power = spectrum(from, to)
      const top = power.reduce((a, b) => Math.max(a, b), 0)
      for (let i = 2; i < power.length - 1; i++) {
        if (power[i] < top / 300 || power[i] <= power[i - 1] || power[i] < power[i + 1]) continue
        const [x, y, z] = [power[i - 1], power[i], power[i + 1]].map(Math.log)
        const hz = (i + (x - z) / (2 * (x - 2 * y + z))) * rate / FFT_SIZE
        if (hz >= low && hz < high) share[((Math.round(69 + 12 * Math.log2(hz / 440)) % 12) + 12) % 12] += power[i]
      }
      const sum = share.reduce((a, b) => a + b, 0)
      return share.map(value => sum > 0 ? value / sum : 0)
    },
    /** The pitch of a single line as a MIDI note with its fraction, or null where there is none to hear. */
    pitch (from, to) {
      const a = at(from)
      const length = Math.min(at(to) - a, 9600)
      const longest = Math.min(Math.floor(rate / 32), Math.floor(length / 2))
      const shortest = Math.floor(rate / 2200)
      if (toDb(meanSquare(mono, a, a + length)) < -65) return null
      const clarity = new Float64Array(longest + 2)
      const window = length - longest - 1
      for (let lag = shortest; lag <= longest + 1; lag++) {
        let cross = 0; let power = 0
        for (let i = a; i < a + window; i++) {
          cross += mono[i] * mono[i + lag]
          power += mono[i] ** 2 + mono[i + lag] ** 2
        }
        clarity[lag] = power > 0 ? 2 * cross / power : 0
      }
      const peaks = []
      for (let lag = shortest + 1; lag <= longest; lag++) {
        if (clarity[lag] > 0.5 && clarity[lag] > clarity[lag - 1] && clarity[lag] >= clarity[lag + 1]) peaks.push(lag)
      }
      if (peaks.length === 0) return null
      const best = Math.max(...peaks.map(lag => clarity[lag]))
      const lag = peaks.find(candidate => clarity[candidate] > best * 0.93)
      const [x, y, z] = [clarity[lag - 1], clarity[lag], clarity[lag + 1]]
      const exact = lag + (x - z) / (2 * (x - 2 * y + z))
      return 69 + 12 * Math.log2(rate / exact / 440)
    },
    /** 1 is mono, 0 is unrelated, -1 is one side upside down. */
    correlation (from = 0, to = beats) {
      let [cross, l, r] = [0, 0, 0]
      for (let i = at(from); i < at(to); i++) { cross += left[i] * right[i]; l += left[i] ** 2; r += right[i] ** 2 }
      return l > 0 && r > 0 ? cross / Math.sqrt(l * r) : 0
    },
    /** The beats at which something starts, from the level every 5 ms. */
    onsets (rise = 6, floor = 35) {
      const step = Math.round(rate * 0.005)
      const levels = []
      for (let i = 0; i + step <= left.length; i += step) levels.push(toDb((meanSquare(left, i, i + step) + meanSquare(right, i, i + step)) / 2))
      const top = levels.reduce((a, b) => Math.max(a, b), MIN_DB)
      const found = []
      levels.forEach((level, i) => {
        const before = Math.max(...levels.slice(Math.max(0, i - 4), i), i === 0 ? MIN_DB : -Infinity)
        if (level > top - floor && level - before > rise && (found.length === 0 || i - found.at(-1) > 8)) found.push(i)
      })
      return found.map(i => i * step / rate * bpm / 60)
    }
  }
  return self
}

/** The largest difference between two renderings, sample by sample, in dBFS. */
export function difference (a, b) {
  if (a.left.length !== b.left.length) return 0
  let top = 0
  for (const side of ['left', 'right']) for (let i = 0; i < a[side].length; i++) top = Math.max(top, Math.abs(a[side][i] - b[side][i]))
  return toDb(top ** 2)
}
