// tests/mcp/TrackClaims.test.js
//
// Claims between agents, through the tools and the dispatcher as they are registered: every way an agent can reach a track, and
// that a person working alone, or beside agents, is never asked.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'
import { openProject } from '../../src/ops/OpenProject.js'
import { SharedSession } from '../../src/mcp/SharedSession.js'
import { registerTools } from '../../src/mcp/adapter.js'
import { signedDispatcher } from '../../src/ops/Attribution.js'

const MINUTE = 60 * 1000
let d, now, shared, surface
beforeEach(() => {
  now = 1000
  d = new OpDispatcher()
  shared = new SharedSession(d, { now: () => now, waitMs: 40 })
  surface = registerTools({ dispatcher: d, shared, target: {} }).surface
  d.apply([{ op: 'addTrack', id: 'kit', label: 'Kit' }, { op: 'addTrack', id: 'low', label: 'Bass' }])
})
const drums = (name, input) => surface.call(name, input, { by: 'drums' })
const bass = (name, input) => surface.call(name, input, { by: 'bass' })
const person = (name, input) => surface.call(name, input)
const held = () => shared.claims().map(c => `${c.id}:${c.by}`)

describe('a person working alone', () => {
  it('is never asked about: nothing looks at claims for an edit nobody signed', async () => {
    const alone = new OpDispatcher()
    const guard = vi.fn(() => 'refused')
    alone.guardEdits(guard)
    expect(alone.apply([{ op: 'addTrack', id: 'a' }]).ok).toBe(true)
    expect(alone.setTrackChannel('a', { gain: 0.5 }).ok).toBe(true)
    await alone.grouped(g => { expect(g.apply([{ op: 'addTrack', id: 'b' }]).ok).toBe(true) })
    await alone.withoutRecording(g => { expect(g.setTrackChannel('b', { gain: 0.2 }).ok).toBe(true) })
    expect((await alone.undo()).ok).toBe(true)
    expect((await alone.redo()).ok).toBe(true)
    expect((await openProject(alone, { changes: [{ op: 'addTrack', id: 'c' }] })).ok).toBe(true)
    expect(alone.claimRefusal(['c'])).toBeNull()
    expect(guard).not.toHaveBeenCalled()
  })

  it('has no claims, and none in what the tools say or what is saved', async () => {
    expect(shared.claims()).toEqual([])
    expect(JSON.stringify(await person('status'))).not.toMatch(/claim/)
    const before = JSON.stringify(d.project.snapshot())
    await drums('track_claim', { trackIds: ['kit'] })
    expect(JSON.stringify(d.project.snapshot())).toBe(before)
    expect(d.history().done).toHaveLength(1)
  })
})

describe('a claimed track', () => {
  beforeEach(async () => { expect(await drums('track_claim', { trackIds: ['kit'] })).toMatchObject({ ok: true, claimed: [{ id: 'kit', label: 'Kit' }] }) })

  it('refuses another agent, naming the holder, and not the holder, another track or the person', async () => {
    const refused = await bass('track_set_channel', { trackId: 'kit', gain: 0.5 })
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/Kit is claimed by drums, so nothing was changed on it/)
    expect(d.project.track('kit').channel.gain).toBe(1)
    expect((await drums('track_set_channel', { trackId: 'kit', gain: 0.6 })).ok).toBe(true)
    expect((await bass('track_set_channel', { trackId: 'low', gain: 0.7 })).ok).toBe(true)
    expect((await person('track_set_channel', { trackId: 'kit', gain: 0.8 })).ok).toBe(true)
    expect(d.setTrackChannel('kit', { gain: 0.9 }).ok).toBe(true)
  })

  it('refuses a changeset that touches it at all, and what is on it', async () => {
    const { clipId } = await drums('clip_add', { trackId: 'kit', startBeat: 0, lengthBeats: 4 })
    expect((await bass('clip_remove', { clipId })).ok).toBe(false)
    expect((await bass('clip_add', { trackId: 'kit', startBeat: 4, lengthBeats: 4 })).ok).toBe(false)
    const agent = signedDispatcher(d, 'bass')
    const both = agent.apply([{ op: 'setTrackChannel', track: 'low', gain: 0.1 }, { op: 'setTrack', id: 'kit', label: 'Mine' }])
    expect(both).toMatchObject({ ok: false, kind: 'claimed' })
    expect(d.project.track('low').channel.gain).toBe(1)
  })

  it('refuses an undo that would reach into it, whole, and lets the person undo', async () => {
    await drums('track_release')
    await bass('track_set_channel', { trackId: 'kit', gain: 0.5 })
    await drums('track_claim', { trackIds: ['kit'] })
    for (const whose of ['mine', 'anyone']) {
      expect((await bass('history_undo', { whose })).error).toMatch(/claimed by drums/)
    }
    expect(d.project.track('kit').channel.gain).toBe(0.5)
    expect((await d.undo()).ok).toBe(true)
    expect(d.project.track('kit').channel.gain).toBe(1)
    expect((await bass('history_redo')).error).toMatch(/claimed by drums/)
  })

  it('refuses it to a step made of several edits', async () => {
    await drums('track_release')
    await signedDispatcher(d, 'bass').grouped(g => {
      g.apply([{ op: 'setTrackChannel', track: 'low', gain: 0.3 }])
      g.apply([{ op: 'setTrackChannel', track: 'kit', gain: 0.3 }])
    })
    await drums('track_claim', { trackIds: ['kit'] })
    expect((await bass('history_undo')).error).toMatch(/claimed by drums/)
    expect([d.project.track('low').channel.gain, d.project.track('kit').channel.gain]).toEqual([0.3, 0.3])
  })

  it('refuses what an agent\'s script does later, and not what the person\'s does', async () => {
    const later = {}
    for (const by of ['bass', null]) {
      const through = by === null ? d : signedDispatcher(d, by)
      await through.grouped(async group => { later[by] = () => group.withoutRecording(g => g.setTrackChannel('kit', { gain: 0.4 })) })
    }
    expect(await later.bass()).toMatchObject({ ok: false, kind: 'claimed' })
    expect((await later.null()).ok).toBe(true)
  })

  it('refuses a plugin before fetching it', async () => {
    const addPlugin = vi.fn()
    const loading = new OpDispatcher({ project: d.project, engine: { context: {}, addPlugin, get () {}, nodes: () => [] } })
    loading.guardEdits((by, ids) => (ids.includes('kit') && by !== 'drums' ? 'claimed by drums' : null))
    expect(await loading.addPlugin('https://example.org/p/', { track: 'kit', by: 'bass' })).toMatchObject({ ok: false, kind: 'claimed' })
    expect(addPlugin).not.toHaveBeenCalled()
  })

  it('refuses another agent opening a session over it, changing nothing', async () => {
    const opened = await openProject(d, { changes: [{ op: 'addTrack', id: 'new' }] }, { by: 'bass' })
    expect(opened.ok).toBe(false)
    expect(opened.errors[0]).toMatch(/claimed by drums/)
    expect(d.project.tracks.map(t => t.id)).toEqual(['kit', 'low'])
  })

  it('goes with its track, so a session the person opens starts with none even where an id is used again', async () => {
    expect((await openProject(d, { changes: [{ op: 'addTrack', id: 'kit', label: 'Another' }] })).ok).toBe(true)
    expect(held()).toEqual([])
  })
})

