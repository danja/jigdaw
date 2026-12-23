// src/visual/Listener.js
//
// What a picture needs to know about the sound: how much bass, middle and treble there is, when something hits, and the waveform. The page
// gives it the analyser's latest samples and a video gives it the same stretch of a file, so both hear the same thing.
//
// Each band is measured against its own recent average, as MilkDrop does: 1 is ordinary for this piece, 2 is twice that. So a
// quiet piece moves the picture as much as a loud one.

/** Samples needed for each look at the sound. */
export const WINDOW = 1024
/** Points in the waveform handed on. */
export const WAVE = 256

const BANDS = { bass: [20, 250], mid: [250, 2000], treble: [2000, 10000] }
// Below this a band is silence, and is not blown up to the size of music.
const FLOOR = 0.002
const LONGEST = 3

/** An in-place FFT of `re` and `im`, whose length is a power of two. */
function fft (re, im) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]] }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const step = -2 * Math.PI / size
    for (let k = 0; k < size / 2; k++) {
      const c = Math.cos(step * k); const s = Math.sin(step * k)
      for (let i = k; i < n; i += size) {
        const j = i + size / 2
        const x = re[j] * c - im[j] * s; const y = re[j] * s + im[j] * c
        re[j] = re[i] - x; im[j] = im[i] - y
        re[i] += x; im[i] += y
      }
    }
  }
}

export function createListener ({ sampleRate }) {
  const re = new Float64Array(WINDOW)
  const im = new Float64Array(WINDOW)
  const hann = Float64Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / WINDOW))
  const wave = new Float32Array(WAVE)
  const usual = { bass: FLOOR, mid: FLOOR, treble: FLOOR }
  const heard = { bass: 0, mid: 0, treble: 0, level: 0, hit: 0, wave }
  let loudest = 0.05

  return {
    /** Hear `samples`, the latest WINDOW of them, `dt` seconds after the last time. Returns the same object each time. */
    hear (samples, dt) {
      let square = 0
      let peak = 0
      for (let i = 0; i < WINDOW; i++) {
        const v = samples[i]
        re[i] = v * hann[i]
        im[i] = 0
        square += v * v
        peak = Math.max(peak, Math.abs(v))
      }
      fft(re, im)
      const before = heard.bass
      for (const [name, [low, high]] of Object.entries(BANDS)) {
        const from = Math.max(1, Math.round(low * WINDOW / sampleRate))
        const to = Math.min(WINDOW / 2 - 1, Math.round(high * WINDOW / sampleRate))
        let power = 0
        for (let i = from; i <= to; i++) power += re[i] * re[i] + im[i] * im[i]
        const now = Math.sqrt(power) * 2 / WINDOW
        // The average takes about two seconds to change its mind.
        usual[name] = Math.max(FLOOR, usual[name] + (now - usual[name]) * Math.min(1, dt / 2))
        const wanted = Math.min(LONGEST, now / usual[name])
        // Up at once and down gently, which is what makes a movement look like the beat and not like noise.
        heard[name] += (wanted - heard[name]) * (wanted > heard[name] ? 1 - Math.exp(-dt * 40) : 1 - Math.exp(-dt * 6))
      }
      heard.level = Math.sqrt(square / WINDOW)
      heard.hit = Math.max(heard.hit * Math.exp(-dt * 5), Math.min(1, Math.max(0, heard.bass - before - 0.15)))
      loudest = Math.max(0.05, peak, loudest * Math.exp(-dt / 3))
      // Drawn from a rising crossing, so a steady note stands still.
      let start = 0
      while (start < WINDOW / 2 && !(samples[start] <= 0 && samples[start + 1] > 0)) start++
      if (start === WINDOW / 2) start = 0
      for (let i = 0; i < WAVE; i++) wave[i] = samples[start + 2 * i] / loudest
      return heard
    }
  }
}
