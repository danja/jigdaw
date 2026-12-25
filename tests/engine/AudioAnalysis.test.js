// tests/engine/AudioAnalysis.test.js
import { describe, expect, it } from 'vitest'
import { BANDS, compareLevels, measureBands, measureStereo } from '../../src/engine/AudioAnalysis.js'

function measure (left, right = left) {
  return measureStereo({ length: left.length, getChannelData: channel => [left, right][channel] }, 0)
}

describe('offline audio comparison', () => {
  it('distinguishes a silent track from the mix and counts silent runs across both channels', () => {
    const channels = [[1, 0, 0, -1, 0], [0, 0, 0, 0, 0]]
    const buffer = { length: 5, getChannelData: i => channels[i] }
    expect(measureStereo(buffer, 0)).toMatchObject({
      peakDbFS: 0, fullScale: 2, silentFrames: 3, silentSpans: 2, longestSilentFrames: 2
    })
    expect(measure(channels[1])).toMatchObject({ rmsDbFS: null, peakDbFS: null, silentFrames: 5 })
    expect(() => measureStereo(buffer, 2)).toThrow('incomplete stereo capture')
    expect(() => measure([])).toThrow('incomplete stereo capture')
  })

  it('reports signed dB differences and leaves undefined values null', () => {
    const tone = Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i * Math.PI / 10))
    const before = measure(tone)
    expect(before.rmsDbFS).toBeCloseTo(-3.0103, 4)
    expect(compareLevels(before, before)).toEqual({ peakDb: 0, rmsDb: 0 })
    expect(compareLevels(before, measure(tone.map(x => x / 2))).rmsDb).toBeCloseTo(-6.0206, 4)
    const invalid = measure([NaN, Infinity], [1, -2])
    expect(invalid).toMatchObject({ nonFinite: 2, fullScale: 2 })
    expect(compareLevels(before, invalid)).toEqual({ peakDb: null, rmsDb: null })
  })
})

describe('the level in each band', () => {
  const sampleRate = 48000
  const tone = (hz, level, length = 24000) => Float32Array.from({ length }, (_, i) => level * Math.sin(2 * Math.PI * hz * i / sampleRate))
  const bands = (left, right = left) => measureBands({ sampleRate, length: left.length, getChannelData: c => [left, right][c] }, 0)

  it('puts a tone in its own band at its own RMS level', () => {
    const middle = { sub: 35, bass: 120, lowMid: 350, mid: 1000, highMid: 3500, high: 10000 }
    expect(Object.keys(middle)).toEqual(Object.keys(BANDS))
    for (const [name, hz] of Object.entries(middle)) {
      const heard = bands(tone(hz, 0.5))
      expect(heard[name], name).toBeCloseTo(20 * Math.log10(0.5 / Math.SQRT2), 1)
      // A tone cut off at both ends has a little of everything in it.
      for (const other of Object.keys(BANDS)) if (other !== name) expect(heard[other], `${other} for ${hz} Hz`).toBeLessThan(-30)
    }
  })

  it('adds up to the RMS level, and does not lose a side that is inverted or alone', () => {
    const left = tone(100, 0.5).map((v, i) => v + 0.2 * Math.sin(2 * Math.PI * 3000 * i / sampleRate))
    for (const right of [left, left.map(v => -v), new Float32Array(left.length), tone(700, 0.3)]) {
      const power = Object.values(bands(left, right)).reduce((sum, level) => sum + 10 ** (level / 10), 0)
      expect(10 * Math.log10(power)).toBeCloseTo(measure(left, right).rmsDbFS, 6)
    }
  })

  it('gives two tones of one level the same, whichever side leads by a quarter cycle', () => {
    // One transform holds both sides, and such a tone lands in only one of its two halves.
    const turn = (hz, i) => 2 * Math.PI * hz * i / sampleRate
    const left = Float32Array.from({ length: 24000 }, (_, i) => 0.3 * (Math.sin(turn(120, i)) + Math.sin(turn(3500, i))))
    const right = Float32Array.from({ length: 24000 }, (_, i) => 0.3 * (Math.cos(turn(120, i)) - Math.cos(turn(3500, i))))
    const heard = bands(left, right)
    expect(heard.bass).toBeCloseTo(20 * Math.log10(0.3 / Math.SQRT2), 1)
    expect(heard.highMid).toBeCloseTo(heard.bass, 1)
  })

  it('hears a click at the very start of a passage shorter than its window', () => {
    const click = new Float32Array(100)
    click[0] = 1
    expect(bands(click).high).toBeGreaterThan(-25)
  })

  it('is null in every band for silence and for a signal that is not a number', () => {
    for (const signal of [new Float32Array(5000), new Float32Array(5000).fill(NaN)]) expect(new Set(Object.values(bands(signal)))).toEqual(new Set([null]))
  })
})

describe('the two sides of a measurement', () => {
  it('reports each by itself, and how alike they are', () => {
    const tone = Float32Array.from({ length: 4800 }, (_, i) => 0.5 * Math.sin(i * Math.PI / 24))
    const inverted = measure(tone, tone.map(v => -v))
    expect(inverted.correlation).toBeCloseTo(-1, 9)
    const alone = measure(tone, new Float32Array(4800))
    expect(alone.left.peakDbFS).toBeCloseTo(-6.02, 2)
    expect(alone.right).toEqual({ peakDbFS: null, rmsDbFS: null })
    expect(alone.correlation).toBeNull()
  })
})
