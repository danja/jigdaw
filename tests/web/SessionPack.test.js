// tests/web/SessionPack.test.js
//
// What the plugins hold goes into the file. A copy that is not the person's own save leaves the session as it was: the revision it once
// moved refused whatever an agent was measuring or exporting at the time.
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { createSessions } from '../../web/app/Sessions.js'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'
import { decodeState } from '../../src/host/StateCodec.js'
import { readZip } from '../../src/host/Zip.js'
import { unpackSession } from '../../src/host/SessionArchive.js'
import { parseText } from '../../src/rdf/parse.js'
import { readProject } from '../../src/rdf/ProjectReader.js'

function setUp () {
  const { document } = parseHTML('<!doctype html><body></body>')
  const dispatcher = new OpDispatcher()
  dispatcher.apply([{ op: 'addTrack', id: 't' }, ...['loop', 'plain'].map(id => ({ op: 'addNode', id, track: 't', pluginIri: 'https://example.org/p/' }))])
  dispatcher.getNodeState = async id => (id === 'loop' ? { take: 7 } : null)
  const held = ['a.wav', 'a.wav.freesound-1.ttl', 'b.wav', 'b.wav.freesound-2.ttl'].map(n => `https://example.org/s/media/${n}`)
  const ctx = { document, $: id => document.getElementById(id), log () {}, dispatcher, media: { base: 'https://example.org/s/', ofSession: () => held, creditsFor: iris => held.filter(h => h.endsWith('.ttl') && iris.some(i => h.startsWith(i))), get: () => ({ bytes: new Uint8Array(3) }) } }
  return { dispatcher, sessions: createSessions(ctx) }
}
const inside = async bytes => unpackSession(await readZip(bytes))
async function statesIn ({ bytes }) {
  const { changes } = readProject(await parseText((await inside(bytes)).turtle, 'https://example.org/s/'))
  return Object.fromEntries(changes.filter(c => c.op === 'addNode').map(c => [c.id, c.state ? decodeState(c.state) : null]))
}

describe('packing a session', () => {
  it('writes what each plugin holds now, and as a copy changes nothing', async () => {
    const { dispatcher, sessions } = setUp()
    const { revision } = dispatcher
    expect(await statesIn(await sessions.pack({ recorded: false }))).toEqual({ loop: { take: 7 }, plain: null })
    expect(dispatcher.revision).toBe(revision)
    expect(dispatcher.project.node('loop').state ?? null).toBeNull()
  })

  it('as the person\'s own save keeps it in the session too', async () => {
    const { dispatcher, sessions } = setUp()
    expect(await statesIn(await sessions.pack())).toEqual({ loop: { take: 7 }, plain: null })
    expect(decodeState(dispatcher.project.node('loop').state)).toEqual({ take: 7 })
  })
  it('keeps the audio no clip plays, which only an export leaves out, credits and all', async () => {
    const { dispatcher, sessions } = setUp()
    dispatcher.apply([{ op: 'addClip', track: 't', kind: 'audio', startBeat: 0, lengthBeats: 1, source: 'https://example.org/s/media/a.wav', offsetSeconds: 0 }])
    const saved = await sessions.pack({ recorded: false })
    expect([...(await inside(saved.bytes)).media.keys()]).toEqual(['media/a.wav', 'media/a.wav.freesound-1.ttl', 'media/b.wav', 'media/b.wav.freesound-2.ttl'])
    expect(saved).toMatchObject({ audioFiles: 2, leftOut: 0 })
    const exported = await sessions.pack({ recorded: false, usedOnly: true })
    expect([...(await inside(exported.bytes)).media.keys()]).toEqual(['media/a.wav', 'media/a.wav.freesound-1.ttl'])
    expect(exported).toMatchObject({ audioFiles: 1, leftOut: 1 })
  })
})
