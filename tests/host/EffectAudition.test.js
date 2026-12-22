// tests/host/EffectAudition.test.js
import { describe, expect, it, vi } from 'vitest'
import { startEffectAudition, stopEffectAudition } from '../../src/host/EffectAudition.js'

function fixture () {
  const project = { clips: [], nodes: [{ id: 'fx' }], connections: [] }
  const entry = { node: {}, profile: { audioInputs: 1 } }
  const dispatcher = { project, engineNode: () => entry }
  const source = { connect: vi.fn(), start: vi.fn(), stop: vi.fn(), disconnect: vi.fn() }
  const context = {
    sampleRate: 48000,
    createBuffer: vi.fn((channels, frames, rate) => {
      const samples = Array.from({ length: channels }, () => new Float32Array(frames))
      return { duration: frames / rate, getChannelData: index => samples[index] }
    }),
    createBufferSource: () => source
  }
  return { dispatcher, project, entry, context, source }
}

describe('the effect audition source', () => {
  it('uses the same audible input and song offset each time', () => {
    const first = fixture()
    const second = fixture()
    startEffectAudition(first.dispatcher, first.context, { when: 10, offset: 2.25 })
    startEffectAudition(second.dispatcher, second.context, { when: 0 })
    expect(first.source.connect).toHaveBeenCalledWith(first.entry.node, 0, 0)
    expect(first.source.start).toHaveBeenCalledWith(10, 0.25)
    expect(first.source.loop).toBe(true)
    const samples = first.source.buffer.getChannelData(0)
    expect(samples).toEqual(second.source.buffer.getChannelData(0))
    expect(samples.subarray(0, 192).some(sample => Math.abs(sample) > 0.1)).toBe(true)
    expect(samples.subarray(192).every(sample => sample === 0)).toBe(true)
    stopEffectAudition(first.source)
    expect(first.source.stop).toHaveBeenCalledOnce()
    expect(first.source.disconnect).toHaveBeenCalledOnce()
  })

  it('leaves clips, live inputs and bypassed plugins alone', () => {
    const { dispatcher, context, project } = fixture()
    expect(startEffectAudition(dispatcher, context, { when: 0, enabled: false })).toBeNull()
    project.clips.push({ muted: true })
    expect(startEffectAudition(dispatcher, context, { when: 0 })).toBeNull()
    project.clips = []
    project.nodes[0].bypassed = true
    expect(startEffectAudition(dispatcher, context, { when: 0 })).toBeNull()
    expect(context.createBuffer).not.toHaveBeenCalled()
  })
})
