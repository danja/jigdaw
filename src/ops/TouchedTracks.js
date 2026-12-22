// src/ops/TouchedTracks.js
//
// Which tracks an edit touched, so an entry in the shared log (src/mcp/SharedSession.js) can say where the work was and not
// only what kind it was. Two agents on one song mostly need to know one thing about each other's edits: was that my track.
import { MASTER_TRACK } from '../model/Project.js'

/** The track ids one id belongs to, in one state of the project. An id that is not there names none. */
function tracksOf (project, id) {
  if (id === MASTER_TRACK) return [MASTER_TRACK]
  if (project.track(id)) return [id]
  const owner = project.node(id) ?? project.clip(id)
  if (owner) return [owner.track]
  const edge = project.connection(id)
  if (edge) return [edge.from.node, edge.to.node].flatMap(node => tracksOf(project, node))
  const send = project.sends.find(s => s.id === id)
  if (send) return [send.from, send.to]
  const target = project.envelopes.find(e => e.id === id)?.target.node
  return target === undefined ? [] : tracksOf(project, target)
}

/**
 * The tracks a changeset touched, as `[{ id, label }]`. `project` is the state to look in: asked before a commit it knows
 * what is about to be removed, and after one it knows what was added, so OpDispatcher asks both and joins them.
 * `results` are the ids the commit made, for a change that named none.
 */
export function touchedTracks (project, changes, results = []) {
  const ids = [...results]
  for (const change of changes) {
    if (change.op === 'setMaster') ids.push(MASTER_TRACK)
    ids.push(change.id, change.node, change.track, change.target?.node)
    for (const end of [change.from, change.to]) ids.push(end?.node ?? end)
  }
  const tracks = new Set(ids.filter(id => typeof id === 'string').flatMap(id => tracksOf(project, id)))
  return [...tracks].map(id => ({ id, label: project.track(id)?.label ?? (id === MASTER_TRACK ? 'Master' : null) }))
}
