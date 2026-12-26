// src/ops/MissingPlugins.js
//
// A node whose plugin could not be loaded keeps its place: its settings, its state, its joins, its envelopes and its track. It makes
// no sound and is stepped over in the signal (EngineWiring.js), it is saved like any other, and it can be loaded again when its host
// is back. Left out of the session instead, a plugin host being down for a minute would cost the plugin for good at the next save.
//
// Why it is missing is not part of the project: it is about this page and this moment, so nothing here is saved, undone or given a
// revision. The dispatcher hands over what this needs:
//
//   project, engineNode(id)      what is there, and what has loaded
//   failures                     node id -> { message, trying }, the nodes keeping a place
//   apply(changes, options)      the one way to change the model
//   load(iri, options), take(nodeId, entry), release(entry)   PluginLoading.js: fetch one, put it behind a node, let one go
//   prepareParameter(nodeId, symbol, value), changed()
import { unroutableChange } from './ChangesetChecks.js'

/**
 * The plugin hosts that went quiet during one opening. Each quiet load is waited out for some seconds (src/host/PatientFetch.js),
 * so once a host has been waited for, the rest of what it serves is not asked for: ten plugins would be ten waits.
 */
export class QuietHosts {
  #origins = new Set()

  /** Remember the host a failed load says went quiet. */
  note (result) {
    if (result.quietUrl) this.#origins.add(new URL(result.quietUrl).origin)
  }

  /** Why not to ask for this plugin, or null. */
  reason (iri) {
    const { origin } = new URL(iri)
    return this.#origins.has(origin) ? `${origin} had already stopped answering, so ${iri} was not asked for` : null
  }
}

export class MissingPlugins {
  #host

  constructor (host) { this.#host = host }

  /** Add a node without its plugin. `reason` is why there is none, for whoever looks. */
  holdPlace (iri, { reason, by, group, ...node }) {
    if (typeof reason !== 'string' || reason === '') throw new Error('holdPlace needs the reason the plugin is missing')
    const { failures } = this.#host
    // Before the change, because applying it wires the graph and this node has to be stepped over.
    failures.set(node.id, { message: reason, trying: null })
    const result = this.#host.apply([{ op: 'addNode', ...node, pluginIri: iri }], { by, group })
    if (!result.ok) failures.delete(node.id)
    return result
  }

  /** Why a node's plugin is not there, or null when it is. */
  loadFailure (nodeId) { return this.#host.failures.get(nodeId)?.message ?? null }

  /** The nodes keeping a place, in the project's order. */
  missing () {
    return this.#host.project.nodes
      .filter(n => this.#host.failures.has(n.id))
      .map(n => ({ nodeId: n.id, label: n.label ?? null, plugin: n.pluginIri, why: this.loadFailure(n.id) }))
  }

  /**
   * Try missing plugins again: `nodeIds`, or all of them. Not an edit, since the project says the same before and after.
   * Returns `{ ok, loaded, missing, notSet }`: the ids that loaded, those that still have not with the reason (and, for a foreign
   * plugin nobody has agreed to, the `request` to put to a person), and any setting the
   * plugin would not take. `ok` is false only for a node that is not there or is not missing, and then nothing is tried.
   */
  async loadAgain ({ nodeIds = this.missing().map(m => m.nodeId), onLoading = () => {} } = {}) {
    for (const id of nodeIds) {
      if (!this.#host.project.node(id)) return { ok: false, kind: 'change', message: `no such node: ${id}` }
      if (!this.#host.failures.has(id)) return { ok: false, kind: 'change', message: `${id} is loaded already` }
    }
    const quiet = new QuietHosts()
    const loaded = []
    const missing = []
    const notSet = []
    for (const [at, id] of nodeIds.entries()) {
      const failure = this.#host.failures.get(id)
      // Taken out, or loaded by somebody else, while the ones before it were tried.
      if (!failure) continue
      const { pluginIri } = this.#host.project.node(id)
      onLoading(pluginIri, at + 1, nodeIds.length)
      // Two people asking at once are asking for one load.
      failure.trying ??= this.#tryOne(id, failure, quiet).finally(() => { failure.trying = null })
      const result = await failure.trying
      if (result.ok) { loaded.push(id); notSet.push(...result.notSet) } else missing.push({ nodeId: id, why: result.message, ...(result.request ? { request: result.request } : {}) })
    }
    return { ok: true, loaded, missing, notSet }
  }

  async #tryOne (id, failure, quiet) {
    const { failures, project } = this.#host
    const node = project.node(id)
    const waited = quiet.reason(node.pluginIri)
    const found = waited ? { ok: false, message: waited } : await this.#host.load(node.pluginIri, { state: node.state })
    quiet.note(found)
    // The same id may be a different plugin by now, so it is this failure that has to be there still.
    if (failures.get(id) !== failure) {
      if (found.ok) this.#host.release(found.entry)
      return { ok: false, message: 'it was taken out of the project while it was loading' }
    }
    const refused = found.ok ? this.#misfit(id, found.entry.profile) : found.message
    if (refused) {
      if (found.ok) this.#host.release(found.entry)
      failure.message = refused
      this.#host.changed()
      return { ok: false, message: refused, request: found.request }
    }

    failures.delete(id)
    this.#host.take(id, found.entry)
    const notSet = []
    for (const [symbol, value] of project.node(id).settings) {
      try {
        this.#host.prepareParameter(id, symbol, value).push()
      } catch (error) { notSet.push(`${id}.${symbol}: ${error.message}`) }
    }
    this.#host.changed()
    return { ok: true, notSet }
  }

  /** What was joined to the place while nobody could say what ports it had, and cannot be, in words, or null. */
  #misfit (id, profile) {
    const { project } = this.#host
    const joined = [
      ...project.connections.filter(c => c.from.node === id || c.to.node === id).map(c => ({ op: 'addConnection', ...c })),
      ...project.tracks.filter(t => t.audioInput === id).map(t => ({ op: 'setTrack', audioInput: id })),
      ...(project.master.audioInput === id ? [{ op: 'setMaster', audioInput: id }] : [])
    ]
    const message = unroutableChange(joined, other => (other === id ? profile : this.#host.engineNode(other)?.profile))
    return message && `it loads, but it does not fit what it is joined to: ${message}`
  }
}
