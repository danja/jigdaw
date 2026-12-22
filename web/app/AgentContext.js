// web/app/AgentContext.js

const MAX_SELECTED = 32

/** Describe the handles an agent needs to address the current selection. */
export function agentContext (project, selection, rollClipId = null) {
  if (!project) return null
  const { kind, ids } = selection
  const items = ids.slice(0, MAX_SELECTED).map(id => {
    if (kind === 'track') {
      const track = project.track(id)
      if (track?.label) return { id, label: track.label }
    }
    if (kind === 'clip') {
      const clip = project.clip(id)
      if (clip?.scene !== undefined) return { id, trackId: clip.track, scene: clip.scene }
      if (clip) return { id, trackId: clip.track, fromBeat: clip.startBeat, toBeat: clip.startBeat + clip.lengthBeats }
    }
    if (kind === 'node') {
      const node = project.node(id)
      if (node) return { id, trackId: node.track, label: node.label }
    }
    return { id }
  })
  const { loopStart, loopEnd, loopEnabled } = project.transport
  return {
    title: project.info?.title ?? null,
    revision: project.revision,
    beatOrigin: 0,
    selection: kind ? { kind, items, ...(ids.length > MAX_SELECTED ? { total: ids.length } : {}) } : null,
    timeSelection: loopEnd > loopStart ? { fromBeat: loopStart, toBeat: loopEnd, loopEnabled } : null,
    ...(kind === 'note' && rollClipId ? { noteClipId: rollClipId } : {})
  }
}
