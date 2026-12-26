// src/host/Aiff.js
//
// Encode rendered audio as an AIFF file, which some programs, older ones on a Mac above all, take in place of a WAV. The same samples as the
// WAV of the same mix, with the bytes of each number the other way round. Whole numbers only: float is another format (AIFF-C) that fewer read.
import { rounding } from './Wav.js'

const HEADER_BYTES = 54

/** A whole number as the 80 bit float in which AIFF states a sample rate: sign and exponent, then 64 bits with the leading one written. */
function setExtended (view, offset, value) {
  const exponent = Math.floor(Math.log2(value))
  view.setUint16(offset, 16383 + exponent)
  view.setBigUint64(offset + 2, BigInt(value) << BigInt(63 - exponent))
}

/** `channels` are Float32Arrays of one length, -1..1. `bits` is 16 or 24, and `dither` is for 16. Returns a Uint8Array. */
export function encodeAiff (channels, sampleRate, { bits = 16, dither = false } = {}) {
  if (channels.length === 0) throw new Error('encodeAiff needs at least one channel')
  if (!Number.isInteger(sampleRate) || sampleRate <= 0) throw new Error(`an AIFF file needs a whole sample rate: ${sampleRate}`)
  const round = rounding({ bits, dither })
  const frames = channels[0].length
  if (channels.some(channel => channel.length !== frames)) throw new Error('every channel must be the same length')

  const width = bits / 8
  const dataBytes = frames * channels.length * width
  // A chunk of an odd length is followed by a byte that its size leaves out.
  const bytes = new Uint8Array(HEADER_BYTES + dataBytes + dataBytes % 2)
  const view = new DataView(bytes.buffer)
  const ascii = (offset, text) => { for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i) }

  ascii(0, 'FORM')
  view.setUint32(4, bytes.length - 8)
  ascii(8, 'AIFFCOMM')
  view.setUint32(16, 18)
  view.setUint16(20, channels.length)
  view.setUint32(22, frames)
  view.setUint16(26, bits)
  setExtended(view, 28, sampleRate)
  ascii(38, 'SSND')
  // The size counts the two numbers after it, an offset and a block size, both nought.
  view.setUint32(42, 8 + dataBytes)

  let at = HEADER_BYTES
  for (let frame = 0; frame < frames; frame++) {
    for (const channel of channels) {
      const whole = round(channel[frame])
      if (bits === 24) {
        view.setInt16(at, whole >> 8)
        view.setUint8(at + 2, whole & 0xff)
      } else view.setInt16(at, whole)
      at += width
    }
  }
  return bytes
}
