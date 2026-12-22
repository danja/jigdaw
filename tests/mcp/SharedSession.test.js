// tests/mcp/SharedSession.test.js
//
// Two agents and a person on one session, through the tools as they are registered.
import { describe, it, expect, beforeEach } from 'vitest'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'
import { SharedSession, MAX_MESSAGE } from '../../src/mcp/SharedSession.js'
import { registerTools } from '../../src/mcp/adapter.js'

let d
let now
let shared
let surface
beforeEach(() => {
  now = 1000
  d = new OpDispatcher()
  shared = new SharedSession(d, { now: () => now, waitMs: 40 })
  surface = registerTools({ dispatcher: d, shared, target: {} }).surface
})
const as = by => (name, input) => surface.call(name, input, { by })
const drums = (...args) => as('drums')(...args)
const bass = (...args) => as('bass')(...args)

describe('what each has done', () => {
  it('says who, what, where and at which revision', async () => {
    const { trackId } = await drums('track_add', { label: 'Kit' })
    d.setTrackChannel(trackId, { gain: 0.5 })
    const seen = await bass('session_activity')
    expect(seen.you).toBe('bass')
    expect(seen.agents.map(a => a.name)).toEqual(['drums'])
    expect(seen.entries).toEqual([
      { seq: 1, kind: 'edit', by: 'drums', action: 'edit', what: 'Add a track', tracks: [{ id: trackId, label: 'Kit' }], revision: 1 },
      { seq: 2, kind: 'edit', by: 'person', action: 'edit', what: 'Change level, pan, mute or solo', tracks: [{ id: trackId, label: 'Kit' }], revision: 2 }
    ])
  })

  it('gives each agent only what it has not had, and any of it again when asked', async () => {
    await drums('track_add', {})
    expect((await bass('session_activity')).entries).toHaveLength(1)
    expect((await bass('session_activity')).entries).toEqual([])
    expect((await as('keys')('session_activity')).entries).toHaveLength(1)
    expect((await bass('session_activity', { after: 0 })).entries).toHaveLength(1)
  })

  it('makes a drag one entry, with how many steps it took', async () => {
    const { trackId } = await drums('track_add', {})
    for (let i = 0; i < 30; i++) d.setTrackChannel(trackId, { gain: i / 30 })
    const { entries } = await bass('session_activity')
    expect(entries).toHaveLength(2)
    expect(entries[1]).toMatchObject({ by: 'person', times: 30, revision: 31 })
  })

  it('pages a long log, and says when some of it was let go', async () => {
    for (let i = 0; i < 260; i++) { shared.say('drums', `a${i}`); shared.say('bass', `b${i}`) }
    const first = await as('keys')('session_activity')
    expect(first.entries).toHaveLength(100)
    expect(first.more).toBe(400)
    expect(first.missed).toBe(true)
    const second = await as('keys')('session_activity')
    expect(second.entries[0].seq).toBe(first.after + 1)
    expect(second.missed).toBeUndefined()
  })

  it('forgets an agent that has not called for a while, but not one in the middle of a call', async () => {
    await drums('status')
    let finish
    const long = shared.during('bass', 'plugin_load', () => new Promise(resolve => { finish = resolve }))
    now += 11 * 60 * 1000
    expect(shared.agents()).toEqual([{ name: 'bass', secondsSinceLastCall: 660, doing: ['plugin_load'] }])
    finish({})
    await long
    expect(shared.agents()).toEqual([{ name: 'bass', secondsSinceLastCall: 0 }])
  })
})

describe('waiting for somebody else', () => {
  it('comes back when they act, and not for the caller\'s own work', async () => {
    let back = false
    const waiting = bass('session_activity', { wait: true }).then(r => { back = true; return r })
    await bass('track_add', {})
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(back).toBe(false)
    shared.say(null, 'half time, please')
    expect((await waiting).entries.map(e => e.by)).toEqual(['bass', 'person'])
  })

  it('gives up after its time with nothing', async () => {
    expect((await bass('session_activity', { wait: true })).entries).toEqual([])
  })
})

