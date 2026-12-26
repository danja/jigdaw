// tests/host/Wav.test.js
import { describe, it, expect } from 'vitest'
import { encodeWav, decodeWav } from '../../src/host/Wav.js'

const ascii = (bytes, from, to) => String.fromCharCode(...bytes.slice(from, to))
const viewOf = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

describe('encodeWav', () => {
  it('keeps samples above unity in a float WAV with a fact chunk', () => {
    const bytes = encodeWav([new Float32Array([1.5, -2])], 48000, { float: true })
    const view = new DataView(bytes.buffer)
    expect(view.getUint16(20, true)).toBe(3)
    expect(view.getUint16(34, true)).toBe(32)
    expect(view.getUint32(46, true)).toBe(2)
    expect(view.getFloat32(58, true)).toBe(1.5)
    expect(view.getFloat32(62, true)).toBe(-2)
  })

  it('writes the RIFF/WAVE/fmt /data header fields for a known buffer', () => {
    const left = Float32Array.from([0, 0.5, -1, 1])
    const right = Float32Array.from([0, -0.5, 1, -1])
    const bytes = encodeWav([left, right], 48000)
    const view = viewOf(bytes)

    expect(bytes).toBeInstanceOf(Uint8Array)
    expect(ascii(bytes, 0, 4)).toBe('RIFF')
    expect(ascii(bytes, 8, 12)).toBe('WAVE')
    expect(ascii(bytes, 12, 16)).toBe('fmt ')
    expect(view.getUint32(16, true)).toBe(16) // fmt chunk size
    expect(view.getUint16(20, true)).toBe(1) // PCM
    expect(view.getUint16(22, true)).toBe(2) // channels
    expect(view.getUint32(24, true)).toBe(48000) // sample rate
    expect(view.getUint16(32, true)).toBe(4) // block align: 2 channels * 2 bytes
    expect(view.getUint32(28, true)).toBe(48000 * 4) // byte rate
    expect(view.getUint16(34, true)).toBe(16) // bits per sample
    expect(ascii(bytes, 36, 40)).toBe('data')

    const dataBytes = 4 /* frames */ * 4 /* block align */
    expect(view.getUint32(40, true)).toBe(dataBytes)
    expect(view.getUint32(4, true)).toBe(36 + dataBytes) // RIFF chunk size
    expect(bytes.length).toBe(44 + dataBytes)
  })

  it('interleaves channels, left sample then right sample per frame', () => {
    const left = Float32Array.from([1, 0])
    const right = Float32Array.from([0, 1])
    const bytes = encodeWav([left, right], 44100)
    const view = viewOf(bytes)
    // Frame 0: left=1.0 (0x7fff), right=0.0. Frame 1: left=0.0, right=1.0.
    expect(view.getInt16(44, true)).toBe(0x7fff)
    expect(view.getInt16(46, true)).toBe(0)
    expect(view.getInt16(48, true)).toBe(0)
    expect(view.getInt16(50, true)).toBe(0x7fff)
  })

  it('clamps a sample beyond +-1 rather than wrapping it', () => {
    const bytes = encodeWav([Float32Array.from([2.5, -3])], 44100)
    const view = viewOf(bytes)
    expect(view.getInt16(44, true)).toBe(0x7fff)
    expect(view.getInt16(46, true)).toBe(-0x8000)
  })

  it('refuses channels of different lengths rather than truncating silently', () => {
    expect(() => encodeWav([Float32Array.from([0, 0]), Float32Array.from([0])], 44100))
      .toThrow(/same length/)
  })

  it('refuses an empty channel list rather than writing a header for no data', () => {
    expect(() => encodeWav([], 44100)).toThrow(/at least one channel/)
  })

  it('writes a correct header for mono audio', () => {
    const bytes = encodeWav([Float32Array.from([0, 0, 0])], 22050)
    const view = viewOf(bytes)
    expect(view.getUint16(22, true)).toBe(1) // channels
    expect(view.getUint16(32, true)).toBe(2) // block align: 1 channel * 2 bytes
    expect(view.getUint32(40, true)).toBe(3 * 2) // 3 frames * 2 bytes
  })
})

