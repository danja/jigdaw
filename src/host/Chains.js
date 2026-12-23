// src/host/Chains.js
//
// The plugin chains kept in this browser: take one off a track, list them, put one on a track. Both the page and the agents' tools work
// through this, so a chain an agent keeps is one the person has. What a chain is, and how it is joined to a track, is src/ops/TrackChain.js.
import { createKeptStore } from './KeptStore.js'
import { encodeState } from './StateCodec.js'
import { chainOf, useChain } from '../ops/TrackChain.js'
import { parseText } from '../rdf/parse.js'
import { writeProject } from '../rdf/ProjectWriter.js'
import { readProject } from '../rdf/ProjectReader.js'

const refused = message => ({ ok: false, kind: 'change', message })

/** `iri` is what a chain's file is named by, and what anything relative in it is under. */
export function createChains ({ iri, ...options }) {
  const store = createKeptStore({ database: 'jigdaw-chains', store: 'chains', what: 'a chain', ...options })
  const listeners = new Set()
  const changed = () => { for (const listener of listeners) listener() }

  return {
    subscribe (listener) { listeners.add(listener); return () => listeners.delete(listener) },

    /** `[{ name, plugins, plays, effects, drums, by }]`, by name: the plugins' labels in signal order, and who kept it (null for the person). */
    async list () {
      return (await store.list()).map(({ savedAt, ...rest }) => rest)
    },

    /** Keep the plugins on a track, as they are now. A name already taken is refused: this outlasts the session, and there is no undo. */
    async keep (dispatcher, trackId, { name, effectsOnly = false, by = null }) {
      try {
        // Asked before anything is awaited, so that a track with nothing on it is said at once.
        const { project } = dispatcher
        const profileOf = id => dispatcher.engineNode(id)?.profile
        chainOf(project, trackId, { name, profileOf, effectsOnly })
        const states = new Map(await Promise.all(project.nodes.filter(n => n.track === trackId)
          .map(async ({ id, state }) => [id, encodeState(await dispatcher.getNodeState(id)) ?? state])))
        const { project: chain, about } = chainOf(project, trackId, { name, profileOf, states, effectsOnly })
        const kept = await store.save(name, { turtle: writeProject(chain, { iri }) }, { about: { ...about, by }, replace: false })
        if (kept === null) return refused(`there is already a chain called ${name.trim()}`)
        changed()
        return { ok: true, name: kept, ...about }
      } catch (error) { return refused(error.message) }
    },

    /** Put one on a track: useChain, with the chain found by its name. */
    async use (dispatcher, name, options = {}) {
      let read
      try {
        const record = await store.get(name)
        if (!record) return refused(`no chain called ${name}`)
        read = readProject(await parseText(record.turtle, iri))
      } catch (error) { return refused(error.message) }
      return useChain(dispatcher, read, { ...options, name })
    },

    async remove (name) {
      await store.remove(name)
      changed()
    }
  }
}
