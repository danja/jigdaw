// tests/web/AudioComparison.test.js
import { expect, it } from 'vitest'
import { createAudioComparison, loudnessMatch } from '../../web/app/AudioComparison.js'
import { createTools } from '../../src/mcp/tools.js'
import { Project } from '../../src/model/Project.js'

const input = { trackId: 'bass', gain: 0.5, fromBeat: 1, toBeat: 2 }
function setup (render) {
  const project = new Project()
  project.apply([{ op: 'addTrack', id: 'bass' }])
  const dispatcher = { project, audibility: () => project.tracks.map(t => ({ trackId: t.id, silent: t.channel.muted })) }
  const played = []
  const context = {
    sampleRate: 48000,
    state: 'running',
    destination: 'speakers',
    createGain: () => ({ gain: { value: 1 }, connect (to) { this.to = to }, disconnect () {} }),
    createBufferSource: () => ({ connect (level) { this.level = level }, start () { played.push(this) }, stop () { this.onended() } }),
    createBuffer (channels, frames, rate) {
      const data = Array.from({ length: channels }, () => new Float32Array(frames))
      expect(rate).toBe(this.sampleRate)
      return { copyToChannel: (samples, channel) => data[channel].set(samples) }
    }
  }
  const ctx = { engine: { context }, bounce: { render } }
  const comparison = createAudioComparison(ctx, dispatcher)
  const tools = createTools({ dispatcher, comparison })
  return { project, played, call: (name, args) => tools.find(t => t.name === name).handler(args) }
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
    expect(comparison).toEqual({ trackIds: ['bass'] })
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

it('measures every track from one render, or those asked for, each from its own channels', async () => {
  const asked = []
  const { call, project } = setup(({ comparison }) => {
    asked.push(comparison.trackIds)
    const level = channel => channel < 2 ? 0.5 : [0.1, 0.2, 0.4][['bass', 'kit', 'pad'].indexOf(comparison.trackIds[(channel >> 1) - 1])]
    return {
      errors: [],
      buffer: { length: 24000, sampleRate: 48000, numberOfChannels: 2 * (comparison.trackIds.length + 1), getChannelData: c => new Float32Array(24000).fill(level(c)) }
    }
  })
  project.apply([{ op: 'addTrack', id: 'kit', label: 'Kit' }, { op: 'addTrack', id: 'pad' }, { op: 'setTrackChannel', track: 'pad', muted: true }])
  const range = { fromBeat: 1, toBeat: 2 }
  const all = await call('audio_measure', range)
  expect(all.ok, all.error).toBe(true)
  expect(all.tracks.map(t => [t.trackId, t.silenced, Number((10 ** (t.peakDbFS / 20)).toFixed(3))])).toEqual([['bass', false, 0.1], ['kit', false, 0.2], ['pad', true, 0.4]])
  expect(all.tracks[1].label).toBe('Kit')
  const some = await call('audio_measure', { ...range, trackIds: ['pad', 'bass'] })
  expect(some.tracks.map(t => t.trackId)).toEqual(['pad', 'bass'])
  expect(asked, 'one render a call').toEqual([['bass', 'kit', 'pad'], ['pad', 'bass']])
  for (const [extra, reason] of [[{ trackIds: ['ghost'] }, 'Unknown track: ghost'], [{ trackIds: [] }, 'at least one'], [{ trackIds: ['kit'], trackId: 'kit' }, 'not both']]) {
    expect(await call('audio_measure', { ...range, ...extra })).toMatchObject({ ok: false, error: expect.stringContaining(reason) })
  }
})

it('refuses more sound than a page should hold at once, and says how long would do', async () => {
  const { call, project } = setup(() => { throw new Error('unexpected render') })
  project.apply(Array.from({ length: 9 }, (_, i) => ({ op: 'addTrack', id: `t${i}` })))
  // Ten tracks and the master, at 120 bpm: 43 seconds is 86 beats.
  expect((await call('audio_measure', { fromBeat: 0, toBeat: 100 })).error).toContain('at most 43 seconds')
  expect((await call('audio_measure', { fromBeat: 0, toBeat: 86 })).error).toBe('unexpected render')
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
  expect(result.delta.master).toEqual({ peakDb: 0, rmsDb: 0, integratedLu: 0 })
  expect(result.before.track.loudness.truePeakDbTP).toBeCloseTo(-6.02, 1)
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

/** Renders of a 1 kHz tone, at `after` for the pass that holds the edit and `before` for the others. */
const tones = (before, after) => ({ comparison }) => {
  const level = comparison.changes ? after : before
  const tone = Float32Array.from({ length: 24000 }, (_, n) => level * Math.sin(2 * Math.PI * n / 48))
  return { errors: [], buffer: { length: 24000, sampleRate: 48000, numberOfChannels: 4, getChannelData: () => tone } }
}

it('previews at the level of the mix, or with the louder one turned down to the other', async () => {
  const { call, played } = setup(tones(0.25, 0.5))
  const { previewId, matchGainDb, error } = await call('audio_compare', { ...input, gain: 2 })
  expect(error).toBeUndefined()
  expect(matchGainDb.before).toBe(0)
  expect(matchGainDb.after).toBeCloseTo(-6.02, 2)
  const level = () => played.at(-1).level
  expect(await call('audio_preview', { action: 'after', previewId })).toEqual({ ok: true, action: 'after', gainDb: 0 })
  expect(level().gain.value).toBe(1)
  expect((await call('audio_preview', { action: 'after', previewId, matchLoudness: true })).gainDb).toBe(matchGainDb.after)
  expect(level().gain.value).toBeCloseTo(0.5, 3)
  expect(level().to).toBe('speakers')
  await call('audio_preview', { action: 'before', previewId, matchLoudness: true })
  expect(level().gain.value).toBe(1)
  expect((await call('audio_preview', { action: 'after', previewId, matchLoudness: 'yes' })).error).toMatch(/true or false/)
})

it('turns neither up, whichever is louder', () => {
  const at = integratedLufs => ({ loudness: { integratedLufs } })
  expect(loudnessMatch(at(-10), at(-14))).toEqual({ before: -4, after: 0 })
  expect(loudnessMatch(at(-14), at(-10))).toEqual({ before: 0, after: -4 })
  expect(loudnessMatch(at(null), at(-10))).toBeNull()
})

it('refuses to match with silence, and still plays it as it is', async () => {
  const { call } = setup(tones(0.25, 0))
  const { previewId, matchGainDb } = await call('audio_compare', { ...input, gain: 0 })
  expect(matchGainDb).toBeNull()
  expect((await call('audio_preview', { action: 'before', previewId, matchLoudness: true })).error).toMatch(/cannot be matched/)
  expect((await call('audio_preview', { action: 'before', previewId })).ok).toBe(true)
})