describe('encodeWav, at other depths', () => {
  it('writes 24 bits to the last step, clamps, and pads an odd length', () => {
    const bytes = encodeWav([Float32Array.from([0.5, -0.5, 2, -2, 1e-6])], 48000, { bits: 24 })
    const view = new DataView(bytes.buffer)
    expect([view.getUint16(20, true), view.getUint16(32, true), view.getUint16(34, true), view.getUint32(40, true)]).toEqual([1, 3, 24, 15])
    expect(bytes.length).toBe(44 + 16)
    expect(view.getUint32(4, true)).toBe(bytes.length - 8)
    const read = Array.from({ length: 5 }, (_, i) => view.getUint8(44 + i * 3) | view.getInt16(45 + i * 3, true) << 8)
    expect(read).toEqual([4194304, -4194304, 8388607, -8388608, 8])
    expect(() => encodeWav([new Float32Array(1)], 48000, { bits: 20 })).toThrow(/16 or 24 bits: 20/)
  })

  it('keeps a tone below one step when it is dithered, and loses it when it is not', () => {
    const faint = Float32Array.from({ length: 48000 }, (_, i) => 0.4 / 0x7fff * Math.sin(2 * Math.PI * 1000 * i / 48000))
    const strength = options => {
      const into = new Float32Array(48000)
      decodeWav(encodeWav([faint], 48000, options)).mono(0, into)
      return into.reduce((sum, x, i) => sum + x * Math.sin(2 * Math.PI * 1000 * i / 48000), 0) / 24000 * 0x7fff
    }
    expect(strength({})).toBe(0)
    expect(strength({ dither: true })).toBeCloseTo(0.4, 1)
    expect(encodeWav([faint], 48000, { dither: true })).toEqual(encodeWav([faint], 48000, { dither: true }))
  })
})

describe('decodeWav', () => {
  const left = Float32Array.from({ length: 100 }, (_, i) => Math.sin(i / 5) * 0.5)
  const right = left.map(v => v / 2)
  const read = (wav, start, count) => { const into = new Float32Array(count); wav.mono(start, into); return into }

  it('reads back what encodeWav wrote, as whole numbers or floats, averaging the channels', () => {
    for (const float of [false, true]) {
      const wav = decodeWav(encodeWav([left, right], 44100, { float }))
      expect(wav).toMatchObject({ sampleRate: 44100, channels: 2, frames: 100 })
      read(wav, 10, 50).forEach((v, i) => expect(v).toBeCloseTo((left[i + 10] + right[i + 10]) / 2, 3))
    }
  })

  it('is silent before the beginning and after the end', () => {
    const wav = decodeWav(encodeWav([new Float32Array(10).fill(0.5)], 48000, { float: true }))
    expect([...read(wav, -3, 5)]).toEqual([0, 0, 0, 0.5, 0.5])
    expect([...read(wav, 8, 4)]).toEqual([0.5, 0.5, 0, 0])
  })

  it('reads 24 bits, a chunk it does not know, and an array that starts part of the way into its buffer', () => {
    const plain = encodeWav([new Float32Array(2)], 48000)
    const bytes = new Uint8Array(4 + 36 + 12 + 8 + 6)
    const wav = bytes.subarray(4)
    wav.set(plain.subarray(0, 36))
    const view = new DataView(bytes.buffer, 4)
    view.setUint16(34, 24, true)
    wav.set([76, 73, 83, 84], 36); view.setUint32(40, 3, true)
    wav.set([100, 97, 116, 97], 48); view.setUint32(52, 6, true)
    wav.set([0, 0, 0x40, 0, 0, 0xc0], 56)
    expect([...read(decodeWav(wav), 0, 2)]).toEqual([0.5, -0.5])
  })

  it('refuses what is not a WAV, what has no audio and what it cannot read', () => {
    expect(() => decodeWav(new Uint8Array(100))).toThrow(/not a WAV/)
    expect(() => decodeWav(encodeWav([left], 48000).subarray(0, 36))).toThrow(/no audio/)
    const eight = encodeWav([left], 48000)
    eight[34] = 8
    expect(() => decodeWav(eight)).toThrow(/format 1, 8 bits/)
  })
})
