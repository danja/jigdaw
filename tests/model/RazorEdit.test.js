// tests/model/RazorEdit.test.js
//
// Most of this asks one question of every kind of clip and many areas: what is heard at each moment, before and after. A delete takes away
// what is in the area and nothing else, a split changes nothing, and a paste is what was in the area, somewhere else.
import { describe, it, expect } from 'vitest'
import { Project } from '../../src/model/Project.js'
import { playedContent } from '../../src/model/ClipLoop.js'
import { pasteClips } from '../../src/model/ClipEdit.js'
import { clearArea, closeArea, copyArea, moveArea, splitArea } from '../../src/model/RazorEdit.js'

const transport = { secondsAtBeat: beat => beat / 2 }
const options = { transport }
const SRC = 'https://example.org/media/a.wav'
const note = (startBeat, lengthBeats, pitch) => ({ startBeat, lengthBeats, pitch, velocity: 90 })

function build () {
  const p = new Project()
  p.apply([
    { op: 'addTrack', id: 't' }, { op: 'addTrack', id: 'u' }, { op: 'addTrack', id: 'v' },
    { op: 'addClip', id: 'm', track: 't', kind: 'midi', startBeat: 2, lengthBeats: 8, notes: [note(0, 1, 60), note(1.5, 3, 62), note(6, 2, 64)], controllers: [{ atBeat: 1, controller: 1, value: 40 }], label: 'Riff' },
    { op: 'addClip', id: 'lm', track: 't', kind: 'midi', startBeat: 11, lengthBeats: 6, loopBeats: 2, notes: [note(0.5, 1, 70)] },
    { op: 'addClip', id: 'a', track: 'u', kind: 'audio', startBeat: 1, lengthBeats: 7, source: SRC, offsetSeconds: 1, fadeInBeats: 1, fadeOutBeats: 1 },
    { op: 'addClip', id: 'la', track: 'u', kind: 'audio', startBeat: 9, lengthBeats: 7, loopBeats: 2, source: SRC, offsetSeconds: 0.25 },
    { op: 'addClip', id: 'other', track: 'v', kind: 'midi', startBeat: 0, lengthBeats: 16, notes: [note(0, 16, 50)] },
    { op: 'addClip', id: 'scene', track: 't', kind: 'midi', startBeat: 0, lengthBeats: 16, scene: 0, notes: [note(0, 16, 40)] }
  ])
  return p
}

/** What each track plays at the middle of every quarter of a beat: pitches, or how far into the recording it is. */
function heard (project, { shift = 0 } = {}) {
  const at = new Map()
  for (const clip of project.arrangementClips) {
    for (let beat = 0.125; beat < 60; beat += 0.25) {
      const x = beat - clip.startBeat
      if (x < 0 || x >= clip.lengthBeats) continue
      const sounds = clip.kind === 'midi'
        ? playedContent(clip).notes.filter(n => x >= n.startBeat && x < n.startBeat + n.lengthBeats).map(n => `note ${n.pitch}`)
        : [`file at ${(clip.offsetSeconds + (clip.loopBeats ? x % clip.loopBeats : x) / 2).toFixed(4)}`]
      for (const sound of sounds) at.set(`${clip.track} ${beat - shift} ${sound}`, true)
    }
  }
  return [...at.keys()].sort()
}
const isIn = ({ fromBeat, toBeat, trackIds }) => line => { const [track, beat] = line.split(' '); return trackIds.includes(track) && beat > fromBeat && beat < toBeat }

const AREAS = [[0, 20], [3, 5], [2, 10], [3, 10], [2, 4], [0, 3], [9.5, 12.5], [11, 13], [12, 14], [12.5, 13], [7, 15.5]].map(([fromBeat, toBeat]) => ({ fromBeat, toBeat, trackIds: ['t', 'u'] }))

