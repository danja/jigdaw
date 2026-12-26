// web/app/RenderedAudio.js
//
// What is done to the samples of a finished render before they are a file. A "buffer" is an AudioBuffer, or anything with the same
// `sampleRate`, `numberOfChannels`, `length` and `getChannelData`.
import { encodeAiff } from '../../src/host/Aiff.js'
import { encodeFlac } from '../../src/host/Flac.js'
import { encodeWav } from '../../src/host/Wav.js'
import { prepareExport } from '../../src/engine/ExportFormat.js'

export const channelsOf = buffer => Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i))

export const wavOf = (buffer, options) => encodeWav(channelsOf(buffer), buffer.sampleRate, options)

/** What a browser is told a file is. */
export const MEDIA_TYPES = Object.freeze({ wav: 'audio/wav', flac: 'audio/flac', aiff: 'audio/aiff' })

/** A render as the bytes of a file in `format`, with what `prepareExport` says of it. */
export async function fileOf (rendered, format, { signal } = {}) {
  const prepared = prepareExport(rendered, format)
  if (prepared.levels.nonFinite) throw new Error('The render contains non-finite samples')
  const { bitDepth: bits, dither } = format
  const { buffer } = prepared
  const bytes = await {
    wav: () => wavOf(buffer, { float: bits === 32, bits, dither }),
    flac: () => encodeFlac(channelsOf(buffer), buffer.sampleRate, { bits, dither, signal }),
    aiff: () => encodeAiff(channelsOf(buffer), buffer.sampleRate, { bits, dither })
  }[format.fileType]()
  return { ...prepared, bytes }
}

/** The part of a buffer between two times, sharing its samples. */
export function between (buffer, seconds, endSeconds = buffer.length / buffer.sampleRate) {
  const start = Math.min(buffer.length, Math.round(seconds * buffer.sampleRate))
  const end = Math.min(buffer.length, Math.round(endSeconds * buffer.sampleRate))
  return {
    sampleRate: buffer.sampleRate,
    numberOfChannels: buffer.numberOfChannels,
    length: end - start,
    getChannelData: channel => buffer.getChannelData(channel).subarray(start, end)
  }
}

/** The same sound `frames` later, in the same length. */
export function held (buffer, frames) {
  if (frames <= 0) return buffer
  const channels = channelsOf(buffer).map(channel => {
    const late = new Float32Array(channel.length)
    late.set(channel.subarray(0, Math.max(0, channel.length - frames)), Math.min(frames, channel.length))
    return late
  })
  return { sampleRate: buffer.sampleRate, numberOfChannels: channels.length, length: buffer.length, getChannelData: c => channels[c] }
}

/** The buffer without the silence after its last sound. The start stays where it is, since that is what places it. */
export function withoutSilentEnd (buffer) {
  const channels = channelsOf(buffer)
  let end = buffer.length
  // 140 dB below full scale.
  while (end > 0 && channels.every(channel => Math.abs(channel[end - 1]) < 1e-7)) end--
  return between(buffer, 0, end / buffer.sampleRate)
}

export const peakOf = buffer => Math.max(...channelsOf(buffer).map(c => c.reduce((m, v) => Math.max(m, Math.abs(v)), 0)))

export async function sha256hex (bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')
}
