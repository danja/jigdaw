// src/host/EffectAudition.js
import { inSignalOrder } from '../ops/OpenProject.js'

/**
 * Feed a short repeatable burst to the first effect in a clipless session.
 * The burst is an audition source, so it must never be mixed with saved clips
 * or a live input. The offset is measured from the song's beat zero.
 */
export function startEffectAudition (dispatcher, context, { when, offset = 0, enabled = true }) {
  const { project } = dispatcher
  if (!enabled || project.clips.length) return null
  const first = inSignalOrder(project.nodes, project.connections)[0]
  if (!first || first.bypassed || project.connections.some(c => c.to.node === first.id)) return null
  const entry = dispatcher.engineNode(first.id)
  if (!entry?.node || !(entry.profile.audioInputs > 0)) return null

  const { sampleRate } = context
  const buffer = context.createBuffer(2, sampleRate, sampleRate)
  // Starting from the same seed gives live playback and the bounce the same input.
  let state = 1
  for (let channel = 0; channel < 2; channel++) {
    const samples = buffer.getChannelData(channel)
    for (let i = 0; i < Math.floor(sampleRate * 0.004); i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      samples[i] = (state / 0x80000000 - 1) * Math.exp(-500 * i / sampleRate)
    }
  }
  const source = context.createBufferSource()
  source.buffer = buffer
  source.loop = true
  source.connect(entry.node, 0, 0)
  source.start(when, offset % buffer.duration)
  return source
}

export function stopEffectAudition (source) {
  if (!source) return
  try { source.stop() } catch { /* already stopped */ }
  source.disconnect()
}
