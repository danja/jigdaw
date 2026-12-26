// src/ops/PluginLoading.js
//
// Loading a plugin into the project: fetch and instantiate it through the engine (or its foreign adapter), add the model node and its track in
// one changeset, then let the dispatcher's maps and links know about it. A composite is adopted under one model node with its members keyed by
// flat id (docs/nested-plugins.md). Loading reaches the network and can fail slowly, which does not sit well inside an atomic changeset, so it
// happens first and the node id joins the two halves. The dispatcher owns the model, the engine and the order; this is handed what it needs:
//
//   engine, project, router, foreign, inspections      read each time (an engine or a router may not exist)
//   nodeIds, memberIds, composites                     the dispatcher's maps from model nodes to engine nodes
//   apply(changes), emit(event), rebuildLinks()        the one way to change the model, the event stream, and compile then wire
//   onLatency(nodeId, engineId, message, outerNodeId)  a processor reporting a new latency
import { carriesNotes } from '../engine/EventRouter.js'
import { flatIdOf } from './CompositeExpansion.js'
import { decodeState } from '../host/StateCodec.js'
import { MASTER_TRACK } from '../model/ArrangementOps.js'
import { compatible, inputsOf, outputsOf, isMidiSignal } from '../model/Endpoints.js'
import { inSignalOrder } from './OpenProject.js'

export class PluginLoading {
  #host

