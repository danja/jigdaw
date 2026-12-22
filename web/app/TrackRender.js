// web/app/TrackRender.js
import { trimClip } from '../../src/model/ClipEdit.js'
import { encodeState } from '../../src/host/StateCodec.js'
import { inSignalOrder } from '../../src/ops/OpenProject.js'
import { isMidiSignal } from '../../src/model/Endpoints.js'

export function checkTrackReplacement (project, trackId) {
  const owns = id => project.node(id)?.track === trackId
  const connections = project.connections
  if (connections.some(c => owns(c.from.node) && !owns(c.to.node)) ||
      (project.nodes.some(n => n.track === trackId) && project.sends.some(s => s.from === trackId && s.kind === 'midi'))) {
    throw new Error('A single audio clip cannot replace plugins that send directly to another plugin or send MIDI to another track.')
  }
  for (const edge of connections) {
    if (!owns(edge.to.node) || owns(edge.from.node)) continue
    const source = project.node(edge.from.node)
    const midi = isMidiSignal(edge.signalKind)
    // A source with no surviving audio edge would become a sink. A MIDI source could
    // start feeding a MIDI send that its explicit connection previously took precedence over.
    const needsOtherEdge = !midi || project.sends.some(s => s.kind === 'midi' && s.from === source.track)
    if (needsOtherEdge && (source.bypassed || !connections.some(c =>
      c.from.node === source.id && !owns(c.to.node) && isMidiSignal(c.signalKind) === midi &&
      !project.node(c.to.node).bypassed
    ))) {
      throw new Error('Rendering this input would change how its source plugin feeds other tracks.')
    }
  }
}

export function hasRoutedAudio (project, trackId) {
  return project.tracks.some(t => t.output === trackId) ||
    project.sends.some(s => s.to === trackId && s.kind !== 'midi')
}

/** Copy the render's starting state without making an edit to the live session. */
export async function captureRenderSnapshot (dispatcher, signal) {
  signal?.throwIfAborted()
  const project = dispatcher.project
  const snapshot = project.snapshot()
  await Promise.all(snapshot.nodes.map(async node => {
    const state = await dispatcher.getNodeState(node.id, { signal })
    if (state !== null) node.state = encodeState(state)
  }))
  signal?.throwIfAborted()
  if (dispatcher.project !== project || project.revision !== snapshot.revision) {
    throw new Error('The project changed while preparing the render. Render again to use the new version.')
  }
  return snapshot
}

export function captureTrack (snapshot, trackId, renderedClip) {
  const track = snapshot.tracks.find(t => t.id === trackId)
  const nodes = snapshot.nodes.filter(n => n.track === trackId)
  const ids = new Set(nodes.map(n => n.id))
  const connections = snapshot.connections.filter(c => ids.has(c.to.node))
  const sources = snapshot.nodes.filter(n => !ids.has(n.id) && connections.some(c => c.from.node === n.id))
    .map(({ id, track, pluginIri }) => ({ id, track, pluginIri }))
  return {
    version: 2, routedAudioMuted: Boolean(track.routedAudioMuted), renderLatencySeconds: track.renderLatencySeconds ?? 0, renderedClip, nodes, channel: track.channel, midiInput: track.midiInput, audioInput: track.audioInput,
    clips: snapshot.clips.filter(c => c.track === trackId && !c.muted).map(c => c.id),
    connections, sources,
    envelopes: snapshot.envelopes.filter(e => ids.has(e.target.node))
  }
}

