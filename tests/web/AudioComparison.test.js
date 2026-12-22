// tests/web/AudioComparison.test.js
import { expect, it } from 'vitest'
import { createAudioComparison } from '../../web/app/AudioComparison.js'
import { createTools } from '../../src/mcp/tools.js'
import { Project } from '../../src/model/Project.js'

const input = { trackId: 'bass', gain: 0.5, fromBeat: 1, toBeat: 2 }
function setup (render) {
  const project = new Project()
  project.apply([{ op: 'addTrack', id: 'bass' }])
  const dispatcher = { project }
  const context = {
    sampleRate: 48000,
    createBuffer (channels, frames, rate) {
      const data = Array.from({ length: channels }, () => new Float32Array(frames))
      expect(rate).toBe(this.sampleRate)
      return { copyToChannel: (samples, channel) => data[channel].set(samples) }
    }
  }
  const ctx = { engine: { context }, bounce: { render } }
  const comparison = createAudioComparison(ctx, dispatcher)
  const tools = createTools({ dispatcher, comparison })
  return { project, call: (name, args) => tools.find(t => t.name === name).handler(args) }
}

it('refuses invalid ranges and stale revisions before rendering', async () => {
  const { call } = setup(() => { throw new Error('unexpected render') })
  for (const [extra, reason] of [[{ fromBeat: 2 }, 'increasing'], [{ toBeat: 5000 }, '600 seconds'], [{ toBeat: 300 }, '120 seconds'],
    [{ expectedRevision: -1 }, 'Stale'], [{ gain: -1 }, 'non-negative'], [{ trackId: 'missing' }, 'Unknown track']]) {
    expect(await call('audio_compare', { ...input, ...extra })).toMatchObject({ ok: false, error: expect.stringContaining(reason) })
  }
})

it('measures track and master in one pass without applying an edit', async () => {
  let passes = 0
  const { call } = setup(({ comparison }) => {
    passes++
    expect(comparison).toEqual({ trackId: 'bass' })
    const master = new Float32Array(24000).fill(0.5)
    const track = new Float32Array(24000).fill(0.25)
    return {
      errors: [],
      buffer: { length: 24000, sampleRate: 48000, numberOfChannels: 4, getChannelData: index => index < 2 ? master : track }
    }
  })
  const { gain, ...range } = input
  const result = await call('audio_measure', range)
  expect(result.ok).toBe(true)
  expect(result.master.peakDbFS).toBeCloseTo(-6.0206, 4)
  expect(result.track.peakDbFS).toBeCloseTo(-12.0412, 4)
  expect(passes).toBe(1)
})

it('detects performance changes even when both level measurements agree', async () => {
  const captures = []
  const { call, project } = setup(({ comparison, snapshot }) => {
    captures.push({ comparison, snapshot })
    const master = new Float32Array(24000)
    const track = new Float32Array(24000)
    master[0] = 0.25
    track[captures.length === 2 ? 10 : 0] = 0.5
    return {
      errors: [],
      buffer: {
        sampleRate: 48000, numberOfChannels: 4, length: master.length,
        getChannelData: channel => channel < 2 ? master : track
      }
    }
  })
  const result = await call('audio_compare', input)
  expect(result.ok, result.error).toBe(true)
  expect(result.variation.track).toEqual({ status: 'variable', peakDb: 0, rmsDb: 0 })
  expect(result.variation.master.status).toBe('identical')
  expect(captures.map(c => c.comparison.changes)).toEqual([undefined, undefined, result.changes])
  expect(captures.every(c => c.snapshot === captures[0].snapshot)).toBe(true)
  expect(project.revision).toBe(result.revision)
})

it('refuses ambiguous, empty or unrelated edits before an offline render', async () => {
  const { call } = setup(() => { throw new Error('unexpected render') })
  const edit = { op: 'setTrackChannel', track: 'bass', gain: 1 }
  for (const [changes, reason] of [[[], 'nonempty'], [[{ ...edit, op: 'removeTrack' }], 'setTrackChannel'],
    [[{ ...edit, muted: 'false' }], 'Invalid channel'], [[{ ...edit, pan: 2 }], 'pan']]) {
    const result = await call('audio_compare', { ...input, gain: undefined, changes })
    expect(result.error).toContain(reason)
  }
  expect((await call('audio_compare', { ...input, changes: [edit] })).error).toContain('not both')
})

it('rejects partial renders and a project changed during rendering', async () => {
  const { call } = setup(() => ({ errors: ['missing source'] }))
  expect(await call('audio_compare', input)).toEqual({ ok: false, error: 'missing source' })
  const changed = setup(() => changed.project.apply([{ op: 'addTrack' }]))
  expect((await changed.call('audio_compare', input)).error).toContain('changed during comparison')
})

it('cancels a pending capture without leaving an auditionable result', async () => {
  const { call } = setup(() => { throw new Error('unexpected render') })
  const result = call('audio_compare', input)
  expect((await call('audio_preview', { action: 'cancel' })).ok).toBe(true)
  expect((await result).error).toMatch(/abort/i)
  expect((await call('audio_preview', { action: 'after' })).error).toContain('expired')
})