  constructor (host) { this.#host = host }

  /**
   * Load a plugin and add a node for it.
   *
   * `id` names the node rather than letting one be minted, which is what
   * reopening a saved project needs: the connections in the file name the nodes
   * they join, so a node that came back under a different name would be joined
   * to nothing. The model tracks ids it did not mint, so a later minted id
   * cannot collide with one restored here.
   *
   * Everything else is passed through to addNode rather than enumerated here.
   * It used to list the fields it forwarded, and the day a node gained a channel
   * strip that list was silently one field short: a saved mix was written
   * correctly, read correctly, and dropped on the way back in.
   *
   * Without a `track` the plugin gets a new track of its own, named after it,
   * in the same changeset, so dropping an instrument in makes a sound without a
   * second step. A plugin that accepts MIDI becomes that new track's MIDI
   * input, since it is the only node there for notes to go to. On an existing
   * track which node takes the notes is a person's call, and is left as it is.
   *
   * `append` puts it after what is on its track, or on the master, joined to it,
   * in the same changeset. It is what a person loading one plugin after another
   * and an agent doing the same both mean. Without it the caller joins it, as
   * reopening a session does.
   */
  async addPlugin (iri, { position, append = false, by, group, ...node } = {}) {
    // Asked before the fetch, which can take many seconds, and again by the edit after it.
    const refused = node.track ? this.#host.claimRefusal([node.track], { by }) : null
    if (refused) return { ok: false, kind: 'claimed', message: refused }
    const found = await this.load(iri, { state: node.state })
    if (!found.ok) return found
    const { entry } = found

    const label = node.label ?? entry.profile.label
    const changes = []
    let newTrack = null
    if (node.track === undefined || node.track === null) {
      newTrack = this.#host.project.nextId('track')
      changes.push({ op: 'addTrack', id: newTrack, label })
    }
    const nodeId = node.id ?? this.#host.project.nextId('node')
    changes.push({ op: 'addNode', ...node, id: nodeId, track: node.track ?? newTrack, pluginIri: iri, label })
    if (newTrack && (entry.profile.accepts ?? []).some(carriesNotes)) {
      changes.push({ op: 'setTrack', id: newTrack, midiInput: nodeId })
    }
    if (append && node.track) changes.push(...this.#joinTo(node.track, nodeId, entry.profile))

    const result = this.#host.apply(changes, { by, group })
    if (!result.ok) {
      // The model refused it, so the engine must not keep it either.
      this.release(entry)
      return result
    }

    this.take(nodeId, entry)
    if (position) this.#host.project.moveNode(nodeId, position.x, position.y)
    const trackId = node.track ?? newTrack
    this.#host.emit({ type: 'plugin-added', nodeId, trackId, entry })
    const joined = changes.find(change => change.op === 'addConnection')?.from.node ?? null
    return { ...result, nodeId, trackId, entry, joined }
  }

  /** What puts a plugin after the last one on a track or on the master. Nothing where neither end has a port for the other. */
  #joinTo (track, nodeId, profile) {
    const { project } = this.#host
    const profileOf = id => this.#host.engineNode(id)?.profile
    const onTrack = project.nodes.filter(existing => existing.track === track)
    const into = inputsOf(profile).filter(port => port.portSymbol === undefined)
    const join = (previous, from, to) => from && to && compatible(from, to)
      ? [{ op: 'addConnection', from: { node: previous.id, portIndex: from.portIndex }, to: { node: nodeId, portIndex: to.portIndex }, signalKind: from.kind }]
      : []

    // Only where there is a port at each end: an instrument after a reverb is a second sound, not the reverb's next step.
    if (track !== MASTER_TRACK) {
      const previous = inSignalOrder(onTrack, project.connections).at(-1)
      return previous ? join(previous, outputsOf(profileOf(previous.id))[0], into[0]) : []
    }

    if (!(profile.audioInputs > 0)) return []
    if (project.master.audioInput === null) return [{ op: 'setMaster', audioInput: nodeId }]
    const ids = new Set(onTrack.map(existing => existing.id))
    const connections = project.connections.filter(edge =>
      !isMidiSignal(edge.signalKind) && ids.has(edge.from.node) && ids.has(edge.to.node))
    const active = new Set([project.master.audioInput])
    for (const id of active) {
      for (const edge of connections) if (edge.from.node === id) active.add(edge.to.node)
    }
    const previous = inSignalOrder(onTrack.filter(existing => active.has(existing.id)), connections).at(-1)
    // Nobody can say what ports a missing plugin has. It is on the master's path, so it is joined at its main output, and
    // loading it again says so if that does not fit (MissingPlugins.js).
    const from = previous && this.#host.isMissing(previous.id)
      ? { portIndex: 0, kind: into.find(port => !isMidiSignal(port.kind))?.kind }
      : outputsOf(profileOf(previous?.id)).find(port => !isMidiSignal(port.kind))
    return join(previous, from, into.find(port => from?.kind && compatible(from, port)))
  }

  /**
   * Fetch and instantiate one plugin, for a node to be put in front of. `{ ok: true, entry }`, or why not, with `quietUrl` when it
   * was given up because its host stopped answering.
   */
  async load (iri, { state = null } = {}) {
    if (!this.#host.engine) throw new Error('no engine: this dispatcher can edit a project but not play it')
    try {
      // One dispatcher, two load paths, and the branch is here rather than in
      // the callers, none of whom need to know which kind they have: a person
      // loading one, a session opening, undo, a copy of a track, a render. A
      // foreign plugin is instantiated by its own adapter, once it has been
      // agreed to, and handed to the engine already built; everything after
      // that is identical.
      // The state, if this node came from a reopened session, is the
      // string jig:nodeState holds; the engine wants the real
      // structured-cloneable value a stateful plugin's own processor reads,
      // which is what it was before saveSession stringified it for RDF.
      // The model, just below, keeps the string form: writing it back out
      // unchanged is what makes a session that is never touched again save
      // byte for byte the same.
      const held = decodeState(state)
      const entry = await this.#host.engine.addPlugin(iri, { state: held }).catch(error => {
        if (error.name !== 'ForeignFound' || !this.#host.foreign) throw error
        return this.#addForeign(iri, held)
      })
      this.#host.inspections.record({ iri, outcome: 'loaded' })
      return { ok: true, entry }
    } catch (error) {
      // A ConsentRequired carries what a person has to be asked, so it travels
      // out intact rather than being flattened into a message. Contract section
      // 12.4: the asking happens where a person is, not in here.
      if (error.name === 'ConsentRequired') {
        return { ok: false, kind: 'consent', request: error.request, message: error.message }
      }
      // Contract section 10.3: a failed load is a recorded result, not only a
      // rejected promise. Not for ConsentRequired above: nothing was actually
      // attempted yet, so there is nothing to have observed.
      this.#host.inspections.record({ iri, outcome: `failed: ${error.message}` })
      return {
        ok: false, kind: 'load', step: error.step ?? null, message: error.message,
        ...(error.cause?.name === 'TimeoutError' && error.cause.url ? { quietUrl: error.cause.url } : {})
      }
    }
  }

  /** Let go of a plugin that was loaded and is not going to be used. */
  release (entry) {
    for (const id of entry.composite ? entry.members.map(m => m.entry.id) : [entry.id]) this.#host.engine.remove(id)
  }

  /** Put a loaded plugin behind the model node it is for, and wire it in. */
  take (nodeId, entry) {
    if (entry.composite) { this.adoptComposite(nodeId, entry); return }
    this.#host.nodeIds.set(nodeId, entry.id)
    // The links were rebuilt inside that apply, when this node was in the model
    // and not yet in #nodeIds, so nothing could be wired to it. For a connection
    // that is harmless and expected, because the other end arrives later anyway.
    // For the path to the speakers it is not: a plugin loaded on its own would
    // be silent until some unrelated edit happened to rebuild the links.
    this.#host.rebuildLinks()
    // Listen from the moment it is loaded, not from the moment it is wired.
    this.#host.router?.observe(entry.id)
    // Hear latency changes the same way. Foreign nodes are excluded: a WAM
    // speaks its own latency protocol over the same port (no fromFrame), and
    // WamModule already consumes it.
    if (entry.profile.kind !== 'foreign') {
      this.#host.engine.onMessage(entry.id, message => {
        if (message?.type === 'latency') this.#host.onLatency(nodeId, entry.id, message)
      })
    }
  }

  /**
   * Take a loaded composite into the graph under one model node. Its members are engine nodes keyed by flat id,
   * and everything the model says about the node (settings, bypass, track) is read through the composite's
   * exposed ports and boundary, never by reaching a member directly.
   */
  adoptComposite (nodeId, entry) {
    const flatIds = []
    for (const { path, entry: member } of entry.members) {
      const flat = flatIdOf(nodeId, path)
      flatIds.push(flat)
      this.#host.memberIds.set(flat, member.id)
    }
    this.#host.composites.set(nodeId, { entry, flatIds })
    this.#host.rebuildLinks()
    for (const [i, { entry: member }] of entry.members.entries()) {
      this.#host.router?.observe(member.id)
      this.#host.engine.onMessage(member.id, message => {
        if (message?.type === 'latency') this.#host.onLatency(flatIds[i], member.id, message, nodeId)
      })
    }
  }

  /**
   * Fetch a foreign profile, load it through its adapter, and adopt it.
   *
   * Private because there must be exactly one way into running foreign code,
   * and it is the branch in load above.
   */
  async #addForeign (iri, state) {
    const loaded = await this.#host.foreign.add(iri, this.#host.engine.context, { state })
    return this.#host.engine.adopt({
      iri,
      profile: loaded.profile,
      node: loaded.node,
      ready: loaded.ready
    })
  }
}