export async function restoreTrack (dispatcher, track) {
  const project = dispatcher.project
  if (project.nodes.some(node => node.track === track.id)) throw new Error('Remove the plugins added after freezing before unfreezing.')
  const archive = JSON.parse(track.freezeState)
  if (![1, 2].includes(archive.version)) throw new Error('This freeze format is not supported.')
  const loaded = new Map()
  const resolve = id => {
    if (id === null) return null
    if (!loaded.has(id)) throw new Error('The saved freeze state refers to a missing plugin.')
    return loaded.get(id)
  }
  const sources = new Map((archive.sources ?? []).map(source => [source.id, source]))
  const resolveSource = id => {
    if (!sources.has(id)) return resolve(id)
    const saved = sources.get(id)
    const source = project.node(id)
    if (!source || source.track !== saved.track || source.pluginIri !== saved.pluginIri) {
      throw new Error(`Restore the external source plugin ${id} before unfreezing.`)
    }
    return id
  }
  const apply = changes => {
    const result = dispatcher.apply(changes)
    if (!result.ok) throw new Error(result.message)
  }

  return dispatcher.grouped(() => dispatcher.withWiringHeld(async () => {
    try {
      for (const n of inSignalOrder(archive.nodes, archive.connections)) {
        const { id, pluginIri, label, settings, state, bypassed, position } = n
        if (loaded.has(id)) throw new Error('The saved freeze state contains duplicate plugins.')
        const result = await dispatcher.addPlugin(pluginIri, {
          id: project.node(id) ? undefined : id,
          track: track.id, label, settings, state, bypassed, position
        })
        if (!result.ok) throw new Error(result.message)
        loaded.set(id, result.nodeId)
        for (const [symbol, value] of Object.entries(settings)) {
          const set = dispatcher.setParameter(result.nodeId, symbol, value)
          if (!set.ok) throw new Error(set.message)
        }
      }
      const rendered = project.clip(archive.renderedClip)
      apply([
        ...archive.connections.map(c => ({
          ...c, id: project.connections.some(old => old.id === c.id) ? undefined : c.id,
          op: 'addConnection', from: { ...c.from, node: resolveSource(c.from.node) }, to: { ...c.to, node: resolve(c.to.node) }
        })),
        ...archive.envelopes.map(e => ({
          ...e, id: project.envelopes.some(old => old.id === e.id) ? undefined : e.id,
          op: 'addEnvelope', target: { ...e.target, node: resolve(e.target.node) }
        })),
        {
          op: 'setTrack', id: track.id, freezeState: null, midiInput: resolve(archive.midiInput), audioInput: resolve(archive.audioInput),
          routedAudioMuted: archive.routedAudioMuted ?? false, renderLatencySeconds: archive.renderLatencySeconds ?? 0
        },
        ...(archive.version === 1 ? [{ op: 'setTrackChannel', track: track.id, gain: archive.channel.gain, pan: archive.channel.pan }] : []),
        ...archive.clips.filter(id => id !== archive.renderedClip && project.clip(id)?.track === track.id)
          .map(id => ({ op: 'setClip', id, muted: false })),
        ...(rendered?.track === track.id ? [{ op: 'removeClip', id: rendered.id }] : [])
      ])
    } catch (error) {
      if (loaded.size) apply([...loaded.values()].map(id => ({ op: 'removeNode', id })))
      throw error
    }
  }), { label: 'Unfreeze track' })
}

/** Replace just the part inside the selected range. Surviving pieces keep their source offsets. */
export function consolidateChanges (project, clips, range, transport) {
  const { fromBeat, toBeat } = range
  return clips.flatMap(clip => {
    if (clip.locked) throw new Error('Unlock clips in the selected range before consolidating.')
    const end = clip.startBeat + clip.lengthBeats
    const left = clip.startBeat < fromBeat
    const right = end > toBeat
    if (!left && !right) return [{ op: 'removeClip', id: clip.id }]
    const trim = bounds => trimClip(project, clip.id, bounds, { transport })
    if (!left) return trim({ from: toBeat })
    if (!right) return trim({ to: fromBeat })
    const [set, ...rest] = trim({ from: toBeat })
    // The existing clip keeps the part before the range. The right part becomes a new clip.
    const add = { ...clip, ...set, op: 'addClip', id: undefined }
    return [...trim({ to: fromBeat }), add, ...rest]
  })
}
