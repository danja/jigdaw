// src/ops/OpDispatcher.js
//
// Every operation, once.
//
// The editor and the WebMCP surface are thin adapters over this. Neither
// implements an operation of its own, because two implementations of "add a
// connection" diverge, and the first sign is usually an undo that half works.
// The rule comes from valis, where the GTK UI and the MCP server sit on one
// OpDispatcher.
//
// The dispatcher owns the order: model first, then compile, then engine. The
// UI never reaches the engine, so a change that the compiler refuses never
// reaches the audio graph at all, and the graph that is playing is always one
// the model describes.
import { Project, changesFor } from '../model/Project.js'
import { unroutableChange, failureResult } from './ChangesetChecks.js'
import { compileGraph } from '../compiler/GraphCompiler.js'
import { EventRouter } from '../engine/EventRouter.js'
import { EngineWiring } from './EngineWiring.js'
import { ParameterOps } from './ParameterOps.js'
import { PluginEdits } from './PluginEdits.js'
import { PluginLoading } from './PluginLoading.js'
import { MissingPlugins } from './MissingPlugins.js'
import { EventDelivery } from './EventDelivery.js'
import { LatencyOps } from './LatencyOps.js'
import { expandComposites } from './CompositeExpansion.js'
import { Transport } from '../engine/Transport.js'
import { Inspections } from '../host/Inspections.js'
import { UndoHistory } from './UndoHistory.js'
import { PluginSettings } from './PluginSettings.js'
import { Versions } from './Versions.js'
import { stepLabel } from './StepLabel.js'
import { touchedTracks } from './TouchedTracks.js'
import { stampedDispatcher } from './Attribution.js'
import { changesNothing } from './SnapshotMerge.js'

/** Whether two snapshots say the same, ignoring the revision, which counts edits and not content. */
/** An edit made through a group's dispatcher after the group has ended is an edit of its own. */
const isOpen = group => group !== null && !group.closed

export class OpDispatcher {
  #project
  #engine
  #listeners = new Set()
  #nodeIds = new Map()
  // A composite plugin is one model node and several engine nodes (docs/nested-plugins.md). Its entry is held
  // here by node id, and each member's engine id by its flat id, which is the id the compiler and the engine
  // links use. `#nodeIds` keeps only plain nodes, so what read it before reads the same thing.
  #composites = new Map()
  #memberIds = new Map()
  #router = null
  #inspections

  #foreign

  // The stacks and the snapshot-to-snapshot reconciliation live in
  // UndoHistory. Which step an edit belongs to travels with the call, as `group`: a group with `spans` collects them for one
  // step, and one without records nothing, which is how undo and redo do their work without recording it.
  #history = new UndoHistory()
  // This dispatcher as withoutRecording hands it out. One for each hand (null for the person), so what is built over it can be
  // kept (Script.js). It carries the name because what an agent's script does later is still that agent's.
  #unrecorded = new Map()
  // What may refuse an agent's edit, or null (guardEdits).
  #guard = null
  // The last snapshot taken, which is still the project while the revision is the same.
  #lastSnapshot = null
  // The undo or redo in progress. A second waits for it.
  #stepping = null
  #wiringHeld = 0
  #wiring
  #latency
  #parameters
  #edits
  #loading
  // node id -> why its plugin is not there, for the nodes only keeping a place (MissingPlugins.js).
  #failures = new Map()
  #missing
  #delivery
  #versions
  #settings

