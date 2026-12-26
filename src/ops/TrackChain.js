// src/ops/TrackChain.js
//
// A track's plugins, with their settings and what joins them, taken off one track to be put on another: `chainOf` and `useChain`.
//
// A chain is written as a project holding one track (docs/project-format.md), so there is no second format: it is saved and read by the same
// code as a session, and opens as one. What it holds is the plugins in signal order, their settings, bypass and what each held for itself,
// and the connections between them. Automation, clips, sends, the fader and connections to other tracks belong to the piece, not the chain.
import { Project, MASTER_TRACK } from '../model/Project.js'
import { inputsOf, outputsOf, isMidiSignal } from '../model/Endpoints.js'
import { inSignalOrder } from './OpenProject.js'
import { compactTerm } from '../catalogue/facets.js'

const AUDIO = 'http://purl.org/stuff/transmissions/Audio'
const refused = message => ({ ok: false, kind: 'change', message })
const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`

/** Whether a plugin takes audio and gives audio. One that is not loaded is not known to. */
export const isEffect = profile => (profile?.audioInputs ?? 0) > 0 && (profile?.audioOutputs ?? 0) > 0

const joinsAudio = c => !isMidiSignal(c.signalKind)
const intoMain = (c, port) => joinsAudio(c) && c.to.portSymbol === undefined && (c.to.portIndex ?? 0) === port
/** The audio input a signal goes in at: the first that is not a sidechain key. */
const mainInput = profile => inputsOf(profile).find(p => p.portSymbol === undefined && !isMidiSignal(p.kind) && !p.sidechain)

const inputsAt = (project, trackId) => (trackId === MASTER_TRACK
  ? { midiInput: null, audioInput: project.master.audioInput }
  : { midiInput: project.track(trackId).midiInput, audioInput: project.track(trackId).audioInput })

/**
 * The chain on a track, or on the master, as a project of its own.
 *
 * `profileOf(nodeId)` gives a loaded plugin's profile, and `states` maps a node id to what it holds for itself, encoded; one that is not in it
 * keeps what the project has. With `effectsOnly`, only the plugins that take audio and give audio.
 *
 * @returns {{ project: Project, about: { plugins: string[], plays: boolean, effects: boolean, drums: boolean } }} `plays` is whether notes on a track go
 *   into it, `effects` whether it is effects and nothing else, `drums` whether what the notes play is a drum kit.
 * @throws saying why there is no chain to take
 */
export function chainOf (project, trackId, { name, profileOf, states = new Map(), effectsOnly = false }) {
  if (trackId !== MASTER_TRACK && !project.track(trackId)) throw new Error(`no such track: ${trackId}`)
  const all = inSignalOrder(project.nodes.filter(n => n.track === trackId), project.connections)
  const nodes = effectsOnly ? all.filter(n => isEffect(profileOf(n.id))) : all
  if (nodes.length === 0) throw new Error(all.length === 0 ? 'there are no plugins on this track to keep' : 'there are no effects on this track to keep')

  const ids = new Map(nodes.map((n, i) => [n.id, `node-${i + 1}`]))
  const inside = project.connections.filter(c => ids.has(c.from.node) && ids.has(c.to.node))
  const { midiInput, audioInput } = inputsAt(project, trackId)
  // Said in the chain where the track did not say it, so that opened as a session its effects are in the way of the track's audio.
  const effects = nodes.every(n => isEffect(profileOf(n.id)))
  const first = effects ? nodes[0].id : null
  // A drum kit's keys are not a scale, which matters to whoever plays a few notes to hear it.
  const drums = ids.has(midiInput) && (profileOf(midiInput)?.roles ?? []).some(role => compactTerm(role) === 'DrumInstrument')
  const chain = new Project()
  chain.setInfo({ title: name })
  chain.apply([
    { op: 'addTrack', id: 'track-1', label: name },
    ...nodes.map(n => ({
      op: 'addNode', id: ids.get(n.id), track: 'track-1', pluginIri: n.pluginIri, label: n.label,
      settings: Object.fromEntries(n.settings), state: states.get(n.id) ?? n.state, bypassed: n.bypassed === true
    })),
    { op: 'setTrack', id: 'track-1', midiInput: ids.get(midiInput) ?? null, audioInput: ids.get(audioInput) ?? ids.get(first) ?? null },
    ...inside.map((c, i) => ({
      ...c, op: 'addConnection', id: `conn-${i + 1}`, from: { ...c.from, node: ids.get(c.from.node) }, to: { ...c.to, node: ids.get(c.to.node) }
    }))
  ])
  return { project: chain, about: { plugins: nodes.map(n => n.label ?? profileOf(n.id)?.label ?? n.pluginIri), plays: ids.has(midiInput), effects, drums } }
}

/** What a chain read from its file (ProjectReader.readProject) holds. Throws where the file is not one track of plugins. */
function contentsOf ({ changes }) {
  const of = op => changes.filter(c => c.op === op)
  const tracks = of('addTrack')
  if (tracks.length !== 1) throw new Error('a chain is one track, and this is not')
  const nodes = of('addNode').filter(n => n.track === tracks[0].id)
  if (nodes.length === 0) throw new Error('this chain has no plugins')
  const ids = new Set(nodes.map(n => n.id))
  const connections = of('addConnection').filter(c => ids.has(c.from.node) && ids.has(c.to.node))
  const { midiInput = null, audioInput = null } = of('setTrack')[0] ?? {}
  return { nodes: inSignalOrder(nodes, connections), connections, midiInput, audioInput }
}

/**
 * How loaded plugins are joined to what is on their track, as changes over the existing Ops, with `notes` for whatever a person should be
 * told. `idOf` maps the chain's own node ids to the loaded ones. Worked out once they have loaded, from the track as it is by then.
 */
function planJoin ({ project, profileOf, isMissing, place, idOf, contents, replace }) {
  const mine = [...idOf.values()]
  const label = id => project.node(id).label ?? profileOf(id)?.label ?? id
  const before = project.nodes.filter(n => n.track === place && !mine.includes(n.id))
  // Effects in place of what is there leave the instrument they would have nothing to do without.
  const effects = mine.every(id => isEffect(profileOf(id)))
  const going = !replace ? [] : effects ? before.filter(n => isEffect(profileOf(n.id))) : before
  const gone = new Set(going.map(n => n.id))
  const staying = before.filter(n => !gone.has(n.id)).map(n => n.id)
  const notes = []

  // What is heard of the track now is what gives audio and feeds nothing (EngineWiring.js), and it goes through the chain.
  const joins = project.connections.filter(c => !gone.has(c.from.node) && !gone.has(c.to.node))
  const ends = staying.filter(id => (isMissing(id) || (profileOf(id)?.audioOutputs ?? 0) > 0) && !joins.some(c => joinsAudio(c) && c.from.node === id))
  const inner = contents.connections.map(({ id, ...c }) => ({ ...c, from: { ...c.from, node: idOf.get(c.from.node) }, to: { ...c.to, node: idOf.get(c.to.node) } }))
  const open = mine.filter(id => {
    const port = mainInput(profileOf(id))
    return port !== undefined && !inner.some(c => c.to.node === id && intoMain(c, port.portIndex))
  })
  const heads = contents.audioInput === null ? open : [idOf.get(contents.audioInput)].filter(id => mainInput(profileOf(id)))
  if (place === MASTER_TRACK && heads.length === 0) throw new Error('this chain takes no audio, so it has nothing to do on the master')

  const changes = [
    ...going.map(n => ({ op: 'removeNode', id: n.id })),
    ...inner,
    ...ends.flatMap(from => heads.map(to => ({
      op: 'addConnection', from: { node: from, portIndex: 0 }, to: { node: to, portIndex: mainInput(profileOf(to)).portIndex }, signalKind: AUDIO
    })))
  ]

  const now = inputsAt(project, place)
  const stays = id => (id !== null && !gone.has(id) ? id : null)
  const audioInput = stays(now.audioInput) ?? heads[0] ?? null
  if (place === MASTER_TRACK) changes.push({ op: 'setMaster', audioInput })
  else {
    const plays = contents.midiInput === null ? null : idOf.get(contents.midiInput)
    const midiInput = stays(now.midiInput) ?? plays
    changes.push({ op: 'setTrack', id: place, midiInput, audioInput })
    // A generator with nothing to play, on the track before the instrument was: joined as loading the instrument there would.
    const makers = plays === null ? [] : staying.filter(id => outputsOf(profileOf(id)).every(p => isMidiSignal(p.kind)) && outputsOf(profileOf(id)).length > 0 && !joins.some(c => c.from.node === id))
    for (const from of makers) changes.push({ op: 'addConnection', from: { node: from, portIndex: 0 }, to: { node: plays, portIndex: 0 }, signalKind: outputsOf(profileOf(from))[0].kind })
    if (plays !== null && midiInput !== plays && !makers.includes(midiInput)) notes.push(`the track's notes still play into the ${label(midiInput)} that was there, not into the chain`)
    if (now.midiInput !== null && midiInput === null) notes.push('nothing on the track takes its notes now')
  }

  const automation = project.envelopes.filter(e => gone.has(e.target.node)).length
  if (automation > 0) notes.push(`${count(automation, 'automation lane')} went with the plugins they moved`)
  const away = project.connections.filter(c => gone.has(c.from.node) !== gone.has(c.to.node) && [c.from.node, c.to.node].some(id => project.node(id).track !== place)).length
  if (away > 0) notes.push(`${count(away, 'connection')} to other tracks went with the plugins they joined`)
  return { changes, notes, removed: going.map(n => label(n.id)) }
}