describe('a razor area', () => {
  it.each(AREAS)('is all that a delete takes away: $fromBeat to $toBeat', area => {
    const p = build()
    const before = heard(p)
    p.apply(clearArea(p, area, options))
    expect(heard(p)).toEqual(before.filter(line => !isIn(area)(line)))
    expect(before.filter(isIn(area)).length).toBeGreaterThan(0)
    expect(p.clip('scene')).toMatchObject({ lengthBeats: 16 })
  })

  it.each(AREAS.slice(1))('is split at its edges with nothing heard different: $fromBeat to $toBeat', area => {
    const p = build()
    const before = heard(p)
    p.apply(splitArea(p, area, options))
    expect(heard(p)).toEqual(before)
    const across = p.arrangementClips.filter(c => area.trackIds.includes(c.track))
      .filter(c => [area.fromBeat, area.toBeat].some(edge => c.startBeat < edge && c.startBeat + c.lengthBeats > edge))
    expect(across).toEqual([])
  })

  it.each(AREAS)('is what a paste puts down, with the silence it began with: $fromBeat to $toBeat', area => {
    const p = build()
    const inside = heard(p).filter(isIn(area))
    const copied = copyArea(p, area, options)
    p.apply(p.clips.map(c => ({ op: 'removeClip', id: c.id })))
    p.apply(pasteClips(p, copied, { startBeat: area.fromBeat + 30 }))
    expect(heard(p, { shift: 30 })).toEqual(inside)
  })

  it.each(AREAS)('closes its gap on its own tracks and no other: $fromBeat to $toBeat', area => {
    const p = build()
    const length = area.toBeat - area.fromBeat
    const back = line => { const [track, beat, ...sound] = line.split(' '); return area.trackIds.includes(track) && beat > area.toBeat ? [track, beat - length, ...sound].join(' ') : line }
    const wanted = heard(p).filter(line => !isIn(area)(line)).map(back).sort()
    p.apply(closeArea(p, area, options))
    expect(heard(p)).toEqual(wanted)
  })

  it.each(AREAS)('takes what is in it along, to another time and other tracks: $fromBeat to $toBeat', area => {
    const p = build()
    const tracks = { t: 'u', u: 'v' }
    const go = line => { const [track, beat, ...sound] = line.split(' '); return [tracks[track], Number(beat) + 25, ...sound].join(' ') }
    const before = heard(p)
    const wanted = [...before.filter(line => !isIn(area)(line)), ...before.filter(isIn(area)).map(go)].sort()
    p.apply(moveArea(p, area, { startBeat: area.fromBeat + 25, trackTo: id => tracks[id] }, options))
    expect(heard(p)).toEqual(wanted)
  })

  it('moves a whole clip without making it another, back over where it was too', () => {
    const p = build()
    p.apply(moveArea(p, { fromBeat: 1, toBeat: 11, trackIds: ['t'] }, { startBeat: 0 }, options))
    expect(p.clip('m')).toMatchObject({ startBeat: 1, lengthBeats: 8 })
    p.apply(closeArea(p, { fromBeat: 0, toBeat: 1, trackIds: ['t'] }, options))
    expect([p.clip('m').startBeat, p.clip('lm').startBeat]).toEqual([0, 10])
    expect(() => moveArea(p, { fromBeat: 1, toBeat: 2, trackIds: ['t'] }, { startBeat: -1 }, options)).toThrow(/from zero up/)
  })

  it('does not close a gap when a later clip is locked, or when nothing follows', () => {
    const p = build()
    p.apply([{ op: 'setClip', id: 'lm', locked: true, label: 'Hook' }])
    expect(() => closeArea(p, { fromBeat: 3, toBeat: 5, trackIds: ['t'] }, options)).toThrow(/Hook is locked/)
    expect(() => closeArea(p, { fromBeat: 40, toBeat: 41, trackIds: ['u'] }, options)).toThrow(/no clip in the area or after it/)
  })

  it('keeps a name, a mute and a clip id, and gives a fade to the edge it was made for', () => {
    const p = build()
    p.apply([{ op: 'setClip', id: 'm', muted: true }])
    p.apply(clearArea(p, { fromBeat: 4, toBeat: 6, trackIds: ['t', 'u'] }, options))
    const [left, right] = p.clips.filter(c => c.track === 't' && c.label === 'Riff').sort((x, y) => x.startBeat - y.startBeat)
    expect([left.id, left.muted, right.muted]).toEqual(['m', true, true])
    // The modulation wheel was up at the cut, and is still up after it.
    expect(right.controllers).toEqual([{ atBeat: 0, controller: 1, value: 40 }])
    const audio = p.clips.filter(c => c.track === 'u' && c.startBeat < 8).sort((x, y) => x.startBeat - y.startBeat)
    expect(audio.map(c => [c.id === 'a', c.fadeInBeats, c.fadeOutBeats])).toEqual([[true, 1, 0], [false, 0, 1]])
    expect(copyArea(build(), { fromBeat: 3, toBeat: 5, trackIds: ['u'] }, options)).toMatchObject([{ fadeInBeats: 0, fadeOutBeats: 0, offset: 0, lengthBeats: 2 }])
  })

  it('refuses all of it for one locked clip, and copies one all the same', () => {
    const p = build()
    p.apply([{ op: 'setClip', id: 'a', locked: true, label: 'Vox' }])
    const area = AREAS[1]
    expect(() => clearArea(p, area, options)).toThrow(/Vox is locked, so nothing was changed/)
    expect(() => splitArea(p, area, options)).toThrow(/Vox is locked/)
    expect(copyArea(p, area, options)).toHaveLength(2)
  })

  it('says why there is nothing to do', () => {
    const p = build()
    const empty = { fromBeat: 40, toBeat: 44, trackIds: ['t'] }
    expect(() => clearArea(p, empty, options)).toThrow(/no clip in the area/)
    expect(() => copyArea(p, empty, options)).toThrow(/no clip in the area to copy/)
    expect(() => splitArea(p, { fromBeat: 0, toBeat: 20, trackIds: ['t'] }, options)).toThrow(/no clip crosses an edge/)
    expect(() => clearArea(p, { fromBeat: 4, toBeat: 4, trackIds: ['t'] }, options)).toThrow(/must end after it starts/)
    expect(() => clearArea(p, { fromBeat: -1, toBeat: 4, trackIds: ['t'] }, options)).toThrow(/from zero up/)
    expect(() => clearArea(p, { fromBeat: 0, toBeat: 4, trackIds: [] }, options)).toThrow(/at least one track/)
    expect(() => clearArea(p, { fromBeat: 0, toBeat: 4, trackIds: ['ghost'] }, options)).toThrow(/no such track: ghost/)
  })
})
