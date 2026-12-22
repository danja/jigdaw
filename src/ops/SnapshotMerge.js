// src/ops/SnapshotMerge.js
//
// Take one step back out of a project that has moved on since, or put it back in.
//
// A step is known by the project before it and after it. Undoing it used to mean restoring the snapshot before, which is
// right only while nothing else has happened. With several hands on one session something else has: the person moved a
// fader while an agent's plugin was loading, or two agents edited in turn. So what is restored is the difference: every
// field the step changed goes back, and every field it did not touch stays as it is now.
//
// Pure, and on snapshots alone (Project.snapshot). UndoHistory brings the live project to the result.
import { MASTER_TRACK } from '../model/Project.js'

const COLLECTIONS = Object.freeze(['tracks', 'nodes', 'connections', 'clips', 'sends', 'markers', 'regions', 'envelopes'])
const SINGLES = Object.freeze(['transport', 'master'])

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b)
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v)
// Where a node is drawn is editor metadata: it has no undo, and moving one is not a change to it.
const plain = ({ position, ...entity }) => entity
const byId = list => new Map(list.map(entity => [entity.id, plain(entity)]))

/**
 * `now` with the change from `from` to `to` made in it. Undefined is absence. A field that has become something else since
 * is in `conflicts`, and takes the value of `to`: whether that is acceptable is the caller's question.
 */
function merge (from, to, now, path, conflicts) {
  if (same(from, to)) return now
  if (same(now, from) || same(now, to)) return to
  if (isObject(from) && isObject(to) && isObject(now)) {
    const result = {}
    for (const key of new Set([...Object.keys(now), ...Object.keys(to)])) {
      const value = merge(from[key], to[key], now[key], [...path, key], conflicts)
      if (value !== undefined) result[key] = value
    }
    return result
  }
  // Saving a session writes each plugin's own state into its node, which is nobody's edit.
  const stateless = v => (path.length === 1 && isObject(v) ? { ...v, state: null } : v)
  if (!same(stateless(now), stateless(from))) conflicts.push(path)
  return to
}

/** The things in a snapshot that name something no longer there, as `[collection, id]`. */
function dangling (snapshot) {
  const tracks = new Set([MASTER_TRACK, ...snapshot.tracks.map(t => t.id)])
  const nodes = new Set(snapshot.nodes.filter(n => tracks.has(n.track)).map(n => n.id))
  const found = (collection, ok) => snapshot[collection].filter(e => !ok(e)).map(e => [collection, e.id])
  return [
    ...found('nodes', n => nodes.has(n.id)),
    ...found('clips', c => tracks.has(c.track)),
    ...found('sends', s => tracks.has(s.from) && tracks.has(s.to)),
    ...found('connections', c => nodes.has(c.from.node) && nodes.has(c.to.node)),
    ...found('envelopes', e => (e.target.node === undefined || nodes.has(e.target.node)) && (e.target.track === undefined || tracks.has(e.target.track)))
  ]
}

/**
 * Make the change from `from` to `to` in `now`. Returns `{ target, conflicts }`: the snapshot to bring the project to, and
 * the ids of what the change cannot be made to without losing somebody's later work. That is a field changed again since,
 * something that would be left on a track or a plugin that goes, and something put back, or a route, whose track or plugin
 * has gone. The last two are left out of `target`.
 */
export function mergeStep (from, to, now) {
  const paths = []
  const target = { ...now }
  for (const key of SINGLES) target[key] = merge(from[key], to[key], now[key], [key], paths)
  for (const key of COLLECTIONS) {
    const [f, t, n] = [from[key], to[key], now[key]].map(byId)
    target[key] = [...new Set([...n.keys(), ...t.keys()])]
      .map(id => merge(f.get(id), t.get(id), n.get(id), [id], paths))
      .filter(entity => entity !== undefined)
  }
  const left = dangling(target)
  for (const [key, id] of left) target[key] = target[key].filter(entity => entity.id !== id)
  // A route the change puts back to a bus or a plugin that has gone. One already there now goes when its end does, in the model.
  const [tracks, nodes] = [target.tracks, target.nodes].map(list => new Set(list.map(e => e.id)))
  const current = new Map(now.tracks.map(t => [t.id, t]))
  const rerouted = (entity, was, key, ends) => {
    if (entity[key] == null || ends.has(entity[key])) return entity
    if (was?.[key] !== entity[key]) left.push(['routes', entity[key]])
    return { ...entity, [key]: null }
  }
  target.tracks = target.tracks.map(track => [['output', tracks], ['midiInput', nodes], ['audioInput', nodes]]
    .reduce((t, [key, ends]) => rerouted(t, current.get(t.id), key, ends), track))
  target.master = rerouted(target.master, now.master, 'audioInput', nodes)
  return { target, conflicts: [...new Set([...paths.map(path => path[0]), ...left.map(([, id]) => id)])] }
}

/**
 * The same for a step made of several spans, each `{ before, after }`, which is a step that others worked in the middle of.
 * `back` undoes it, last span first.
 */
export function mergeSpans (spans, now, { back }) {
  let target = now
  const conflicts = new Set()
  for (const { before, after } of back ? [...spans].reverse() : spans) {
    const step = back ? mergeStep(after, before, target) : mergeStep(before, after, target)
    target = step.target
    for (const id of step.conflicts) conflicts.add(id)
  }
  return { target, conflicts: [...conflicts] }
}

/** Whether undoing these spans would change nothing: a copy that was made and then taken back, for one. */
export function changesNothing (spans, now) {
  const { target } = mergeSpans(spans, now, { back: true })
  return SINGLES.every(key => same(target[key], now[key])) && COLLECTIONS.every(key => same([...byId(target[key])], [...byId(now[key])]))
}