/**
 * Put a chain on a track, as one undoable edit: after what is there, or with `replace` in its place, or on a new track when `trackId` is null.
 * All or nothing, as copying a track is: if a plugin will not load, everything is as it was. A setting the plugin no longer has is left out
 * and said in `notes`.
 *
 * `read` is what ProjectReader.readProject gave for the chain's file. `onLoading(pluginIri, index, total)` is called before each load.
 * @returns {Promise<{ ok: true, trackId, nodeIds, removed, notes } | { ok: false, kind, message }>}
 */
export async function useChain (dispatcher, read, { name, trackId = null, replace = false, onLoading = () => {} }) {
  const { project } = dispatcher
  let contents
  try { contents = contentsOf(read) } catch (error) { return refused(error.message) }
  if (trackId !== null && trackId !== MASTER_TRACK && !project.track(trackId)) return refused(`no such track: ${trackId}`)
  if (trackId === null && replace) return refused('a new track has nothing to replace')
  if (trackId !== null && project.track(trackId)?.freezeState) return refused('this track is frozen. Unfreeze it first.')

  return dispatcher.grouped(async d => {
    const place = trackId ?? project.nextId('track')
    const idOf = new Map()
    const notes = []
    const takeBack = failure => {
      const made = [...idOf.values()].filter(id => project.node(id)).map(id => ({ op: 'removeNode', id }))
      if (trackId === null && project.track(place)) made.push({ op: 'removeTrack', id: place })
      if (made.length > 0) d.apply(made)
      return failure
    }
    if (trackId === null) {
      const created = d.apply([{ op: 'addTrack', id: place, label: name }])
      if (!created.ok) return created
    }
    for (const [at, node] of contents.nodes.entries()) {
      onLoading(node.pluginIri, at + 1, contents.nodes.length)
      const result = await d.addPlugin(node.pluginIri, { track: place, label: node.label ?? undefined, state: node.state, bypassed: node.bypassed === true })
        .catch(error => ({ ok: false, kind: 'load', message: error.message }))
      if (!result.ok) return takeBack({ ok: false, kind: result.kind, message: `${node.label ?? node.pluginIri}: ${result.message}` })
      idOf.set(node.id, result.nodeId)
      for (const [symbol, value] of Object.entries(node.settings)) {
        const set = d.setParameter(result.nodeId, symbol, value)
        if (!set.ok) notes.push(`${node.label ?? node.pluginIri} ${symbol}: ${set.message}`)
      }
    }
    // Somebody else's edit while they loaded.
    if ([...idOf.values()].some(id => !project.node(id))) return takeBack(refused('the track was changed while the chain was loading'))

    let plan
    try {
      plan = planJoin({ project, place, idOf, contents, replace, profileOf: id => d.engineNode(id)?.profile, isMissing: id => d.loadFailure(id) !== null })
    } catch (error) { return takeBack(refused(error.message)) }
    const joined = d.apply(plan.changes, { restoring: true })
    if (!joined.ok) return takeBack(joined)
    return { ok: true, trackId: place, nodeIds: [...idOf.values()], removed: plan.removed, notes: [...notes, ...plan.notes] }
  }, { label: `${replace ? 'Change to' : 'Add'} chain "${name}"` })
}
