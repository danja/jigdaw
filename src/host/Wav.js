// src/host/Wav.js
//
// Encode rendered audio as a WAV file: the format every platform can already
// play, so bin/host.js's output needs no native audio binding to verify by
// ear, and recorded takes need no codec to play back. The default is 16-bit
// PCM for interchange. Internal renders can keep float samples above unity,
// since they will still pass through a fader when the clip plays.
//
// DataView works in both the browser and Node.

/** -1..1 to a signed 16 bit sample, clamped rather than wrapped: a peak over
 * 1.0 becomes full scale, not a burst of noise from integer overflow. */
function toInt16 (sample) {
  const clamped = Math.max(-1, Math.min(1, sample))
  return Math.round(clamped * (clamped < 0 ? 0x8000 : 0x7fff))
}

/** -1..1 to a signed 24 bit sample, clamped in the same way. */
function toInt24 (sample) {
  const clamped = Math.max(-1, Math.min(1, sample))
  return Math.round(clamped * (clamped < 0 ? 0x800000 : 0x7fffff))
}

/** Noise of up to one step either way, likeliest near none, the same for every file: it turns the error of rounding into a steady hiss. */
function ditherNoise () {
  let seed = 0x2545f491
  const random = () => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return (seed >>> 0) / 0x100000000
  }
  return () => (random() - random()) / 0x7fff
}

/**
 * What turns samples of -1..1 into whole numbers of `bits` bits, 16 or 24. Every kind of file is written through this, so that the same mix has
 * the same samples in each. Dither differs from one call to the next, so channels are taken in turn, a frame at a time.
 */
export function rounding ({ bits, dither = false }) {
  if (bits === 24) return toInt24
  if (bits !== 16) throw new Error(`samples are rounded to 16 or 24 bits: ${bits}`)
  if (!dither) return toInt16
  const noise = ditherNoise()
  return sample => toInt16(sample + noise())
}

function writeAscii (view, offset, text) {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
}

/**
 * Encode one or more equal-length channels (Float32Array, -1..1) as a WAV
 * file, returned as a Uint8Array. Interleaved on the way out, which is the
 * format every WAV reader expects and the one this project's own channels
 * are already kept apart from, matching `jig_output_ptr(channel)`'s
 * per-channel buffers.
 *
 * `bits` is 16 or 24. `float` is 32 bit float, whatever `bits` says. `dither` is for 16 bits.
 */
export function encodeWav (channels, sampleRate, { float = false, bits = 16, dither = false } = {}) {
  if (channels.length === 0) throw new Error('encodeWav needs at least one channel')
  const round = float ? null : rounding({ bits, dither })
  const frames = channels[0].length
  for (const channel of channels) {
    if (channel.length !== frames) throw new Error('every channel must be the same length')
  }

  const numChannels = channels.length
  const bytesPerSample = float ? 4 : bits / 8
  const headerBytes = float ? 58 : 44
  const blockAlign = numChannels * bytesPerSample
  const dataBytes = frames * blockAlign
  // A chunk of an odd length is followed by a byte that its size leaves out.
  const bytes = new Uint8Array(headerBytes + dataBytes + dataBytes % 2)
  const view = new DataView(bytes.buffer)

  writeAscii(view, 0, 'RIFF')
  view.setUint32(4, bytes.length - 8, true)
  writeAscii(view, 8, 'WAVE')
  writeAscii(view, 12, 'fmt ')
  view.setUint32(16, float ? 18 : 16, true)
  view.setUint16(20, float ? 3 : 1, true)
  view.setUint16(22, numChannels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * blockAlign, true) // byte rate
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, bytesPerSample * 8, true)
  if (float) {
    // The extension length is zero. A non-PCM WAV carries the frame count in a fact chunk.
    writeAscii(view, 38, 'fact')
    view.setUint32(42, 4, true)
    view.setUint32(46, frames, true)
  }
  writeAscii(view, headerBytes - 8, 'data')
  view.setUint32(headerBytes - 4, dataBytes, true)

  let offset = headerBytes
  for (let frame = 0; frame < frames; frame++) {
    for (let c = 0; c < numChannels; c++) {
      const sample = channels[c][frame]
      if (float) view.setFloat32(offset, sample, true)
      else if (bits === 24) {
        const whole = round(sample)
        view.setUint8(offset, whole & 0xff)
        view.setInt16(offset + 1, whole >> 8, true)
      } else view.setInt16(offset, round(sample), true)
      offset += bytesPerSample
    }
  }

  return bytes
}

/**
 * Read a WAV file held in `bytes`: 16, 24 or 32 bit PCM, or 32 bit float. `mono(start, into)` fills an array with the channels averaged,
 * from frame `start`, and silence where that is outside the file. Samples are read when asked for, since a long mix decoded
 * whole is several times the size of its file.
 */
export function decodeWav (bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = at => String.fromCharCode(...bytes.subarray(at, at + 4))
  if (bytes.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('This is not a WAV file')
  let format = null
  let data = null
  for (let at = 12; at + 8 <= bytes.length;) {
    const size = view.getUint32(at + 4, true)
    if (tag(at) === 'fmt ' && at + 24 <= bytes.length) {
      const kind = view.getUint16(at + 8, true)
      // An extensible header says what it really is in the first two bytes of a longer name.
      format = {
        kind: kind === 0xfffe && size >= 40 ? view.getUint16(at + 32, true) : kind,
        channels: view.getUint16(at + 10, true), sampleRate: view.getUint32(at + 12, true), bits: view.getUint16(at + 22, true)
      }
    }
    // A file still being written, or cut short, claims more than it has.
    if (tag(at) === 'data') data = { at: at + 8, size: Math.min(size, bytes.length - at - 8) }
    at += 8 + size + size % 2
  }
  if (!format || !data) throw new Error('This WAV file has no audio in it')
  const { kind, channels, sampleRate, bits } = format
  const read = {
    '1/16': at => view.getInt16(at, true) / 0x8000,
    '1/24': at => (view.getUint8(at) | view.getInt16(at + 1, true) << 8) / 0x800000,
    '1/32': at => view.getInt32(at, true) / 0x80000000,
    '3/32': at => view.getFloat32(at, true)
  }[`${kind}/${bits}`]
  if (!read || channels === 0 || sampleRate === 0) throw new Error(`This WAV file is in a format that is not read here: format ${kind}, ${bits} bits`)
  const size = channels * bits / 8
  const frames = Math.floor(data.size / size)
  return {
    sampleRate,
    channels,
    frames,
    mono (start, into) {
      for (let i = 0; i < into.length; i++) {
        const frame = start + i
        let sum = 0
        if (frame >= 0 && frame < frames) for (let c = 0; c < channels; c++) sum += read(data.at + frame * size + c * bits / 8)
        into[i] = sum / channels
      }
    }
  }
}
