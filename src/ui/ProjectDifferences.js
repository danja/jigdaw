// src/ui/ProjectDifferences.js
//
// What is different between two states of a project, in words, under a heading for each track and one for what belongs to no track. Pure: two
// snapshots (Project.snapshot) and the words for a plugin and its parameters go in, lists of lines come out.
//
// Things are matched by id, which a project keeps for as long as it lives. How it is laid out is not compared: that is the editor's, not the
// piece's. A field this file has no words for is still said to differ, by its name, so that one added to the model is not passed over in silence.
import { decibels, panPosition } from './Strip.js'
import { barBeat } from './ClipText.js'
import { noteName } from './NoteRange.js'
import { barsOf } from '../model/Bars.js'

// More clips than this of one kind on a track are counted instead of listed.
const MOST_LISTED = 4

/** Equal as a file can carry it: a missing field, null and undefined are the same, and so are numbers a rounding apart. */
export function same (a, b) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))
  if (a == null || b == null) return a == null && b == null
  if (typeof a !== 'object' || typeof b !== 'object') return a === b
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(key => same(a[key], b[key]))
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
const beats = n => plural(Number(n.toFixed(3)), 'beat')
const byId = list => new Map(list.map(x => [x.id, x]))
/** What two lists have, by id, as `{ gone, come, both: [[was, now]] }`. */
function paired (was, now) {
  const [before, after] = [byId(was), byId(now)]
  return {
    gone: was.filter(x => !after.has(x.id)),
    come: now.filter(x => !before.has(x.id)),
    both: now.filter(x => before.has(x.id)).map(x => [before.get(x.id), x])
  }
}
/** How many of `list` are not in `other`, each used once. One that was changed is so in both directions: removed as it was, added as it is. */
function extra (list, other) {
  const left = new Map()
  const key = item => JSON.stringify(Object.keys(item).sort().map(k => [k, typeof item[k] === 'number' ? Number(item[k].toPrecision(9)) : item[k]]))
  for (const item of other) left.set(key(item), (left.get(key(item)) ?? 0) + 1)
  return list.filter(item => { const n = left.get(key(item)) ?? 0; left.set(key(item), n - 1); return n <= 0 }).length
}

/**
 * `was` and `now` are snapshots, each with `info` (title, author, notes) beside it. `pluginName(iri)` names a plugin, and `parameter(node, symbol)`
 * gives `{ name, text(value), initial }` for one of its parameters, `initial` being the value it has when none is set, or undefined when unknown.
 * Returns `[{ heading, lines }]`, empty when the two are the same.
 */
