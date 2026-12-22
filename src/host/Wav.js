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

function writeAscii (view, offset, text) {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
}

/**
 * Encode one or more equal-length channels (Float32Array, -1..1) as a WAV
 * file, returned as a Uint8Array. Interleaved on the way out, which is the
 * format every WAV reader expects and the one this project's own channels
 * are already kept apart from, matching `jig_output_ptr(channel)`'s
 * per-channel buffers.
 */
export function encodeWav (channels, sampleRate, { float = false } = {}) {
  if (channels.length === 0) throw new Error('encodeWav needs at least one channel')
  const frames = channels[0].length
  for (const channel of channels) {
    if (channel.length !== frames) throw new Error('every channel must be the same length')
  }

  const numChannels = channels.length
  const bytesPerSample = float ? 4 : 2
  const headerBytes = float ? 58 : 44
  const blockAlign = numChannels * bytesPerSample
  const dataBytes = frames * blockAlign
  const bytes = new Uint8Array(headerBytes + dataBytes)
  const view = new DataView(bytes.buffer)

  writeAscii(view, 0, 'RIFF')
  view.setUint32(4, headerBytes - 8 + dataBytes, true)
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
      else view.setInt16(offset, toInt16(sample), true)
      offset += bytesPerSample
    }
  }

  return bytes
}
