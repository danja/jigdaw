// tests/engine/TrackCapture.test.js
import { describe, expect, it } from 'vitest'
import { readTrackCapture } from '../../src/engine/TrackCapture.js'

function capture (counts) {
  const channels = [[0, 0.25, 0.5], [0, 0.25, 0.5], counts].map(samples => Float32Array.from(samples))
  return { length: 3, sampleRate: 48000, getChannelData: index => channels[index] }
}

describe('reading a captured track', () => {
  it('keeps mono as one channel even when a silent frame has another layout', () => {
    const track = readTrackCapture(capture([2, 1, 1]))
    expect(track.numberOfChannels).toBe(1)
    expect([...track.getChannelData(0)]).toEqual([0, 0.25, 0.5])
    expect(() => track.getChannelData(1)).toThrow(RangeError)
  })

  it('keeps stereo when the left and right signals happen to be identical', () => {
    const track = readTrackCapture(capture([2, 2, 2]))
    expect(track.numberOfChannels).toBe(2)
    expect(track.getChannelData(1)).toEqual(track.getChannelData(0))
  })

  it('checks only the part that will be kept and refuses a mix of layouts in that part', () => {
    const mixed = capture([1, 1, 2])
    expect(readTrackCapture(mixed, { start: 2 }).numberOfChannels).toBe(2)
    expect(() => readTrackCapture(mixed)).toThrow(/changes between mono and stereo/)
    expect(() => readTrackCapture(capture([0, 0, 1]))).toThrow(/could not be read/)
  })
})