  constructor ({ project = new Project(), engine = null, foreign = null, inspections = new Inspections(), alignTracks = false } = {}) {
    this.#project = project
    // Whether tracks with less latency are delayed to line up with the slowest.
    // False here so a caller that says nothing changes nothing; the page passes
    // what web/host.json and the person's own choice say.
    this.#engine = engine
    // Contract section 12. Absent by default: a host that supports no foreign
    // plugins conforms, and refusing is the safe default, so this has to be
    // handed in rather than assumed.
    this.#foreign = foreign
    // Contract section 10.3: a host SHOULD record load outcomes. Present by
    // default, unlike #foreign, because recording is what the section asks
    // for rather than an optional capability; Inspections itself no-ops
    // where there is no storage to write to (a test, a worker).
    this.#inspections = inspections
    const self = this
    this.#latency = new LatencyOps({
      get engine () { return self.#engine },
      get project () { return self.#project },
      composites: this.#composites,
      engineIdOf: id => self.#engineIdOf(id),
      compile: () => self.compile(),
      emit: event => self.#emit(event)
    }, { alignTracks })
    this.#wiring = new EngineWiring({
      get engine () { return self.#engine },
      get project () { return self.#project },
      get router () { return self.#router },
      engineIdOf: id => self.#engineIdOf(id),
      engineNode: id => self.engineNode(id),
      isComposite: id => self.#composites.has(id),
      compositeMidiEnds: (id, direction) => self.#delivery.compositeMidiEnds(id, direction),
      expand: (nodes, connections, options) => self.#expand(nodes, connections, options),
      applyTrackDelays: compiled => self.#latency.applyTrackDelays(compiled),
      audibility: () => self.audibility(),
      isMissing: id => self.#failures.has(id),
      setCompensation: map => self.#latency.setCompensation(map)
    })
    this.#parameters = new ParameterOps({
      get engine () { return self.#engine },
      nodeIds: this.#nodeIds,
      memberIds: this.#memberIds,
      composites: this.#composites,
      apply: (changes, options) => self.apply(changes, options),
      emit: event => self.#emit(event),
      engineNode: id => self.engineNode(id)
    })
    this.#edits = new PluginEdits({
      get project () { return self.#project },
      get engine () { return self.#engine },
      composites: this.#composites,
      grouped: (fn, options) => self.grouped(fn, options),
      apply: (changes, options) => self.apply(changes, options),
      addPlugin: (iri, node) => self.addPlugin(iri, node),
      setParameter: (id, symbol, value) => self.setParameter(id, symbol, value),
      getNodeState: id => self.getNodeState(id),
      engineNode: id => self.engineNode(id)
    })
    this.#delivery = new EventDelivery({
      get router () { return self.#router },
      get engine () { return self.#engine },
      get project () { return self.#project },
      nodeIds: this.#nodeIds,
      memberIds: this.#memberIds,
      composites: this.#composites,
      expand: (nodes, connections, options) => self.#expand(nodes, connections, options)
    })
    this.#loading = new PluginLoading({
      engineNode: id => self.engineNode(id),
      get engine () { return self.#engine },
      get project () { return self.#project },
      get router () { return self.#router },
      get foreign () { return self.#foreign },
      get inspections () { return self.#inspections },
      nodeIds: this.#nodeIds,
      memberIds: this.#memberIds,
      composites: this.#composites,
      apply: (changes, options) => self.apply(changes, options),
      emit: event => self.#emit(event),
      isMissing: id => self.#failures.has(id),
      claimRefusal: (trackIds, options) => self.claimRefusal(trackIds, options),
      rebuildLinks: () => self.#rebuildLinks(self.compile()),
      onLatency: (nodeId, engineId, message, outerNodeId) => self.#latency.onLatency(nodeId, engineId, message, outerNodeId)
    })
    this.#missing = new MissingPlugins({
      get project () { return self.#project },
      failures: this.#failures,
      engineNode: id => self.engineNode(id),
      apply: (changes, options) => self.apply(changes, options),
      load: (iri, options) => self.#loading.load(iri, options),
      take: (nodeId, entry) => self.#loading.take(nodeId, entry),
      release: entry => self.#loading.release(entry),
      prepareParameter: (id, symbol, value) => self.#parameters.prepareParameter(id, symbol, value),
      // The project is as it was, and what can be heard and shown of it is not.
      changed: () => self.#emit({ type: 'changed', revision: self.#project.revision, results: [], compiled: self.compile() })
    })
    this.#versions = new Versions({
      get project () { return self.#project },
      getNodeState: id => self.getNodeState(id),
      claimRefusal: (trackIds, options) => self.claimRefusal(trackIds, options),
      withoutRecording: fn => self.withoutRecording(fn),
      restore: (targetNow, options) => self.#restore(targetNow, options),
      emit: event => self.#emit(event),
      subscribe: listener => self.subscribe(listener)
    })
    this.#settings = new PluginSettings({
      get project () { return self.#project },
      engineNode: id => self.engineNode(id),
      getNodeState: id => self.getNodeState(id),
      claimRefusal: (trackIds, options) => self.claimRefusal(trackIds, options),
      grouped: (fn, options) => self.grouped(fn, options),
      withoutRecording: fn => self.withoutRecording(fn),
      restore: (targetNow, options) => self.#restore(targetNow, options),
      undo: options => self.undo(options),
      redo: options => self.redo(options),
      nextUndo: () => self.nextUndo(),
      nextRedo: () => self.nextRedo(),
      emit: event => self.#emit(event),
      subscribe: listener => self.subscribe(listener)
    })
    if (engine) {
      this.#router = new EventRouter({
        engine,
        onDropped: report => this.#emit({ type: 'dropped', ...report })
      })
    }
  }

  get router () { return this.#router }

  /**
   * Where consent for foreign plugins is recorded, or null on a host that
   * loads none. Exposed because contract section 12.4 requires a person to be
   * asked, and the asking happens in a surface rather than in here.
   */
  get foreignTrust () { return this.#foreign?.trust ?? null }

  /** The foreign side, or null on a host that loads none. */
  get foreignSupport () { return this.#foreign ?? null }

  /** The musical clock, built from the project so the two cannot disagree. */
  transport (sampleRate = this.#engine?.context?.sampleRate ?? 48000) {
    return Transport.fromProject(this.#project, sampleRate)
  }

  /**
   * Send the transport position to every plugin.
   *
   * Contract section 7: a plugin derives musical timing from this and never by
   * counting process() calls, so the host has to supply it rather than leave a
   * plugin to infer it.
   */
  sendTransport (elapsedFrames, { frame, playing = true, startBeat = 0, playedFrom } = {}) {
    if (!this.#router) return null
    const message = this.transport().messageAt(elapsedFrames, { frame, playing, startBeat, playedFrom })
    this.#router.broadcastTransport(message)
    return message
  }

  // MIDI delivery and plugin messages are in EventDelivery.js; the dispatcher keeps the names callers use.
  midiActivity (connectionId) { return this.#delivery.midiActivity(connectionId) }
  sendEvents (nodeId, events) { return this.#delivery.sendEvents(nodeId, events) }
  relayToPlugin (nodeId, payload) { return this.#delivery.relayToPlugin(nodeId, payload) }
  onPluginMessage (nodeId, handler) { return this.#delivery.onPluginMessage(nodeId, handler) }

  get project () { return this.#project }
  get revision () { return this.#project.revision }

  /** Subscribe to what happened. Returns an unsubscribe function. */
  subscribe (listener) {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  #emit (event) {
    for (const listener of this.#listeners) {
      // A listener that throws must not stop the others, or one broken panel
      // takes down the whole surface.
      try { listener(event) } catch (error) { console.error('listener failed', error) }
    }
  }

  // Latency and track alignment are in LatencyOps.js; the dispatcher keeps the names callers use.
  /** Whether tracks are aligned to one another. */
  get alignTracks () { return this.#latency.alignTracks }
  setAlignTracks (on) { this.#latency.setAlignTracks(on) }
  trackLatencies () { return this.#latency.trackLatencies() }
  trackArrivalFrames (trackId) { return this.#latency.trackArrivalFrames(trackId) }

  /** The engine node behind a flat id: a plain node, or a member of a composite. */
  #engineIdOf (flatId) {
    return this.#nodeIds.get(flatId) ?? this.#memberIds.get(flatId)
  }

  /** The nodes and connections the compiler and the engine see: composites replaced by their members. */
  #expand (nodes, connections, { bypassed = () => false } = {}) {
    return expandComposites({
      nodes: nodes.map(n => ({ id: n.id })),
      connections,
      treeOf: id => this.#composites.get(id)?.entry.tree ?? null,
      bypassed
    })
  }

  /** compileGraph over a project, after expansion. `project` may be a trial copy. */
  #compileProject (project) {
    const flat = this.#expand(project.nodes, project.connections)
    return compileGraph({ nodes: flat.nodes, connections: flat.connections }, { latencyOf: id => this.#latency.latencyOf(id) })
  }

  /**
   * What is wrong with a compiled graph that this edit is to blame for.
   *
   * A loop is refused when it is made, if its plugins hold less than a quantum. One that is there already is not a reason to
   * refuse anything else, and one being put back is not refused at all: a plugin says its latency only once it runs, so
   * just after loading it has none, and in an offline render not before the render starts. The engine puts a delay in every
   * loop (GraphCompiler, `loopDelays`), so none of these is silent meanwhile.
   */
  #newProblems (compiled, { restoring }) {
    if (compiled.ok) return []
    const lasting = compiled.errors.filter(e => e.kind !== 'undelayed-cycle')
    if (restoring) return lasting
    const already = this.compile().errors.filter(e => e.kind === 'undelayed-cycle').map(e => new Set(e.nodes))
    return compiled.errors.filter(e => e.kind !== 'undelayed-cycle' || !already.some(loop => e.nodes.every(id => loop.has(id))))
  }

  /**
   * Apply a changeset.
   *
   * Compilation happens against the result before it is committed, so a
   * changeset that would produce an uncompilable graph is refused whole. That
   * is why this is the only way in.
   *
   * `by` is the agent making the edit, null for the person at the page (Attribution.js). `group` is the open step it belongs
   * to, which only grouped() and undo hand out. `restoring` is for putting back what was accepted before (a saved session, a
   * render's copy, an undone step): see #newProblems.
   */
  apply (changes, { expectedRevision, dryRun = false, by = null, group = null, restoring = false } = {}) {
    // The person's edits have no name and are never asked about.
    if (by !== null && this.#guard) {
      const refused = this.#guard(by, touchedTracks(this.#project, changes).map(t => t.id))
      if (refused) return { ok: false, kind: 'claimed', revision: this.#project.revision, message: refused }
    }

    // Does every end of every new edge name a port that is there.
    //
    // The model checks the shape of an endpoint and cannot check more: it has
    // no profiles, deliberately, because a project is loadable before its
    // plugins are. The engine has the profiles and finds out too late, by
    // throwing IndexSizeError out of AudioNode.connect in the middle of
    // rebuilding the links, after the change was committed. So the check
    // belongs here, which is the one layer holding both.
    const unroutable = unroutableChange(changes, id => this.engineNode(id)?.profile)
    if (unroutable) {
      return { ok: false, kind: 'change', revision: this.#project.revision, message: unroutable }
    }

    try {
      // Validate the changes, without committing, so a bad change is reported
      // before anything is compiled.
      this.#project.apply(changes, { expectedRevision, dryRun: true })
    } catch (error) {
      return failureResult(error, this.#project.revision)
    }

    // Commit to a scratch project to see what the graph would become.
    const trial = this.#clone()
    trial.apply(changes)
    const compiled = this.#compileProject(trial)

    const problems = this.#newProblems(compiled, { restoring })
    if (problems.length > 0) {
      return {
        ok: false,
        kind: 'compile',
        revision: this.#project.revision,
        errors: problems,
        message: problems[0].message
      }
    }

    if (dryRun) {
      return { ok: true, applied: false, revision: this.#project.revision, compiled }
    }

    // Taken before the commit, so it is what undo restores to. Not taken for a
    // dry run, which never reaches here, and not for an edit whose group
    // records nothing: undo and redo call back into this same apply()
    // through #restoreTo, and their own reversal is not a new edit.
    const alone = !isOpen(group)
    const before = alone || group.spans ? this.#snapshot() : null

    const touchedBefore = touchedTracks(this.#project, changes)
    const result = this.#project.apply(changes, { expectedRevision })
    const touched = new Map([...touchedBefore, ...touchedTracks(this.#project, changes, result.results)].map(t => [t.id, t]))
    for (const [id, track] of touched) if (!alone) group.touched?.set(id, track)
    this.#releaseRemoved()
    this.#rebuildLinks(compiled)

    const label = stepLabel(changes)
    const after = before ? this.#snapshot() : null
    if (alone) this.#history.record([{ before, after }], label, by, [...touched.keys()])
    // One span while nobody else's edit has come between, so an undisturbed step is one difference and not many.
    else if (before && group.spans.at(-1)?.after === before) group.spans.at(-1).after = after
    else if (before) group.spans.push({ before, after })

    this.#emit({ type: 'changed', revision: result.revision, results: result.results, compiled })
    if (alone) this.#emitEdited('edit', label, by, touched)
    return { ok: true, applied: true, revision: result.revision, results: result.results, compiled }
  }

  /** The project as it is, not taken again while nothing has changed. For the history: a node's drawn position may be stale. */
  #snapshot () {
    if (this.#lastSnapshot?.revision !== this.#project.revision) this.#lastSnapshot = this.#project.snapshot()
    return this.#lastSnapshot
  }

  /**
   * One step of the history was made, taken back or brought back: who by, what, and on which tracks. Raised once per step,
   * where 'changed' is raised for every change inside it, so it is what a log of the work listens to.
   */
  #emitEdited (action, label, by, touched, mark = null) {
    this.#emit({ type: 'edited', action, label, by, tracks: [...touched.values()], revision: this.#project.revision, ...(mark ? { mark } : {}) })
  }

  /** The edit undo would take back and the one redo would bring back, as `{ label, by }` or null. */
  nextUndo () { return this.#history.nextUndo() }
  nextRedo () { return this.#history.nextRedo() }

  /** What the history holds in words, for a list of steps: see UndoHistory.labels(). */
  history () { return this.#history.labels() }

  /** Whether there is an edit to step back from. */
  canUndo () { return this.#history.canUndo() }

  /** Whether there is an edit undo last stepped back from to step forward to. */
  canRedo () { return this.#history.canRedo() }

  /**
   * Drop all undo and redo history, and the versions kept, which are of the session that has gone.
   *
   * For a caller opening a different session into this dispatcher, such as
   * web/app.js's openSession, which loads a project by clearing every node
   * and adding back what the file says. Without this, undoing straight after
   * opening a file would try to step back into whatever session was open
   * before it, node by node, restoring plugins the person just replaced.
   */
  clearHistory () {
    this.#history.clear()
    this.#versions.clear()
    this.#settings.clear()
  }

  /**
   * Step the project back to how it was before the last recorded edit.
   *
   * Async, unlike apply(): a node removed since the snapshot being restored to
   * is not data the model can conjure back, it is an instantiated plugin, and
   * bringing it back means reloading it, contract section 3.1 start to
   * finish. Most edits touch no such node and this still returns a promise,
   * so a caller does not need to know in advance which kind of edit it was
   * undoing. The stack bookkeeping and the snapshot-to-snapshot reconciliation
   * are UndoHistory's; this dispatcher is the host it calls back into.
   *
   * Only what the step changed goes back, so an edit made meanwhile or since stays. With `own`, the step is the last one
   * `by` made, whoever has worked since, and it is refused where it cannot be undone without losing their work.
   */
  async undo ({ by = null, own = false } = {}) {
    return this.#stepped('undo', by, own)
  }

  /** The inverse of undo: step forward to whatever undo last stepped back from. */
  async redo ({ by = null, own = false } = {}) {
    return this.#stepped('redo', by, own)
  }

  /** Versions of the open session: keep, list, open and forget (Versions.js). Each takes who asks, since this is not signed by Attribution.js. */
  get versions () { return this.#versions }

  /** Bring the project to what `targetNow(now)` says (UndoHistory.bring), as one step. Undo and redo wait for it as they do for each other. */
  async #restore (targetNow, { reload, ...options }) {
    while (this.#stepping) await this.#stepping
    const step = this.grouped(d => this.#history.bring(d, targetNow, { reload }), { ...options, reload })
    this.#stepping = step.then(() => {}, () => {})
    try { return await step } finally { this.#stepping = null }
  }

  async #stepped (action, by, own) {
    while (this.#stepping) await this.#stepping
    // No spans: the work of an undo is not itself recorded, while an edit somebody makes during it is.
    const group = { spans: null, touched: new Map() }
    const step = this.#history[action](stampedDispatcher(this, { group }), {
      ...(own ? { owner: by } : {}), refusal: trackIds => this.claimRefusal(trackIds, { by })
    })
    this.#stepping = step.then(() => {}, () => {})
    try {
      const result = await step
      if (result.ok) this.#emitEdited(action, result.label, by, group.touched, result.mark)
      const { mark, ...said } = result
      return said
    } finally {
      this.#stepping = null
    }
  }

  /**
   * Run fn as one undoable edit: however many edits it makes, one undo reverses them all. The snapshot is
   * taken before it starts and recorded once after it ends, and nothing inside is recorded on its own.
   * Nothing is recorded if fn changed nothing, so an empty run leaves no step to undo. A group inside a
   * group, or inside an undo, joins the one already open.
   *
   * For a script (docs/livecoding.md): the run is one group. What it schedules for later is done through
   * withoutRecording, because a performance is not a series of edits to step back over.
   *
   * The step is the edits fn makes through the dispatcher it is handed, and nothing else: loading a plugin takes seconds, and
   * what anybody else does meanwhile is a step of its own. So fn must not use the dispatcher it was called on.
   * `reload` is the plugins the step loads again to give them another state, and `mark` what its maker knows it by (UndoHistory.record).
   */
  async grouped (fn, { label = 'Several changes', by = null, group: outer = null, reload = [], mark = null } = {}) {
    if (isOpen(outer)) {
      for (const id of reload) outer.reload?.add(id)
      return fn(stampedDispatcher(this, { by, group: outer }))
    }
    const group = { spans: [], touched: new Map(), reload: new Set(reload) }
    try {
      return await fn(stampedDispatcher(this, { by, group }))
    } finally {
      const { spans } = group
      group.closed = true
      if (!changesNothing(spans, this.#snapshot())) {
        this.#history.record(spans, label, by, [...group.touched.keys()], [...group.reload], mark)
        this.#emitEdited('edit', label, by, group.touched, mark)
      }
    }
  }

  /**
   * Run fn with a dispatcher whose edits are not undo steps, for a script's scheduled firings and a sound tried before it is
   * kept. Only what goes through the dispatcher it is handed: an edit anybody else makes meanwhile is recorded as ever.
   * Inside a group it is part of the group.
   */
  async withoutRecording (fn, { by = null, group = null } = {}) {
    return fn(isOpen(group) ? stampedDispatcher(this, { by, group }) : this.#unrecordedBy(by))
  }

  #unrecordedBy (by) {
    if (!this.#unrecorded.has(by)) this.#unrecorded.set(by, stampedDispatcher(this, { by, group: { spans: null, touched: null } }))
    return this.#unrecorded.get(by)
  }

  /**
   * Have `refusal(by, trackIds)` asked before an agent's edit: it returns why that agent may not edit those tracks, or null.
   * src/mcp/TrackClaims.js is what answers. Never asked about an edit nobody signed, which is one the person made.
   */
  guardEdits (refusal) { this.#guard = refusal }

  /** Why `by` may not edit these tracks, or null: for work that takes a while and would only be refused at its end. */
  claimRefusal (trackIds, { by = null } = {}) {
    return by !== null && this.#guard ? this.#guard(by, trackIds) : null
  }

  /** A copy of the project, for trying a changeset without committing it. */
  #clone () {
    const copy = new Project()
    copy.apply(changesFor(this.#project.snapshot()))
    return copy
  }

  /** Load a plugin and add it as a node, on a track of its own unless `track` is given; PluginLoading.js has the detail. */
  addPlugin (iri, options) { return this.#loading.addPlugin(iri, options) }

  // Nodes whose plugin could not be loaded are in MissingPlugins.js; the dispatcher keeps the names callers use.
  holdPlace (iri, options) { return this.#missing.holdPlace(iri, options) }
  loadFailure (nodeId) { return this.#missing.loadFailure(nodeId) }
  missing () { return this.#missing.missing() }
  loadAgain (options) { return this.#missing.loadAgain(options) }

  // Unpacking, swapping and packing are in PluginEdits.js; the dispatcher keeps the names callers use.
  unpackComposite (nodeId, options) { return this.#edits.unpackComposite(nodeId, options) }
  swapPlugin (nodeId, iri, options) { return this.#edits.swapPlugin(nodeId, iri, options) }
  packSelection (options) { return this.#edits.packSelection(options) }

  /**
   * Let go of the engine nodes whose model nodes are gone.
   *
   * Removing a node from the model does not remove the AudioWorkletNode behind
   * it, and until this existed nothing did: a removed plugin kept running and
   * kept whatever the page had connected it to. Rebuilding links does not cover
   * it, because a node with no links is exactly the case.
   *
   * Driven by the model rather than by the change list, so it is right for any
   * route that removes a node, including a changeset that removes one as a side
   * effect of removing something else.
   */
  #releaseRemoved () {
    for (const nodeId of [...this.#failures.keys()]) if (!this.#project.node(nodeId)) this.#failures.delete(nodeId)
    if (!this.#engine) return
    for (const [nodeId, engineId] of [...this.#nodeIds]) {
      if (this.#project.node(nodeId)) continue
      try { this.#engine.remove(engineId) } catch { /* already gone */ }
      this.#nodeIds.delete(nodeId)
    }
    for (const [nodeId, composite] of [...this.#composites]) {
      if (this.#project.node(nodeId)) continue
      for (const flat of composite.flatIds) {
        try { this.#engine.remove(this.#memberIds.get(flat)) } catch { /* already gone */ }
        this.#memberIds.delete(flat)
      }
      this.#composites.delete(nodeId)
    }
  }

  /**
   * Whether each track is heard, after solo is resolved.
   *
   * Solo is resolved here because it cannot be resolved anywhere else. Whether
   * a track is heard depends on whether *any other* track is soloed, so it is a
   * property of the mix rather than of the track, and the track is the only
   * thing the engine can see one at a time.
   *
   * The rule is the one every mixer uses: if nothing is soloed, a track is heard
   * unless it is muted. If anything is soloed, only soloed tracks are heard, and
   * muting a soloed track still silences it, because a person who pressed mute
   * meant it.
   */
  audibility () {
    const tracks = this.#project.tracks
    const anySoloed = tracks.some(t => t.channel.soloed)
    return tracks.map(track => ({
      trackId: track.id,
      gain: track.channel.gain,
      pan: track.channel.pan,
      silent: track.channel.muted || (anySoloed && !track.channel.soloed)
    }))
  }
  /** Make the engine's links, strips, sends, master and routes match the model; EngineWiring has the detail. */
  #rebuildLinks (compiled) {
    // While held, nothing is connected: the single rebuild on release does it, from the model as it then stands.
    if (this.#wiringHeld > 0) return
    this.#wiring.rebuildLinks(compiled)
  }

  /**
   * Run `work` with the audio graph left unconnected, then connect everything once. Opening a session loads its
   * plugins one after another, and a plugin that is connected starts running at once, so a heavy one (a neural amp)
   * was already using the audio thread while the next plugin was still being initialised, which on a slow device
   * starved that init until it timed out. Loading first and connecting after means nothing runs until everything
   * is there. The model still changes as usual; only the engine's links wait.
   */
  async withWiringHeld (work) {
    this.#wiringHeld += 1
    try {
      return await work()
    } finally {
      this.#wiringHeld -= 1
      this.#rebuildLinks(this.compile())   // a no-op while an outer hold is still on
    }
  }



  // The parameter operations are in ParameterOps.js; the dispatcher keeps the names callers use.
  setParameter (nodeId, symbol, value, options) { return this.#parameters.setParameter(nodeId, symbol, value, options) }
  setParameters (settings, options) { return this.#parameters.setParameters(settings, options) }
  resetParameter (nodeId, symbol, options) { return this.#parameters.resetParameter(nodeId, symbol, options) }
  triggerParameter (nodeId, symbol) { return this.#parameters.triggerParameter(nodeId, symbol) }
  getNodeState (nodeId, options) { return this.#parameters.getNodeState(nodeId, options) }
  loadAsset (nodeId, key, bytes) { return this.#parameters.loadAsset(nodeId, key, bytes) }
  audioParams (nodeId, symbol) { return this.#parameters.audioParams(nodeId, symbol) }

  // Everything one plugin is set to, as one thing, and comparing two such settings by ear: PluginSettings.js.
  getPluginSettings (nodeId) { return this.#settings.read(nodeId) }
  setPluginSettings (nodeId, wanted, options) { return this.#settings.set(nodeId, wanted, options) }
  comparePlugin (nodeId, options) { return this.#settings.compare(nodeId, options) }
  comparedSide (nodeId) { return this.#settings.side(nodeId) }

  /** Set any of a track's channel strip: gain, pan, mute, solo. */
  setTrackChannel (trackId, change, options = {}) {
    return this.apply([{ op: 'setTrackChannel', track: trackId, ...change }], options)
  }

  /** The engine node behind a model node, if it has been loaded. */
  engineNode (nodeId) {
    // A composite has no engine node of its own: its entry carries the profile the rest of the host reads.
    const composite = this.#composites.get(nodeId)
    if (composite) return composite.entry
    const engineId = this.#nodeIds.get(nodeId)
    return engineId && this.#engine ? this.#engine.get(engineId) : null
  }

  /** Compile without changing anything, for diagnostics. */
  compile () {
    return this.#compileProject(this.#project)
  }
}