describe('who holds what', () => {
  it('claims all or none, and says who has the one in the way', async () => {
    await drums('track_claim', { trackIds: ['kit'] })
    expect((await bass('track_claim', { trackIds: ['low', 'kit'] })).error).toMatch(/Kit is claimed by drums/)
    expect((await bass('track_claim', { trackIds: ['low', 'ghost'] })).error).toBe('no such track: ghost')
    expect(held()).toEqual(['kit:drums'])
    for (const trackIds of [undefined, [], 'kit', [1]]) expect((await bass('track_claim', { trackIds })).ok).toBe(false)
  })

  it('covers the master', async () => {
    await drums('track_claim', { trackIds: ['master'] })
    expect(signedDispatcher(d, 'bass').apply([{ op: 'setMaster', gain: 0.5 }]).message).toMatch(/Master is claimed by drums/)
    expect(d.apply([{ op: 'setMaster', gain: 0.5 }]).ok).toBe(true)
  })

  it('is seen by the others, once, and by whoever asks who is here', async () => {
    await drums('track_claim', { trackIds: ['kit'] })
    await drums('track_claim', { trackIds: ['kit'] })
    expect((await bass('status')).unread).toMatchObject({ messages: 0, edits: 1, claims: 1 })
    const { agents, entries } = await bass('session_activity')
    expect(agents).toMatchObject([{ name: 'drums', claimed: [{ id: 'kit', label: 'Kit' }] }])
    expect(entries.filter(e => e.kind === 'claim')).toMatchObject([{ by: 'drums', action: 'claim', tracks: [{ id: 'kit' }] }])
  })

  it('is given up by its holder or ended by the person, and by nobody else', async () => {
    await drums('track_claim', { trackIds: ['kit', 'low'] })
    expect((await bass('track_release', { trackIds: ['kit'] })).released).toEqual([])
    expect((await drums('track_release', { trackIds: ['kit'] })).released).toEqual([{ id: 'kit', label: 'Kit' }])
    expect(held()).toEqual(['low:drums'])
    shared.release(null, ['low'])
    expect(held()).toEqual([])
    expect(shared.entries().at(-1)).toMatchObject({ kind: 'claim', by: 'person', action: 'release' })
  })

  it('lapses when its holder has gone quiet, and not while it is in the middle of something', async () => {
    await drums('track_claim', { trackIds: ['kit'] })
    now += 9 * MINUTE
    expect((await bass('track_set_channel', { trackId: 'kit', gain: 0.5 })).ok).toBe(false)
    await shared.during('drums', 'plugin_load', async () => {
      now += 11 * MINUTE
      expect(held()).toEqual(['kit:drums'])
    })
    now += 10 * MINUTE
    expect((await bass('track_set_channel', { trackId: 'kit', gain: 0.5 })).ok).toBe(true)
    expect(held()).toEqual([])
  })

  it('is for a named agent: the person needs none', async () => {
    expect((await person('track_claim', { trackIds: ['kit'] })).error).toMatch(/needs none/)
    expect((await person('track_release')).ok).toBe(false)
  })
})
