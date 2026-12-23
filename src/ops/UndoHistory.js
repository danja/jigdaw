// src/ops/UndoHistory.js
//
// The undo/redo stacks and the reconciliation that steps a project between
// snapshots, split out of OpDispatcher along the seam its own doc comments
// already drew: everything from "A snapshot per undoable edit" to the end of
// #restoreTo touched only these two stacks and called back into the
// dispatcher's own public apply()/addPlugin()/setParameter(), never into its
// private state directly.
//
import { clipChange, arrangementReconcile } from '../model/Project.js'
import { connectionKey } from '../model/ProjectRules.js'
import { mergeSpans, mergeStep } from './SnapshotMerge.js'

// Bounded so a long session's history is not an unbounded array of full
// project snapshots. 100 undoable edits is far past what anyone steps back
// through in one sitting, and the oldest is dropped rather than the newest.
const UNDO_LIMIT = 100

export class UndoHistory {
  #undoStack = []
  #redoStack = []
  #limit

  constructor (limit = UNDO_LIMIT) {
    this.#limit = limit
  }

  /** Whether there is an edit to step back from. */
  canUndo () { return this.#undoStack.length > 0 }

  /** Whether there is an edit undo last stepped back from to step forward to. */
  canRedo () { return this.#redoStack.length > 0 }

  /**
   * The edit undo would take back, as `{ label, by }`, or null. `by` is the agent that made it, and null for the person at
   * the page. Asked before undoing, by a caller that must not take back somebody else's work.
   */
  nextUndo () { return this.#described(this.#undoStack.at(-1)) }

  /** The edit redo would bring back, in the same form. */
  nextRedo () { return this.#described(this.#redoStack.at(-1)) }

  #described (entry) { return entry ? { label: entry.label, by: entry.by, ...(entry.mark ? { mark: entry.mark } : {}) } : null }

  /**
   * What the history holds, as the words for each edit, signed where an agent made it: `done` from the oldest to the latest (so the last is what undo would take
   * back), and `undone` from the next that redo would bring back to the furthest.
   */
  labels () {
    const words = ({ label, by }) => (by === null ? label : `${label}, by ${by}`)
    return { done: this.#undoStack.map(words), undone: [...this.#redoStack].reverse().map(words) }
  }

  /** Drop all undo and redo history. */
  clear () {
    this.#undoStack.length = 0
    this.#redoStack.length = 0
  }

  /**
   * Record a step: the spans it was made in, each the project `before` and `after`, with a few words saying what it was.
   * One span, unless somebody else edited in the middle of it. Called by OpDispatcher, never from here, because only it
   * knows whether an edit it just committed should be undoable. `tracks` is the ids of the tracks it touched, and `reload` of the plugins it
   * loaded again to give them another state, which taking it back has to do as well. `mark` is for whoever made it to know it again by.
   */
  record (spans, label = 'Edit', by = null, tracks = [], reload = [], mark = null) {
    this.#undoStack.push({ spans, label, by, tracks, reload, mark })
    if (this.#undoStack.length > this.#limit) this.#undoStack.shift()
    this.#redoStack.length = 0
  }

  /**
   * Take a step back out of the project: the last one, or with `owner` the last one that hand made, whoever has worked since.
   *
   * With an owner it is refused, changing nothing, where the step cannot come out without taking later work with it: an
   * agent must not lose somebody else's edit to correct its own. Without one, which is the person's Undo, it goes ahead.
   *
   * Async, unlike apply(): a node removed since is not data the model can conjure back, it is an instantiated plugin, and
   * bringing it back means reloading it, contract section 3.1 start to finish. Most edits touch no such node and this still
   * returns a promise, so a caller does not need to know in advance which kind of edit it was undoing.
   */
  undo (dispatcher, options) {
    return this.#step(dispatcher, this.#undoStack, this.#redoStack, { ...options, back: true })
  }

  /** The inverse of undo: put back what undo last took out, or with `owner` the last of theirs. */
  redo (dispatcher, options) {
    return this.#step(dispatcher, this.#redoStack, this.#undoStack, { ...options, back: false })
  }

  async #step (dispatcher, from, onto, { back, owner, refusal }) {
    const verb = back ? 'undo' : 'redo'
    const at = owner === undefined ? from.length - 1 : from.findLastIndex(entry => entry.by === owner)
    if (at < 0) return from.length ? { ok: false, kind: 'not-yours', message: `nothing of yours to ${verb}` } : { ok: false, message: `nothing to ${verb}` }
    const entry = from[at]
    // Before anything moves: a step taken out in several edits must not be stopped half way.
    const refused = refusal(entry.tracks)
    if (refused) return { ok: false, kind: 'claimed', message: refused }
    const merged = (now = dispatcher.project.snapshot()) => mergeSpans(entry.spans, now, { back })
    const { conflicts } = merged()
    if (owner !== undefined && conflicts.length > 0) {
      return { ok: false, kind: 'later-work', message: `"${entry.label}" cannot be ${back ? 'undone' : 'redone'} without losing later work on ${conflicts.join(', ')}` }
    }
    from.splice(at, 1)
    onto.push(entry)
    const result = await this.bring(dispatcher, now => merged(now).target, { reload: entry.reload })
    if (!result.ok) {
      onto.splice(onto.indexOf(entry), 1)
      from.splice(at, 0, entry)
      return { ok: false, kind: result.kind, message: `could not ${verb} "${entry.label}": ${result.message}` }
    }
    return { ok: true, revision: dispatcher.project.revision, label: entry.label, mark: entry.mark }
  }

  /**
   * Bring the live project to match a snapshot, reusing the same paths a
   * person or the WebMCP surface would use rather than writing the state in
   * directly, so the engine (AudioParams, the channel strip, the links) moves
   * with the model exactly as it does for any other edit. The dispatcher it is
   * handed records none of it: every apply()/addPlugin()/setParameter() call
   * this makes is the mechanism of the undo or redo, not a further edit.
   *
   * `targetNow(now)` says what the snapshot is, given the project as it is, and
   * is asked again after the plugins have loaded, because somebody may have
   * edited while they did.
   *
   * Tracks are added before any node is reloaded, because a node names its
   * track, and removed only after every node has moved off them or gone,
   * because the model refuses to remove a track with nodes on it.
   *
   * A node the target has and the present does not is reloaded from its
   * plugin IRI, the same as reopening a saved session, with its id, track,
   * settings and state preserved so the graph below still recognises it. A
   * node a reload could not restore is left out and reported nowhere further
   * than the console: its connections are skipped rather than left dangling,
   * which is one node's worth of undo history lost rather than the whole
   * step refused for a plugin that may no longer be reachable.
   *
   * A plugin is given its own state only as it loads, so the ones in `reload` are taken out and loaded again. So is one whose id is another
   * plugin's now, which an undo followed by a different edit can make it. Used by undo, by redo and by going to a version (Versions.js).
   */
  async bring (dispatcher, targetNow, { reload = [] } = {}) {
    const current = dispatcher.project.snapshot()
    let target = targetNow(current)
    const wanted = new Map(target.nodes.map(n => [n.id, n]))
    const staying = current.nodes.filter(n => wanted.get(n.id)?.pluginIri === n.pluginIri && !reload.includes(n.id))
    const currentIds = new Set(staying.map(n => n.id))
    const currentTrackIds = new Set(current.tracks.map(t => t.id))

    const toAddTracks = target.tracks.filter(t => !currentTrackIds.has(t.id))
    if (toAddTracks.length > 0) {
      dispatcher.apply(toAddTracks.map(t => ({ op: 'addTrack', id: t.id, label: t.label, channel: t.channel, freezeState: t.freezeState, routedAudioMuted: t.routedAudioMuted, renderLatencySeconds: t.renderLatencySeconds })))
    }

    // The ones to be loaded again go last, by themselves: their joins, their automation and what plays into them go with them, and are no
    // part of the change being made, so they are put back before the target is worked out again.
    const again = n => wanted.get(n.id)?.pluginIri === n.pluginIri
    const leaving = current.nodes.filter(n => !currentIds.has(n.id))
    let whole = null
    for (const nodes of [leaving.filter(n => !again(n)), leaving.filter(again)]) {
      if (nodes.length === 0) continue
      whole = dispatcher.project.snapshot()
      const removed = dispatcher.apply(nodes.map(({ id }) => ({ op: 'removeNode', id })))
      if (!removed.ok) return removed
    }
    const without = leaving.some(again) ? { ...dispatcher.project.snapshot(), nodes: whole.nodes } : null
    const present = () => {
      const now = dispatcher.project.snapshot()
      return without ? mergeStep(without, whole, now).target : now
    }

    for (const node of target.nodes) {
      if (currentIds.has(node.id)) continue
      const result = await dispatcher.addPlugin(node.pluginIri, {
        id: node.id, label: node.label, track: node.track, settings: node.settings, state: node.state, bypassed: node.bypassed
      })
      if (!result.ok) {
        // Its place comes back without it, to be loaded again, so what it was joined to and set to is not lost.
        dispatcher.holdPlace(node.pluginIri, {
          reason: result.message, id: node.id, label: node.label, track: node.track, settings: node.settings, state: node.state, bypassed: node.bypassed
        })
        continue
      }
      // addNode writes settings into the model; it does not push them to
      // the engine's AudioParams, the same reason openSession pushes each
      // one through setParameter after loading rather than trusting the op.
      for (const [symbol, value] of Object.entries(node.settings ?? {})) {
        dispatcher.setParameter(node.id, symbol, value)
      }
    }

    target = targetNow(present())
    const keep = new Set(target.nodes.map(n => n.id))
    const reconcile = dispatcher.project.nodes.filter(n => !keep.has(n.id)).map(n => ({ op: 'removeNode', id: n.id }))
    for (const node of target.nodes) {
      const live = dispatcher.project.node(node.id)
      if (!live) continue
      for (const [symbol, value] of Object.entries(node.settings ?? {})) {
        if (live.settings.get(symbol) !== value) dispatcher.setParameter(node.id, symbol, value)
      }
      // A setting the target does not have was not set then, so it goes
      // back to the default. Walking only the target's settings missed
      // exactly the first change ever made to a parameter.
      for (const symbol of [...live.settings.keys()]) {
        if (!(symbol in (node.settings ?? {}))) dispatcher.resetParameter(node.id, symbol)
      }
      if (live.track !== node.track) reconcile.push({ op: 'moveNodeToTrack', id: node.id, track: node.track })
      if ((live.bypassed === true) !== (node.bypassed === true)) reconcile.push({ op: 'setNode', id: node.id, bypassed: node.bypassed === true })
    }

    // Every track the target has now exists. Its channel is always fully
    // populated: Project.js merges the default in on addTrack, so a field
    // compared here is never missing on one side only.
    const liveIdsAfterReload = new Set(dispatcher.project.nodes.map(n => n.id))
    for (const track of target.tracks) {
      const live = dispatcher.project.track(track.id)
      if (!live) continue
      const c = track.channel
      const l = live.channel
      if (c.gain !== l.gain || c.pan !== l.pan || c.muted !== l.muted || c.soloed !== l.soloed) {
        reconcile.push({ op: 'setTrackChannel', track: track.id, ...c })
      }
      // An input naming a node a reload could not restore is dropped rather
      // than refusing the whole step, the same as a connection to one.
      const input = id => (id !== null && liveIdsAfterReload.has(id) ? id : null)
      if (live.label !== track.label || live.freezeState !== track.freezeState || live.midiInput !== input(track.midiInput) ||
          live.audioInput !== input(track.audioInput) || live.routedAudioMuted !== track.routedAudioMuted ||
          live.renderLatencySeconds !== track.renderLatencySeconds) {
        reconcile.push({
          op: 'setTrack', id: track.id, label: track.label, freezeState: track.freezeState ?? null,
          midiInput: input(track.midiInput), audioInput: input(track.audioInput),
          routedAudioMuted: track.routedAudioMuted ?? false, renderLatencySeconds: track.renderLatencySeconds ?? 0
        })
      }
    }

    // Connection identity is the connection's own id, stable across a
    // project's history whether or not the connection itself survives, so
    // diffing by id is exact rather than a comparison of shape.
    const liveIds = new Set(dispatcher.project.nodes.map(n => n.id))
    const joins = c => `${connectionKey(c)} ${c.delayFrames}`
    const targetConns = new Map(target.connections.map(c => [c.id, c]))
    // One whose id has since been given to another edge is that other edge, and goes.
    const currentConnIds = new Set(dispatcher.project.connections.filter(c => { const t = targetConns.get(c.id); return t && joins(t) === joins(c) }).map(c => c.id))
    for (const { id } of dispatcher.project.connections) {
      if (!currentConnIds.has(id)) reconcile.push({ op: 'removeConnection', id })
    }
    // A connection that stays can still have had its note range changed, which is one Op and not a new edge.
    const liveConnections = new Map(dispatcher.project.connections.map(c => [c.id, c]))
    for (const connection of target.connections) {
      const live = liveConnections.get(connection.id)
      if (live && (live.lowNote !== connection.lowNote || live.highNote !== connection.highNote)) {
        reconcile.push({ op: 'setConnection', id: connection.id, lowNote: connection.lowNote ?? null, highNote: connection.highNote ?? null })
      }
    }
    for (const connection of target.connections) {
      if (currentConnIds.has(connection.id)) continue
      // Both ends must actually be loaded, the same guard openSession
      // applies: a connection to a node a reload could not restore would
      // refuse the whole reconciliation for the sake of one plugin.
      if (!liveIds.has(connection.from.node) || !liveIds.has(connection.to.node)) continue
      reconcile.push({
        op: 'addConnection',
        id: connection.id,
        from: connection.from,
        to: connection.to,
        signalKind: connection.signalKind,
        delayFrames: connection.delayFrames,
        ...(connection.lowNote === undefined ? {} : { lowNote: connection.lowNote }),
        ...(connection.highNote === undefined ? {} : { highNote: connection.highNote })
      })
    }

    if (JSON.stringify(dispatcher.project.snapshot().transport) !== JSON.stringify(target.transport)) {
      reconcile.push({ op: 'setTransport', ...target.transport })
    }

    // Clips are data, so a clip that differs is replaced whole under its own
    // id: exact, and one rule rather than one per field. Before tracks are
    // removed, which would take their clips with them.
    const liveClips = new Map(dispatcher.project.snapshot().clips.map(c => [c.id, c]))
    const targetClips = new Map(target.clips.map(c => [c.id, c]))
    for (const [id, clip] of liveClips) {
      const wanted = targetClips.get(id)
      if (!wanted || JSON.stringify(wanted) !== JSON.stringify(clip)) reconcile.push({ op: 'removeClip', id, force: true })
    }
    for (const [id, clip] of targetClips) {
      const live = liveClips.get(id)
      if (!live || JSON.stringify(live) !== JSON.stringify(clip)) reconcile.push(clipChange(clip))
    }

    // Master, sends, outputs, markers, regions and envelopes: data, so
    // replaced whole under their own ids. After the nodes exist, which an
    // envelope names, and before tracks go, which a send or an output names.
    reconcile.push(...arrangementReconcile(dispatcher.project.snapshot(), target))

    // Last, once every node has moved off or gone.
    const keepTracks = new Set(target.tracks.map(t => t.id))
    for (const { id } of dispatcher.project.tracks) {
      if (!keepTracks.has(id)) reconcile.push({ op: 'removeTrack', id })
    }

    // Applied even when empty, so a step that changed nothing else (every
    // difference already handled by setParameter above) still commits,
    // recompiles and emits 'changed': the UI redraws from this, not from
    // undo()/redo() themselves.
    return dispatcher.apply(reconcile)
  }
}