export function projectDifferences (was, now, { pluginName, parameter }) {
  const bars = barsOf(now.transport)
  const at = beat => barBeat(beat, bars)
  const trackName = (snapshot, id) => {
    const index = snapshot.tracks.findIndex(t => t.id === id)
    return id === null || id === 'master' ? 'the master' : index < 0 ? id : snapshot.tracks[index].label ?? `Track ${index + 1}`
  }
  const nodeName = node => node.label ?? pluginName(node.pluginIri)
  const nodeCalled = (snapshot, id) => { const node = snapshot.nodes.find(n => n.id === id); return node ? nodeName(node) : id }
  const groups = new Map()
  const under = (id, heading) => {
    if (!groups.has(id)) groups.set(id, { heading, lines: [] })
    return groups.get(id).lines
  }
  /** The lines of one track, by the name it has now, or had. */
  const onTrack = id => under(id, id === 'master' ? 'Master' : trackName(now.tracks.some(t => t.id === id) ? now : was, id))
  const whole = () => under('', 'Whole project')

  /** Say each field that differs with its own words, and any other by its name. `words` gives a line, or null for a field that is not to be told of. */
  function fields (lines, before, after, words, subject = '') {
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (key === 'id' || same(before[key], after[key])) continue
      const line = key in words ? words[key](after[key], before[key]) : `${key} is different`
      if (line !== null) lines.push(subject ? `${subject}: ${line}` : line[0].toUpperCase() + line.slice(1))
    }
  }
  const change = (what, text) => (a, b) => `${what} ${text(a)}, was ${text(b)}`
  const onOff = (on, off) => a => a ? on : off
  const level = change('level', g => `${decibels(g)} dB`)
  const pan = change('pan', panPosition)
  const range = ({ lowNote, highNote }) => `notes ${noteName(lowNote ?? 0)} to ${noteName(highNote ?? 127)}`

  // Tracks.
  const tracks = paired(was.tracks, now.tracks)
  for (const track of tracks.come) onTrack(track.id).push('Added track')
  for (const track of tracks.gone) onTrack(track.id).push('Removed track')
  for (const [before, after] of tracks.both) {
    const lines = []
    const { channel: strip, ...rest } = after
    const { channel: stripBefore, ...restBefore } = before
    fields(lines, restBefore, rest, {
      label: change('name', l => l ?? 'none'),
      output: (a, b) => `output to ${trackName(now, a ?? null)}, was ${trackName(was, b ?? null)}`,
      midiInput: (a, b) => `MIDI goes to ${a == null ? 'nothing' : nodeCalled(now, a)}, was ${b == null ? 'nothing' : nodeCalled(was, b)}`,
      audioInput: (a, b) => `audio goes to ${a == null ? 'the fader' : nodeCalled(now, a)}, was ${b == null ? 'the fader' : nodeCalled(was, b)}`,
      freezeState: a => a ? 'frozen' : 'no longer frozen',
      // Both follow from how a track was rendered, which its clips and its freezing tell of.
      routedAudioMuted: () => null,
      renderLatencySeconds: () => null,
      armed: onOff('armed for recording', 'not armed for recording'),
      recordSource: () => 'records from another source'
    })
    fields(lines, stripBefore, strip, { gain: level, pan, muted: onOff('muted', 'no longer muted'), soloed: onOff('soloed', 'no longer soloed') })
    if (lines.length > 0) onTrack(after.id).push(...lines)
  }

  // Plugins.
  const nodes = paired(was.nodes, now.nodes)
  for (const node of nodes.come) onTrack(node.track).push(`Added ${nodeName(node)}`)
  for (const node of nodes.gone) onTrack(node.track).push(`Removed ${nodeName(node)}`)
  for (const [{ settings: setBefore, position: _, ...before }, { settings, position: __, ...after }] of nodes.both) {
    const lines = []
    const name = nodeName(after)
    fields(lines, before, after, {
      label: change('name', l => l ?? 'none'),
      pluginIri: change('plugin', pluginName),
      track: (a, b) => `moved here from ${trackName(was, b)}`,
      bypassed: onOff('bypassed', 'no longer bypassed'),
      state: () => 'what it keeps for itself, such as a pattern or a loaded file, is different'
    }, name)
    for (const symbol of new Set([...Object.keys(setBefore), ...Object.keys(settings)])) {
      const { name: what, text, initial } = parameter(after, symbol)
      const [a, b] = [settings[symbol] ?? initial, setBefore[symbol] ?? initial]
      if (!same(a, b)) lines.push(`${name}: ${what} ${a === undefined ? 'not set' : text(a)}, was ${b === undefined ? 'not set' : text(b)}`)
    }
    if (lines.length > 0) onTrack(after.track).push(...lines)
  }

  // Clips.
  const clipName = clip => `${clip.label ? `“${clip.label}”` : clip.kind === 'midi' ? 'MIDI clip' : 'audio clip'} at ${clip.scene === undefined ? at(clip.startBeat) : `scene ${clip.scene + 1}`}`
  const clips = paired(was.clips, now.clips)
  for (const [word, list] of [['Added', clips.come], ['Removed', clips.gone]]) {
    for (const track of new Set(list.map(c => c.track))) {
      const own = list.filter(c => c.track === track)
      onTrack(track).push(...(own.length > MOST_LISTED ? [`${word} ${own.length} clips`] : own.map(c => `${word} ${clipName(c)}`)))
    }
  }
  for (const [before, after] of clips.both) {
    const lines = []
    const { notes = [], controllers = [], ...rest } = after
    const { notes: notesBefore = [], controllers: controllersBefore = [], ...restBefore } = before
    fields(lines, restBefore, rest, {
      kind: () => 'another kind of clip',
      track: (a, b) => `moved here from ${trackName(was, b)}`,
      label: change('name', l => l ?? 'none'),
      startBeat: (a, b) => `was at ${at(b)}`,
      lengthBeats: change('length', beats),
      muted: onOff('muted', 'no longer muted'),
      locked: onOff('locked', 'no longer locked'),
      source: () => 'plays another audio file',
      offsetSeconds: change('begins in the file at', s => `${(s ?? 0).toFixed(3)} s`),
      fadeInBeats: change('fade in', n => beats(n ?? 0)),
      fadeOutBeats: change('fade out', n => beats(n ?? 0)),
      loopBeats: (a, b) => a == null ? 'no longer loops' : `loops every ${beats(a)}${b == null ? '' : `, was ${beats(b)}`}`,
      scene: (a, b) => a === undefined ? 'was in the launcher' : `in scene ${a + 1}${b === undefined ? '' : `, was ${b + 1}`}`
    }, clipName(after))
    for (const [one, a, b] of [['note', notes, notesBefore], ['controller point', controllers, controllersBefore]]) {
      const [come, gone] = [extra(a, b), extra(b, a)]
      if (come + gone > 0) lines.push(`${clipName(after)}: ${[come && `${plural(come, one)} added`, gone && `${plural(gone, one)} removed`].filter(Boolean).join(', ')}`)
    }
    if (lines.length > 0) onTrack(after.track).push(...lines)
  }

  // What joins them.
  const sendName = (snapshot, s) => `${s.kind === 'midi' ? 'MIDI send' : 'send'} to ${trackName(snapshot, s.to)}`
  const sends = paired(was.sends, now.sends)
  for (const s of sends.come) onTrack(s.from).push(`Added ${sendName(now, s)}`)
  for (const s of sends.gone) onTrack(s.from).push(`Removed ${sendName(was, s)}`)
  const ends = { lowNote: () => null, highNote: () => null }
  for (const [before, after] of sends.both) {
    const lines = []
    fields(lines, before, after, {
      ...ends,
      level, tap: a => a === 'pre' ? 'before the fader' : 'after the fader',
      from: (a, b) => `was from ${trackName(was, b)}`,
      to: (a, b) => `was to ${trackName(was, b)}`
    }, sendName(now, after))
    if (range(before) !== range(after)) lines.push(`${sendName(now, after)}: ${range(after)}, was ${range(before)}`)
    if (lines.length > 0) onTrack(after.from).push(...lines)
  }
  const wire = (snapshot, c) => `${nodeCalled(snapshot, c.from.node)} to ${nodeCalled(snapshot, c.to.node)}${c.to.portSymbol ? ` ${c.to.portSymbol}` : ''}`
  const home = (snapshot, c) => snapshot.nodes.find(n => n.id === c.from.node)?.track ?? 'master'
  const wires = paired(was.connections, now.connections)
  for (const c of wires.come) onTrack(home(now, c)).push(`Connected ${wire(now, c)}`)
  for (const c of wires.gone) onTrack(home(was, c)).push(`Disconnected ${wire(was, c)}`)
  for (const [before, after] of wires.both) {
    const lines = []
    const other = () => `was ${wire(was, before)}`
    fields(lines, before, after, { ...ends, from: other, to: other, signalKind: () => 'carries another kind of signal', delayFrames: change('delay', n => plural(n, 'frame')) }, wire(now, after))
    if (range(before) !== range(after)) lines.push(`${wire(now, after)}: ${range(after)}, was ${range(before)}`)
    if (lines.length > 0) onTrack(home(now, after)).push(...lines)
  }
  const envelopeName = (snapshot, { target }) => target.kind === 'tempo'
    ? 'tempo'
    : target.kind
      ? `master ${target.kind === 'masterGain' ? 'level' : 'pan'}`
      : (node => node ? `${nodeName(node)} ${parameter(node, target.symbol).name}` : target.symbol)(snapshot.nodes.find(n => n.id === target.node))
  const envelopeHome = (snapshot, { target }) => target.node ? snapshot.nodes.find(n => n.id === target.node)?.track ?? 'master' : 'master'
  const envelopes = paired(was.envelopes, now.envelopes)
  for (const e of envelopes.come) onTrack(envelopeHome(now, e)).push(`Added automation of ${envelopeName(now, e)}`)
  for (const e of envelopes.gone) onTrack(envelopeHome(was, e)).push(`Removed automation of ${envelopeName(was, e)}`)
  for (const [before, after] of envelopes.both) if (!same(before, after)) onTrack(envelopeHome(now, after)).push(`Automation of ${envelopeName(now, after)} is different`)

  // What belongs to the whole.
  const master = []
  fields(master, was.master, now.master, {
    gain: level, pan, muted: onOff('muted', 'no longer muted'),
    audioInput: (a, b) => `the mix goes to ${a == null ? 'the fader' : nodeCalled(now, a)}, was ${b == null ? 'the fader' : nodeCalled(was, b)}`
  })
  if (master.length > 0) onTrack('master').push(...master)
  const { playing, ...clock } = now.transport
  const { playing: playingBefore, ...clockBefore } = was.transport
  const project = []
  // Null for the fields that make up the loop and the signature, which are said once.
  const once = () => null
  fields(project, { ...was.info, ...clockBefore }, { ...now.info, ...clock }, {
    title: change('title', t => t ?? 'none'),
    author: change('author', t => t ?? 'none'),
    notes: () => 'notes about the project are different',
    tempoPoints: (a, b) => a.length === 1 && b.length === 1 ? `tempo ${a[0].bpm}, was ${b[0].bpm}` : 'tempo changes are different',
    launchQuantise: change('launcher waits for', q => q),
    beatsPerBar: once, beatUnit: once, loopStart: once, loopEnd: once, loopEnabled: once,
    signaturePoints: () => 'time signature changes are different'
  })
  const signature = t => `${t.beatsPerBar}/${t.beatUnit}`
  if (signature(clock) !== signature(clockBefore)) project.push(`Time signature ${signature(clock)}, was ${signature(clockBefore)}`)
  const loop = t => t.loopEnd > t.loopStart ? `${at(t.loopStart)} to ${at(t.loopEnd)}${t.loopEnabled ? '' : ', off'}` : 'none'
  if (loop(clock) !== loop(clockBefore)) project.push(`Loop ${loop(clock)}, was ${loop(clockBefore)}`)
  for (const [what, start, before, after] of [['marker', 'atBeat', was.markers, now.markers], ['region', 'startBeat', was.regions, now.regions]]) {
    const called = x => `${what} ${x.label ? `“${x.label}” ` : ''}at ${at(x[start])}`
    const { come, gone, both } = paired(before, after)
    project.push(...come.map(x => `Added ${called(x)}`), ...gone.map(x => `Removed ${called(x)}`), ...both.filter(([b, a]) => !same(b, a)).map(([b, a]) =>
      `${called(a)[0].toUpperCase()}${called(a).slice(1)}: was ${called(b)}${b.lengthBeats === undefined ? '' : `, ${beats(b.lengthBeats)}`}`))
  }
  if (project.length > 0) whole().push(...project)

  // The whole first, then the tracks as they stand now, then what is gone, and the master last.
  const order = ['', ...now.tracks.map(t => t.id), ...tracks.gone.map(t => t.id)]
  const place = id => id === 'master' ? order.length + 1 : (i => i < 0 ? order.length : i)(order.indexOf(id))
  return [...groups].sort(([a], [b]) => place(a) - place(b)).map(([, group]) => group)
}
