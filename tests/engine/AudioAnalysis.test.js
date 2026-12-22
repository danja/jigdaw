// tests/engine/AudioAnalysis.test.js
import { describe, expect, it } from 'vitest'
import { compareLevels, measureStereo } from '../../src/engine/AudioAnalysis.js'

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
