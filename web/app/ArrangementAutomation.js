// web/app/ArrangementAutomation.js
import { barsOf } from '../../src/model/Bars.js'
import { barBeat } from '../../src/ui/Timeline.js'
import { spokenValue } from '../../src/ui/PortText.js'

/** The automation lanes of a track: an envelope on each parameter of each plugin on it, named and ranged from the profile. */
export function automationLanes (project, track, profileOf) {
  const nodeIds = new Set(project.nodes.filter(n => n.track === track.id).map(n => n.id))
  const bars = barsOf(project.transport)
  return project.envelopes.filter(e => e.target.node !== undefined && nodeIds.has(e.target.node)).flatMap(envelope => {
    const node = project.node(envelope.target.node)
    const profile = profileOf(node.id)
    const port = profile?.ports?.find(p => p.symbol === envelope.target.symbol)
    // A plugin that has not loaded, or no longer has the parameter, cannot be drawn against a range.
    if (!port || !(port.maximum > port.minimum)) return []
    return [{
      id: envelope.id,
      label: `${node.label ?? profile.label ?? node.id}, ${port.name || port.symbol}`,
      min: port.minimum,
      max: port.maximum,
      start: node.settings.get(port.symbol) ?? port.defaultValue,
      points: envelope.points,
      speak: value => spokenValue(port, value),
      where: beat => barBeat(beat, bars)
    }]
  })
}

/** The master's and the tempo's automation: a lane for each that has an envelope, and what may still be added. */
export function masterLanes (project) {
  if (!project) return { list: [], available: [] }
  const bars = barsOf(project.transport)
  const kinds = {
    masterGain: { label: 'Master level', min: 0, max: 2, start: project.master.gain, speak: v => (v > 0 ? `${(20 * Math.log10(v)).toFixed(1)} decibels` : 'silent') },
    tempo: { label: 'Tempo', min: 20, max: 300, start: project.transport.tempoPoints[0]?.bpm ?? 120, speak: v => `${Math.round(v)} beats a minute` },
    masterPan: { label: 'Master pan', min: -1, max: 1, start: project.master.pan, speak: v => (v === 0 ? 'centre' : `${Math.abs(v).toFixed(2)} ${v < 0 ? 'left' : 'right'}`) }
  }
  const has = new Set(project.envelopes.map(e => e.target.kind).filter(Boolean))
  return {
    list: project.envelopes.filter(e => kinds[e.target.kind]).map(e => ({
      id: e.id, ...kinds[e.target.kind], points: e.points, where: beat => barBeat(beat, bars)
    })),
    available: Object.entries(kinds).filter(([kind]) => !has.has(kind)).map(([kind, k]) => ({ kind, label: k.label }))
  }
}
