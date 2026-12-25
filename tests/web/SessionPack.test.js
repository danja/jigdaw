// tests/web/SessionPack.test.js
//
// What the plugins hold goes into the file. A copy that is not the person's own save leaves the session as it was: the revision it once
// moved refused whatever an agent was measuring or exporting at the time.
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { createSessions } from '../../web/app/Sessions.js'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'
import { decodeState } from '../../src/host/StateCodec.js'
import { parseText } from '../../src/rdf/parse.js'
import { readProject } from '../../src/rdf/ProjectReader.js'

function setUp () {
  const { document } = parseHTML('<!doctype html><body></body>')
  const dispatcher = new OpDispatcher()
  dispatcher.apply([{ op: 'addTrack', id: 't' }, ...['loop', 'plain'].map(id => ({ op: 'addNode', id, track: 't', pluginIri: 'https://example.org/p/' }))])
  dispatcher.getNodeState = async id => (id === 'loop' ? { take: 7 } : null)
  const ctx = { document, $: id => document.getElementById(id), log () {}, dispatcher, media: { base: 'https://example.org/s/', heldUnderBase: () => [], creditsFor: () => [] } }
  return { dispatcher, sessions: createSessions(ctx) }
}
async function statesIn ({ bytes }) {
  const { changes } = readProject(await parseText(new TextDecoder().decode(bytes), 'https://example.org/s/'))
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
})
