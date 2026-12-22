// src/mcp/tools/revisionTools.js
import { ok, failed } from './Result.js'

const WAIT_MS = 10000

export function revisionTools (dispatcher, shared) {
  // Every agent's tools are built apart (adapter.js), and they are all on one session.
  let sessionId = shared?.id
  function cursor () {
    sessionId ??= crypto.randomUUID()
    return { sessionId, revision: dispatcher.revision }
  }

  const tool = {
    name: 'revision_wait',
    description: 'Wait up to ten seconds for the project revision to change. Pass sessionId and revision from status or the last wait result. Re-read the project if either changes. To learn who changed it and what they did, use session_activity.',
    inputSchema: {
      type: 'object',
      properties: { sessionId: { type: 'string' }, revision: { type: 'integer', minimum: 0 } },
      required: ['sessionId', 'revision']
    },
    async handler ({ sessionId: knownSession, revision: knownRevision } = {}) {
      if (typeof knownSession !== 'string' || !knownSession || !Number.isSafeInteger(knownRevision) || knownRevision < 0) {
        return failed('Supply sessionId and revision from status')
      }
      const current = cursor()
      const changed = () => {
        const latest = cursor()
        return ok({ ...latest, changed: knownSession !== latest.sessionId || knownRevision !== latest.revision })
      }
      if (knownSession !== current.sessionId || knownRevision !== current.revision) return changed()
      return new Promise(resolve => {
        const unsubscribe = dispatcher.subscribe(() => {
          if (dispatcher.revision !== knownRevision) finish()
        })
        const timer = setTimeout(finish, WAIT_MS)
        function finish () {
          clearTimeout(timer)
          unsubscribe()
          resolve(changed())
        }
      })
    }
  }
  return { cursor, tool }
}
