// src/host/Templates.js
//
// Sessions kept in this browser to start new ones from. A template is a session as saved (Turtle, or a zip with
// its audio and layout), under a name (KeptStore.js). Unlike the handoff it stays until it is removed, and nothing
// opens one but a person's choice: a template is data, and a page that started a session with sound on its own
// would be refused by the browser anyway.
import { createKeptStore, keptName } from './KeptStore.js'

export { NAME_LIMIT } from './KeptStore.js'

/** A template's name as stored: spaces squeezed, 1 to 60 characters. Throws otherwise. */
export const templateName = name => keptName(name, 'a template')

export function createTemplates (options = {}) {
  const store = createKeptStore({ database: 'jigdaw-templates', store: 'templates', what: 'a template', ...options })
  return {
    list: store.list,
    remove: store.remove,

    /** Keep a session under a name, replacing any template of that name. `{ kind: 'turtle' | 'zip', bytes }`. */
    async save (name, { kind, bytes }) {
      templateName(name)
      if (!(bytes instanceof Uint8Array) || (kind !== 'turtle' && kind !== 'zip')) throw new Error('a template needs kind and bytes')
      return store.save(name, { kind, bytes })
    },

    /** `{ kind, bytes }`, or null when there is no such template. */
    async get (name) {
      const record = await store.get(name)
      return record ? { kind: record.kind, bytes: record.bytes } : null
    }
  }
}
