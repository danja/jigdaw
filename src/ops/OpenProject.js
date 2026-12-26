// src/ops/OpenProject.js
//
// Replace whatever is open with a project that ProjectReader has read. The one
// sequence behind opening a saved file and opening a preset, so a test that
// loads every bundled preset exercises the same code a person's click does.

import { QuietHosts } from './MissingPlugins.js'
import { Project } from '../model/Project.js'
import { arrangementReconcile } from '../model/ArrangementOps.js'

/**
 * The nodes in the order signal flows through them: every node after the ones
 * feeding it, ties kept in the order given.
 *
 * A graph has no order of its own, and the rack stacks nodes in the order they
 * were added, so without this a session opened as the reader happened to list
 * it: alphabetically, which put a plate reverb above the synth feeding it. A
 * node in a feedback loop has no position after all of its sources, so what a
 * cycle leaves is appended in the order given rather than dropped.
 */
export function inSignalOrder (nodes, connections) {
  const feeding = new Map(nodes.map(n => [n.id, new Set()]))
  for (const c of connections) {
    if (feeding.has(c.to.node) && feeding.has(c.from.node) && c.from.node !== c.to.node) {
      feeding.get(c.to.node).add(c.from.node)
    }
  }
  const placed = new Set()
  const ordered = []
  let progress = true
  while (progress) {
    progress = false
    for (const node of nodes) {
      if (placed.has(node.id) || [...feeding.get(node.id)].some(id => !placed.has(id))) continue
      placed.add(node.id)
      ordered.push(node)
      progress = true
      break
    }
  }
  return [...ordered, ...nodes.filter(n => !placed.has(n.id))]
}

/**
 * Tracks first, because a node names its track. Then plugins, and connections
 * after, because a connection names nodes that have to exist, and each plugin has to be fetched and instantiated before its
 * node means anything. A plugin that cannot be loaded is reported and its node
 * keeps its place without it (MissingPlugins.js), joined and set as the file
 * says: an unreachable origin should cost one sound for now, not the session,
 * and not the plugin at the next save.
 *
 * `onLoading(pluginIri, index, total)` is called before each fetch, for a log and a progress bar; index counts from 1.
 * `missing(nodeId)` says why a plugin is known not to be there, or null: a render of a piece leaves out what the piece being
 * heard is without, and does not go and ask for it. One that is bypassed as well is no loss to the sound, so it is not an error.
 * `onCleared()` is called once the old nodes are gone and before any new one
 * exists, which is when a surface caching anything by node id has to drop it:
 * the new nodes can reuse the old ids for different plugins.
 *
 * Nothing is connected until the last plugin is in and the connections are added, so a plugin that is heavy to run
 * cannot slow the loading of the ones after it.
 *
 * Returns `{ ok, loaded, missing, total, errors }`: `missing` is the ids of the nodes keeping a place. `ok` is false only when the current
 * session could not be cleared, in which case nothing was loaded; a node that
 * failed is in `errors` and does not make the whole open fail. `by` is the agent that opened it (Attribution.js).
 */
export async function openProject (dispatcher, read, { by, ...options } = {}) {
  // One group, so an open is one entry in the shared log and not one per plugin and setting, and an open that stops part way
  // leaves one step back to what was there. Loaded first, connected after: see OpDispatcher.withWiringHeld.
  const opened = await dispatcher.grouped(
    d => d.withWiringHeld(() => loadProject(d, read, options)), { label: 'Open a session', by })
  // Opening is not itself an edit to undo, and stepping back across it would
  // try to restore nodes from whatever was open before.
  if (opened.ok) dispatcher.clearHistory()
  return opened
}

/**
 * The changes that empty a project. Everything a new one does not have: the markers, regions, master, tempo and loop belong to the
 * piece as much as its tracks do, and what was left of them clashed with the next piece's or played on under it.
 */
function clearing (project) {
  const current = project.snapshot()
  const empty = new Project().snapshot()
  const { playing } = current.transport
  const transport = { ...empty.transport, playing }
  return [
    ...arrangementReconcile(current, empty),
    ...(JSON.stringify(current.transport) === JSON.stringify(transport) ? [] : [{ op: 'setTransport', ...transport }]),
    ...current.nodes.map(n => ({ op: 'removeNode', id: n.id })),
    ...current.tracks.map(t => ({ op: 'removeTrack', id: t.id }))
  ]
}

async function loadProject (dispatcher, read, { onLoading = () => {}, onCleared = () => {}, missing = () => null }) {
  const existing = clearing(dispatcher.project)
  if (existing.length > 0) {
    const cleared = dispatcher.apply(existing)
    if (!cleared.ok) return { ok: false, loaded: new Set(), missing: [], total: 0, errors: [cleared.message] }
  }
  onCleared()

  const tracks = read.changes.filter(c => c.op === 'addTrack')
  if (tracks.length > 0) {
    const added = dispatcher.apply(tracks)
    if (!added.ok) return { ok: false, loaded: new Set(), missing: [], total: 0, errors: [added.message] }
  }

  const errors = []
  const loaded = new Set()
  const quiet = new QuietHosts()
  const additions = inSignalOrder(
    read.changes.filter(c => c.op === 'addNode'),
    read.changes.filter(c => c.op === 'addConnection'))
  for (const [at, change] of additions.entries()) {
    onLoading(change.pluginIri, at + 1, additions.length)
    // The whole change, not a chosen few of its fields. The reader produces
    // everything a node carries, state included, and picking some of them
    // here is how a saved mix came back at unity.
    const { op, pluginIri, ...node } = change
    const known = missing(change.id)
    const why = known ?? quiet.reason(pluginIri)
    const result = why ? { ok: false, message: why } : await dispatcher.addPlugin(pluginIri, node)
    if (!result.ok) {
      quiet.note(result)
      if (!(known && change.bypassed)) errors.push(`${change.id}: ${result.message}`)
      const held = dispatcher.holdPlace(pluginIri, { ...node, reason: result.message })
      if (!held.ok) errors.push(`${change.id}: ${held.message}`)
      continue
    }
    loaded.add(change.id)
    for (const [symbol, value] of Object.entries(change.settings ?? {})) {
      const set = dispatcher.setParameter(change.id, symbol, value)
      if (!set.ok) errors.push(`${change.id}.${symbol}: ${set.message}`)
    }
  }

  const rest = read.changes.filter(c => c.op !== 'addNode' && c.op !== 'addTrack')
  if (rest.length > 0) {
    const applied = dispatcher.apply(rest, { restoring: true })
    if (!applied.ok) errors.push(applied.message)
  }

  return { ok: true, loaded, missing: dispatcher.missing().map(m => m.nodeId), total: additions.length, errors }
}
