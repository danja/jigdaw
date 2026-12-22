// src/engine/AudioAnalysis.js

// Silence has no finite logarithm. Keep it distinct from 0 dBFS on the MCP wire.
const db = amplitude => amplitude === 0 ? null : 20 * Math.log10(amplitude)

export function measureStereo (buffer, firstChannel) {
  const left = buffer.getChannelData(firstChannel)
  const right = buffer.getChannelData(firstChannel + 1)
  if (!buffer.length || left?.length !== buffer.length || right?.length !== buffer.length) {
    throw new Error('Missing or incomplete stereo capture')
  }
  let peak = 0
  let sum = 0
  let nonFinite = 0
  let fullScale = 0
  let silentFrames = 0
  let silentSpans = 0
  let longestSilence = 0
  let run = 0
  for (let frame = 0; frame < buffer.length; frame++) {
    if (left[frame] === 0 && right[frame] === 0) {
      if (run === 0) silentSpans++
      silentFrames++
      longestSilence = Math.max(longestSilence, ++run)
      continue
    }
    run = 0
    for (let channel = 0; channel < 2; channel++) {
      const sample = channel === 0 ? left[frame] : right[frame]
      if (!Number.isFinite(sample)) {
        nonFinite++
        continue
      }
      peak = Math.max(peak, Math.abs(sample))
      if (Math.abs(sample) >= 1) fullScale++
      sum += sample * sample
    }
  }
  return {
    peakDbFS: nonFinite ? null : db(peak),
    rmsDbFS: nonFinite ? null : db(Math.sqrt(sum / (2 * buffer.length))),
    fullScale, nonFinite, silentFrames, silentSpans, longestSilentFrames: longestSilence
  }
}

export function compareLevels (before, after) {
  const delta = key => before[key] === null || after[key] === null ? null : after[key] - before[key]
  return { peakDb: delta('peakDbFS'), rmsDb: delta('rmsDbFS') }
}

// Equal peak and RMS can hide a different performance. Check the actual frames too.
export function baselineVariation (original, repeat, reference, buffer, firstChannel) {
  const delta = compareLevels(original, repeat)
  if (original.nonFinite || repeat.nonFinite) return { ...delta, status: 'invalid' }
  for (let channel = 0; channel < 2; channel++) {
    const samples = buffer.getChannelData(firstChannel + channel)
    const saved = reference[firstChannel + channel]
    for (let i = 0; i < samples.length; i++) {
      if (samples[i] !== saved[i]) return { ...delta, status: 'variable' }
    }
  }
  return { ...delta, status: 'identical' }
}
