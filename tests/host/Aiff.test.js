// tests/host/Aiff.test.js
//
// What is asked of an AIFF file is that it holds the samples of the WAV of the same mix. bin/check-export.js has FFmpeg read one.
import { describe, it, expect } from 'vitest'
import { encodeAiff } from '../../src/host/Aiff.js'
import { encodeWav } from '../../src/host/Wav.js'

const left = Float32Array.from({ length: 501 }, (_, i) => Math.sin(i * 0.05))
const right = Float32Array.from({ length: 501 }, (_, i) => [1.5, -1.5, 1, -1, 0, 1e-5, -1e-5][i % 7])

/** The chunks of an AIFF, by name, read by their sizes as another program would. */
function chunksOf (bytes) {
  const data = Buffer.from(bytes.buffer)
  expect([data.toString('latin1', 0, 4), data.readUInt32BE(4), data.toString('latin1', 8, 12)]).toEqual(['FORM', data.length - 8, 'AIFF'])
  const chunks = {}
  for (let at = 12; at < data.length;) {
    const size = data.readUInt32BE(at + 4)
    chunks[data.toString('latin1', at, at + 4)] = data.subarray(at + 8, at + 8 + size)
    at += 8 + size + size % 2
    expect(at).toBeLessThanOrEqual(data.length)
  }
  return chunks
}

describe('encodeAiff', () => {
  it.each([
    [[left, right], { bits: 16 }], [[left, right], { bits: 24 }], [[left, right], { bits: 16, dither: true }],
    // An odd number of bytes of sound, which is followed by one more.
    [[right], { bits: 24 }]
  ])('holds the samples of the WAV', (channels, options) => {
    const { COMM, SSND } = chunksOf(encodeAiff(channels, 48000, options))
    const width = options.bits / 8
    expect([COMM.length, COMM.readUInt16BE(0), COMM.readUInt32BE(2), COMM.readUInt16BE(6)]).toEqual([18, channels.length, 501, options.bits])
    expect([SSND.readUInt32BE(0), SSND.readUInt32BE(4), SSND.length]).toEqual([0, 0, 8 + 501 * channels.length * width])
    const wav = Buffer.from(encodeWav(channels, 48000, options).buffer, 44)
    const count = 501 * channels.length
    expect(Array.from({ length: count }, (_, i) => SSND.readIntBE(8 + i * width, width))).toEqual(Array.from({ length: count }, (_, i) => wav.readIntLE(i * width, width)))
  })

  it.each([[44100, '400eac44000000000000'], [48000, '400ebb80000000000000'], [96000, '400fbb80000000000000']])('states a rate of %i as other programs do', (rate, hex) => {
    expect(chunksOf(encodeAiff([left], rate)).COMM.subarray(8).toString('hex')).toBe(hex)
  })

  it('refuses no channels, channels of two lengths, a rate that is not whole and float', () => {
    expect(() => encodeAiff([], 48000)).toThrow(/at least one channel/)
    expect(() => encodeAiff([left, left.subarray(1)], 48000)).toThrow(/the same length/)
    expect(() => encodeAiff([left], 44100.5)).toThrow(/whole sample rate/)
    expect(() => encodeAiff([left], 48000, { bits: 32 })).toThrow(/16 or 24 bits/)
  })
})
