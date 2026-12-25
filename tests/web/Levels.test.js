// tests/web/Levels.test.js
import { describe, it, expect } from 'vitest'
import { createLevels } from '../../web/app/Levels.js'
import { createTools } from '../../src/mcp/tools.js'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'

function setUp ({ state = 'running', ready = true, playing = true, since = 0, now = 10 } = {}) {
  const dispatcher = new OpDispatcher()
  dispatcher.apply([{ op: 'addTrack', id: 'kit', label: 'Kit' }, { op: 'addTrack', id: 'bass', label: 'Bass' }, { op: 'setTrackChannel', track: 'kit', soloed: true }])
  const asked = []
  const ctx = {
    audioContext: { state, currentTime: now },
    metering: {
      ready,
      loudness: () => ({ integratedLufs: -14 }),
      async nextReport () { ctx.audioContext.currentTime += 0.5 },
      read (id, range) { asked.push([id, range, ctx.audioContext.currentTime]); return { seconds: range.seconds, peakDbFS: -6 } }
    },
    transport: { playing: () => playing, playingSince: () => since, position: () => ({ beat: 4 }) }
  }
  const tool = createTools({ dispatcher, readLevels: createLevels(ctx, dispatcher) }).find(t => t.name === 'levels_read')
  return { ctx, dispatcher, asked, call: async input => tool.handler(input) }
}

describe('levels_read', () => {
  it('answers for the master and every track in one call, and says which are silenced', async () => {
    const { call, dispatcher } = setUp()
    const result = await call({})
    expect(result).toMatchObject({ ok: true, playing: true, beat: 4, revision: dispatcher.revision, master: { peakDbFS: -6, seconds: 3, loudness: { integratedLufs: -14 } } })
    expect(result.tracks.map(t => [t.trackId, t.label, t.silenced])).toEqual([['kit', 'Kit', false], ['bass', 'Bass', true]])
  })

  it('takes only the tracks named, and refuses one that is not there', async () => {
    const { call } = setUp()
    expect((await call({ trackIds: ['bass'] })).tracks.map(t => t.trackId)).toEqual(['bass'])
    expect(await call({ trackIds: ['ghost'] })).toMatchObject({ ok: false, error: expect.stringMatching(/Unknown track: ghost/) })
    expect(await call({ trackIds: [] })).toMatchObject({ ok: false, error: expect.stringMatching(/at least one/) })
  })

  it('listens until the time asked for has been heard when the piece has just started', async () => {
    const { call, asked } = setUp({ since: 9.5 })
    await call({ seconds: 2 })
    expect(asked[0]).toEqual(['master', { seconds: 2, since: 9.5 }, 11.5])
  })

  it('does not wait when stopped, and says that nothing was playing', async () => {
    const { call, asked } = setUp({ playing: false, since: 9.5 })
    expect((await call({ seconds: 2 })).playing).toBe(false)
    expect(asked[0]).toEqual(['master', { seconds: 2, since: 0 }, 10])
  })

  it('refuses rather than report silence when nothing could be measured', async () => {
    expect((await setUp({ state: 'suspended' }).call({})).error).toMatch(/Audio has not started/)
    expect((await setUp({ ready: false }).call({})).error).toMatch(/meters are not running/)
  })

  it('refuses a length it cannot listen for', async () => {
    const { call } = setUp()
    for (const seconds of [0, -1, 21, 'long']) expect((await call({ seconds })).error, String(seconds)).toMatch(/seconds is above 0/)
  })
})
