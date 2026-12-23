// src/ops/TouchedTracks.js
//
// Which tracks an edit touched, so an entry in the shared log (src/mcp/SharedSession.js) can say where the work was and not
// only what kind it was. Two agents on one song mostly need to know one thing about each other's edits: was that my track.
import { MASTER_TRACK } from '../model/Project.js'

const COLLECTIONS = Object.freeze(['tracks', 'nodes', 'connections', 'clips', 'sends', 'envelopes'])

/**
 * The ids of the tracks that differ between two snapshots of a project (Project.snapshot), and of those the plugins in `reload` are on. Where a
 * node is drawn and what a plugin holds for itself are not differences here: the first is no edit, and `reload` says the second.
 */
export function tracksChanged (from, to, reload = []) {
  const found = new Set()
  const same = (a, b) => JSON.stringify({ ...a, position: null, state: null }) === JSON.stringify({ ...b, position: null, state: null })
  const nodes = [from, to].map(snapshot => new Map(snapshot.nodes.map(node => [node.id, node.track])))
  const add = (id, side) => { if (id !== undefined && id !== null) found.add(nodes[side].get(id) ?? id) }
  if (JSON.stringify(from.master) !== JSON.stringify(to.master)) found.add(MASTER_TRACK)
  for (const key of COLLECTIONS) {
    const [was, is] = [from, to].map(snapshot => new Map(snapshot[key].map(entity => [entity.id, entity])))
    for (const id of new Set([...was.keys(), ...is.keys()])) {
      const pair = [was.get(id), is.get(id)]
      if (pair[0] && pair[1] && same(...pair)) continue
      pair.forEach((entity, side) => {
        if (!entity) return
        if (key === 'tracks') add(id, side)
        else if (key === 'nodes' || key === 'clips') add(entity.track, side)
        else if (key === 'envelopes') { add(entity.target.node, side); add(entity.target.track, side) } else for (const end of [entity.from, entity.to]) add(end?.node ?? end, side)
      })
    }
  }
  for (const id of reload) for (const side of [0, 1]) if (nodes[side].has(id)) found.add(nodes[side].get(id))
  return [...found]
}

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