describe('being told', () => {
  it('says on any result that there is something unread, until it is read', async () => {
    await drums('track_add', {})
    await drums('session_say', { text: 'I am on the kit' })
    const result = await bass('track_add', {})
    expect(result.ok).toBe(true)
    expect(result.unread).toEqual({ messages: 1, edits: 1, readWith: 'session_activity' })
    expect((await bass('session_activity')).unread).toBeUndefined()
    expect((await bass('status')).unread).toBeUndefined()
  })

  it('never counts an agent\'s own work, and says nothing to the console', async () => {
    expect((await drums('track_add', {})).unread).toBeUndefined()
    expect((await surface.call('status')).unread).toBeUndefined()
  })

  it('refuses a message with nothing in it, or too much', async () => {
    expect((await bass('session_say', { text: '  ' })).ok).toBe(false)
    expect((await bass('session_say', {})).ok).toBe(false)
    expect((await bass('session_say', { text: 'x'.repeat(MAX_MESSAGE + 1) })).error).toMatch(/at most 2000/)
    expect(shared.latest).toBe(0)
  })
})

describe('undo with others about', () => {
  it('takes back an agent\'s own last edit', async () => {
    await bass('track_add', {})
    expect((await bass('history_undo')).ok).toBe(true)
    expect(d.project.tracks).toEqual([])
    expect((await bass('history_redo')).ok).toBe(true)
  })

  it('refuses the person\'s, and another agent\'s, changing nothing and saying whose it was', async () => {
    d.apply([{ op: 'addTrack', label: 'Mine' }])
    const person = await bass('history_undo')
    expect(person).toMatchObject({ ok: false, kind: 'not-yours' })
    expect(person.error).toMatch(/"Add a track", was made by the person at the page/)
    await drums('track_add', {})
    expect((await bass('history_undo')).error).toMatch(/made by drums/)
    expect(d.project.tracks).toHaveLength(2)
  })

  it('goes ahead when told to, and for the person\'s own console', async () => {
    await drums('track_add', {})
    expect((await bass('history_undo', { whose: 'anyone' })).ok).toBe(true)
    expect((await bass('history_redo')).error).toMatch(/made by drums/)
    expect((await surface.call('history_redo')).ok).toBe(true)
    expect((await bass('history_undo', { whose: 'everyone' })).error).toMatch(/"mine" or "anyone"/)
  })
})

describe('taking turns', () => {
  /** A host whose plugin load lasts until it is let go, inside a group as a track copy's is. */
  function slowHost () {
    let release
    const gate = new Promise(resolve => { release = resolve })
    const order = []
    const loadPlugin = (iri, { by }) => d.grouped(async g => {
      g.apply([{ op: 'addTrack', id: 'half' }])
      order.push('loading')
      await gate
      g.apply([{ op: 'setTrack', id: 'half', label: 'whole' }])
      order.push('loaded')
      return { ok: true, nodeId: 'n', trackId: 'half', entry: { profile: { label: 'x', ports: [] }, ready: { latencyFrames: 0 } } }
    }, { by, label: 'Load' })
    surface = registerTools({ dispatcher: d, shared, loadPlugin, onPanic: async () => { order.push('panic') }, target: {} }).surface
    return { release, order }
  }

  it('keeps one agent\'s edit out of another\'s undo step', async () => {
    const { release } = slowHost()
    const load = drums('plugin_load', { iri: 'https://x.test/p/' })
    const add = bass('track_add', { label: 'Bass' })
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(d.project.tracks).toHaveLength(1)
    release()
    await Promise.all([load, add])
    expect(d.history().done).toEqual(['Load, by drums', 'Add a track, by bass'])
  })

  it('lets a read and a panic through meanwhile', async () => {
    const { release, order } = slowHost()
    const load = drums('plugin_load', { iri: 'https://x.test/p/' })
    expect((await bass('status')).ok).toBe(true)
    expect((await bass('transport_panic')).ok).toBe(true)
    expect(order).toEqual(['loading', 'panic'])
    release()
    await load
  })

  it('goes on to the next edit after one that failed', async () => {
    const failed = shared.inTurn(async () => { throw new Error('no') })
    await expect(failed).rejects.toThrow('no')
    expect((await bass('track_add', {})).ok).toBe(true)
  })
})

describe('one session behind every agent\'s tools', () => {
  it('gives the same session id and revision to all, and each its own name', async () => {
    const [a, b, console] = [await drums('status'), await bass('status'), await surface.call('status')]
    expect(a.sessionId).toBe(b.sessionId)
    expect(console.sessionId).toBe(a.sessionId)
    expect([a.you, b.you, console.you]).toEqual(['drums', 'bass', undefined])
  })

  it('says so on a host with no log', async () => {
    const { createTools } = await import('../../src/mcp/tools.js')
    const tools = Object.fromEntries(createTools({ dispatcher: d }).map(t => [t.name, t.handler]))
    expect((await tools.session_activity()).error).toMatch(/no shared log/)
    expect((await tools.session_say({ text: 'x' })).error).toMatch(/no shared log/)
  })
})
