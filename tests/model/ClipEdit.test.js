// tests/model/ClipEdit.test.js
import { describe, it, expect } from 'vitest'
import { Project } from '../../src/model/Project.js'
import { Transport } from '../../src/engine/Transport.js'
import { audioBetween, clipAudio, segments } from '../../src/engine/Scheduler.js'
import { splitClip, duplicateClip, trimClip, copyClips, pasteClips, moveClips, drawCopy } from '../../src/model/ClipEdit.js'

const note = (startBeat, lengthBeats, pitch = 60) => ({ startBeat, lengthBeats, pitch, velocity: 90 })
const SRC = 'https://example.org/media/a.wav'
const twoPerSecond = { secondsAtBeat: beat => beat / 2 }

function build () {
  const p = new Project()
  p.apply([
    { op: 'addTrack', id: 't' }, { op: 'addTrack', id: 'u' },
    { op: 'addClip', id: 'm', track: 't', kind: 'midi', startBeat: 4, lengthBeats: 4, notes: [note(0, 1), note(1.5, 2), note(3, 1, 64)] },
    { op: 'addClip', id: 'a', track: 't', kind: 'audio', startBeat: 8, lengthBeats: 4, source: SRC, offsetSeconds: 1 }
  ])
  return p
}

describe('a clip\'s name', () => {
  it('is kept by both halves of a split, by a duplicate, and by a paste', () => {
    const p = build()
    p.apply([{ op: 'setClip', id: 'm', label: 'Riser' }, { op: 'setClip', id: 'a', label: 'Vox' }])
    p.apply(splitClip(p, 'm', 6))
    p.apply(splitClip(p, 'a', 10, { transport: twoPerSecond }))
    expect(p.clips.filter(c => c.kind === 'midi').map(c => c.label)).toEqual(['Riser', 'Riser'])
    expect(p.clips.filter(c => c.kind === 'audio').map(c => c.label)).toEqual(['Vox', 'Vox'])
    const before = p.clips.length
    p.apply(duplicateClip(p, 'm'))
    p.apply(pasteClips(p, copyClips(p, ['a']), { startBeat: 40 }))
    expect(p.clips.slice(before).map(c => c.label)).toEqual(['Riser', 'Vox'])
  })

  it('is said with setClip, trimmed, taken away by null or by an empty string, and refused when it is not text', () => {
    const p = build()
    p.apply([{ op: 'setClip', id: 'm', label: '  Verse  ' }])
    expect(p.clip('m').label).toBe('Verse')
    p.apply([{ op: 'setClip', id: 'm', label: '' }])
    expect('label' in p.clip('m')).toBe(false)
    p.apply([{ op: 'setClip', id: 'm', label: 'Verse' }, { op: 'setClip', id: 'm', label: null }])
    expect('label' in p.clip('m')).toBe(false)
    expect(() => p.apply([{ op: 'setClip', id: 'm', label: 7 }])).toThrow(/a clip name is text/)
    expect(() => p.apply([{ op: 'setClip', id: 'm', label: 'x'.repeat(201) }])).toThrow(/at most 200 characters/)
  })

  it('can be changed on a locked clip, since it is not the music', () => {
    const p = build()
    p.apply([{ op: 'setClip', id: 'm', locked: true }])
    p.apply([{ op: 'setClip', id: 'm', label: 'Hook' }])
    expect(p.clip('m').label).toBe('Hook')
  })
})

describe('splitClip', () => {
  it('cuts a MIDI clip, keeps its id on the first half, moves later notes, and splits one across the cut', () => {
    const p = build()
    p.apply(splitClip(p, 'm', 6))
    const first = p.clip('m')
    const second = p.clips.find(c => c.id !== 'm' && c.kind === 'midi')
    expect([first.startBeat, first.lengthBeats]).toEqual([4, 2])
    expect([second.startBeat, second.lengthBeats]).toEqual([6, 2])
    expect(first.notes.map(n => [n.startBeat, n.lengthBeats])).toEqual([[0, 1], [1.5, 0.5]])
    expect(second.notes.map(n => [n.startBeat, n.lengthBeats, n.pitch])).toEqual([[0, 1.5, 60], [1, 1, 64]])
  })

  it('cuts an audio clip so the second half starts further into the file', () => {
    const p = build()
    p.apply(splitClip(p, 'a', 10, { transport: twoPerSecond }))
    const second = p.clips.find(c => c.kind === 'audio' && c.id !== 'a')
    expect(p.clip('a').lengthBeats).toBe(2)
    expect([second.startBeat, second.lengthBeats, second.offsetSeconds, second.source]).toEqual([10, 2, 2, SRC])
  })

  it('refuses a cut at or outside the edges, an unknown clip, and audio without a transport', () => {
    const p = build()
    expect(() => splitClip(p, 'm', 4)).toThrow(/inside the clip/)
    expect(() => splitClip(p, 'm', 8)).toThrow(/inside the clip/)
    expect(() => splitClip(p, 'nope', 5)).toThrow(/no such clip/)
    expect(() => splitClip(p, 'a', 10)).toThrow(/needs the transport/)
  })

  it('is one changeset, so the pair is placed or refused together', () => {
    const p = build()
    const before = p.clips.length
    expect(() => p.apply([...splitClip(p, 'm', 6), { op: 'removeClip', id: 'ghost' }])).toThrow()
    expect(p.clips).toHaveLength(before)
    expect(p.clip('m').lengthBeats).toBe(4)
  })
})

describe('duplicateClip', () => {
  it('places a copy after the original, or where asked, with its own notes', () => {
    const p = build()
    p.apply(duplicateClip(p, 'm'))
    const copy = p.clips.find(c => c.startBeat === 8 && c.kind === 'midi')
    expect(copy.notes).toEqual(p.clip('m').notes)
    expect(copy.notes[0]).not.toBe(p.clip('m').notes[0])
    p.apply(duplicateClip(p, 'a', { track: 'u', startBeat: 0 }))
    expect(p.clips.find(c => c.track === 'u')).toMatchObject({ kind: 'audio', source: SRC, offsetSeconds: 1, startBeat: 0 })
  })

  it('refuses an unknown clip', () => {
    expect(() => duplicateClip(build(), 'nope')).toThrow(/no such clip/)
  })
})

describe('muted clips', () => {
  it('a cut or a copy of a muted clip is muted too', () => {
    const p = build()
    p.apply([{ op: 'setClip', id: 'm', muted: true }])
    p.apply(splitClip(p, 'm', 6))
    p.apply(duplicateClip(p, 'm'))
    expect(p.clips.filter(c => c.kind === 'midi').every(c => c.muted)).toBe(true)
    expect(p.clips.filter(c => c.kind === 'midi')).toHaveLength(3)
  })
})

describe('trimClip', () => {
  it('trims the back of a clip without touching its notes', () => {
    const p = build()
    p.apply(trimClip(p, 'm', { to: 6 }))
    expect([p.clip('m').startBeat, p.clip('m').lengthBeats]).toEqual([4, 2])
    expect(p.clip('m').notes).toHaveLength(3)
  })

  it('trims the front of a MIDI clip so the notes that remain sound where they did', () => {
    const p = build()
    p.apply(trimClip(p, 'm', { from: 6 }))
    const clip = p.clip('m')
    expect([clip.startBeat, clip.lengthBeats]).toEqual([6, 2])
    // Was note(1.5, 2) starting at beat 5.5 and note(3, 1) at beat 7.
    expect(clip.notes.map(n => [n.startBeat, n.lengthBeats, n.pitch])).toEqual([[0, 1.5, 60], [1, 1, 64]])
  })

  it('trims the front of an audio clip by starting further into the file', () => {
    const p = build()
    p.apply(trimClip(p, 'a', { from: 10 }, { transport: twoPerSecond }))
    expect(p.clip('a')).toMatchObject({ startBeat: 10, lengthBeats: 2, offsetSeconds: 2 })
  })

  it('refuses to grow a clip, to leave nothing, or to trim audio without a transport', () => {
    const p = build()
    expect(() => trimClip(p, 'm', { from: 3 })).toThrow(/leave some/)
    expect(() => trimClip(p, 'm', { to: 9 })).toThrow(/leave some/)
    expect(() => trimClip(p, 'm', { from: 6, to: 6 })).toThrow(/leave some/)
    expect(() => trimClip(p, 'a', { from: 10 })).toThrow(/needs the transport/)
    expect(() => trimClip(p, 'nope', { to: 6 })).toThrow(/no such clip/)
  })
})

describe('copy and paste', () => {
  it('pastes a group with its spacing kept, back on the tracks it came from', () => {
    const p = build()
    const copied = copyClips(p, ['a', 'm'])
    expect(copied.map(c => c.offset).sort()).toEqual([0, 4])
    p.apply(pasteClips(p, copied, { startBeat: 20 }))
    const pasted = p.clips.filter(c => c.startBeat >= 20)
    expect(pasted.map(c => [c.kind, c.startBeat, c.track]).sort()).toEqual([['audio', 24, 't'], ['midi', 20, 't']])
    expect(pasted.find(c => c.kind === 'midi').notes).toHaveLength(3)
  })

  it('puts every clip on one track when told to, and keeps mute', () => {
    const p = build()
    p.apply([{ op: 'setClip', id: 'm', muted: true }])
    p.apply(pasteClips(p, copyClips(p, ['m']), { startBeat: 0, track: 'u' }))
    expect(p.clips.find(c => c.track === 'u')).toMatchObject({ kind: 'midi', muted: true, startBeat: 0 })
  })

  it('pastes twice into two separate sets, and after the source is gone', () => {
    const p = build()
    const copied = copyClips(p, ['m'])
    p.apply([{ op: 'removeClip', id: 'm' }])
    p.apply(pasteClips(p, copied, { startBeat: 0 }))
    p.apply(pasteClips(p, copied, { startBeat: 8 }))
    expect(p.clips.filter(c => c.kind === 'midi')).toHaveLength(2)
    expect(new Set(p.clips.map(c => c.id)).size).toBe(p.clips.length)
  })

  it('refuses an empty copy, an unknown clip, an empty paste, and a track that is gone', () => {
    const p = build()
    expect(() => copyClips(p, [])).toThrow(/nothing selected/)
    expect(() => copyClips(p, ['nope'])).toThrow(/no such clip/)
    expect(() => pasteClips(p, [], { startBeat: 0 })).toThrow(/nothing copied/)
    const copied = copyClips(p, ['m'])
    p.apply([{ op: 'removeClip', id: 'm' }, { op: 'removeClip', id: 'a' }, { op: 'removeTrack', id: 't' }])
    expect(() => pasteClips(p, copied, { startBeat: 0 })).toThrow(/is gone/)
  })
})

describe('fades', () => {
  const faded = () => {
    const p = build()
    p.apply([{ op: 'setClip', id: 'a', fadeInBeats: 1, fadeOutBeats: 0.5 }])
    return p
  }

  it('a cut leaves the fade in on the first half and the fade out on the second', () => {
    const p = faded()
    p.apply(splitClip(p, 'a', 10, { transport: twoPerSecond }))
    const second = p.clips.find(c => c.kind === 'audio' && c.id !== 'a')
    expect([p.clip('a').fadeInBeats, p.clip('a').fadeOutBeats]).toEqual([1, 0])
    expect([second.fadeInBeats, second.fadeOutBeats]).toEqual([0, 0.5])
  })

  it('trimming an edge takes its fade with it and keeps the other', () => {
    const p = faded()
    p.apply(trimClip(p, 'a', { from: 10 }, { transport: twoPerSecond }))
    expect([p.clip('a').fadeInBeats, p.clip('a').fadeOutBeats]).toEqual([0, 0.5])
    const q = faded()
    q.apply(trimClip(q, 'a', { to: 10 }))
    expect([q.clip('a').fadeInBeats, q.clip('a').fadeOutBeats]).toEqual([1, 0])
  })

  it('a copy, a duplicate and a paste keep both fades', () => {
    const p = faded()
    p.apply(duplicateClip(p, 'a'))
    p.apply(pasteClips(p, copyClips(p, ['a']), { startBeat: 30 }))
    const audio = p.clips.filter(c => c.kind === 'audio')
    expect(audio).toHaveLength(3)
    expect(audio.every(c => c.fadeInBeats === 1 && c.fadeOutBeats === 0.5)).toBe(true)
  })

  it('refuses a fade that is not a length, and a fade on a MIDI clip', () => {
    const p = build()
    expect(() => p.apply([{ op: 'setClip', id: 'a', fadeInBeats: -1 }])).toThrow(/zero or more/)
    expect(() => p.apply([{ op: 'setClip', id: 'a', fadeOutBeats: 'long' }])).toThrow(/zero or more/)
    expect(() => p.apply([{ op: 'setClip', id: 'm', fadeInBeats: 1 }])).toThrow(/only an audio clip/)
  })
})

describe('moveClips', () => {
  it('moves every clip by the same amount, as one change', () => {
    const p = build()
    const changes = moveClips(p, ['m', 'a'], 2)
    expect(changes).toEqual([{ op: 'setClip', id: 'm', startBeat: 6 }, { op: 'setClip', id: 'a', startBeat: 10 }])
    p.apply(changes)
    expect([p.clip('m').startBeat, p.clip('a').startBeat]).toEqual([6, 10])
  })

  it('stops the earliest at beat zero and keeps the group\'s shape', () => {
    expect(moveClips(build(), ['m', 'a'], -10).map(c => c.startBeat)).toEqual([0, 4])
    expect(moveClips(build(), ['m'], -4)).toEqual([{ op: 'setClip', id: 'm', startBeat: 0 }])
    expect(moveClips(build(), ['m'], 0)).toEqual([])
  })

  it('refuses the whole move when one clip is locked, and a clip that is not there', () => {
    const p = build()
    p.apply([{ op: 'setClip', id: 'a', locked: true }])
    expect(() => moveClips(p, ['m', 'a'], 1)).toThrow(/locked, so the group was not moved/)
    expect(() => moveClips(build(), ['m', 'x'], 1)).toThrow(/no such clip: x/)
    expect(() => moveClips(build(), [], 1)).toThrow(/nothing to move/)
  })
})

describe('drawCopy', () => {
  const added = p => p.clips.at(-1)

  it('draws a shorter MIDI copy on another track, keeping the start of the clip', () => {
    const p = build()
    p.apply(drawCopy(p, 'm', { track: 'u', startBeat: 16, lengthBeats: 2 }))
    const c = added(p)
    expect([c.track, c.startBeat, c.lengthBeats, c.loopBeats]).toEqual(['u', 16, 2, undefined])
    expect(c.notes).toEqual(p.clip('m').notes)
  })

  it('repeats a MIDI clip drawn longer, and keeps a loop it already has', () => {
    const p = build()
    p.apply(drawCopy(p, 'm', { track: 't', startBeat: 20, lengthBeats: 10 }))
    expect([added(p).lengthBeats, added(p).loopBeats]).toEqual([10, 4])
    p.apply([{ op: 'setClip', id: 'm', loopBeats: 2 }])
    p.apply(drawCopy(p, 'm', { track: 't', startBeat: 40, lengthBeats: 10 }))
    expect(added(p).loopBeats).toBe(2)
  })

  it('repeats an audio clip drawn longer, and drops a fade out a shorter one no longer reaches', () => {
    const p = build()
    p.apply([{ op: 'setClip', id: 'a', fadeOutBeats: 1 }])
    p.apply(drawCopy(p, 'a', { track: 'u', startBeat: 0, lengthBeats: 9 }))
    expect([added(p).lengthBeats, added(p).loopBeats, added(p).fadeOutBeats, added(p).offsetSeconds]).toEqual([9, 4, 1, 1])
    p.apply(drawCopy(p, 'a', { track: 'u', startBeat: 8, lengthBeats: 2 }))
    expect([added(p).lengthBeats, added(p).loopBeats, added(p).fadeOutBeats]).toEqual([2, undefined, 0])
  })

  it('refuses no length and no such clip', () => {
    const p = build()
    expect(() => drawCopy(p, 'm', { track: 't', startBeat: 0, lengthBeats: 0 })).toThrow('a drawn copy needs a length')
    expect(() => drawCopy(p, 'x', { track: 't', startBeat: 0, lengthBeats: 1 })).toThrow('no such clip: x')
  })
})

// Cut where it is, a looped audio clip must sound as it did: at each moment, the same place in the file. Read from what the
// scheduler would play, under a tempo that changes inside the clip, so a repeat placed in the wrong unit shows.
describe('cutting an audio clip that loops', () => {
  const t = new Transport({ tempoPoints: [{ atBeat: 0, bpm: 120 }, { atBeat: 9, bpm: 90 }], sampleRate: 48000 })
  const rig = () => {
    const p = new Project()
    p.apply([{ op: 'addTrack', id: 't' }, { op: 'addClip', id: 'a', track: 't', kind: 'audio', startBeat: 2, lengthBeats: 11, loopBeats: 4, source: SRC, offsetSeconds: 0.5, fadeInBeats: 1, fadeOutBeats: 1 }])
    return p
  }
  /** Where in the file is heard at each quarter beat (just after it), from beat 0 to 14; null for silence. */
  const heard = p => {
    const plays = audioBetween(t, clipAudio(p), [...segments(t, 0, 100)], 0, 100)
    return Array.from({ length: 56 }, (_, i) => {
      const at = t.secondsAtBeat(i / 4) + 0.001
      const now = plays.filter(x => at >= x.when + x.part.from && at < x.when + x.part.to).map(x => +(x.offset + at - x.when).toFixed(6))
      return now.length === 0 ? null : now
    })
  }

  it('is heard as a repeat of the same four beats, which is what the cuts below are held to', () => {
    const map = heard(rig())
    expect(map.slice(8, 24)).toEqual(map.slice(24, 32).concat(map.slice(16, 24)).map((v, i) => (i < 8 ? map[8 + i] : v)))
    expect([map[7], map[8], map[24], map[40], map[52]]).toEqual([null, [0.501], [0.501], [0.501], null])
  })

  it('sounds the same after a split anywhere, inside a repeat, on its edge, and in the last one', () => {
    for (const at of [3, 6, 7.5, 10, 12]) {
      const p = rig()
      const before = heard(p)
      p.apply(splitClip(p, 'a', at, { transport: t }))
      expect(heard(p), `split at ${at}`).toEqual(before)
      const ends = [...p.clips].sort((x, y) => x.startBeat - y.startBeat)
      expect([ends[0].fadeInBeats, ends.at(-1).fadeOutBeats], `fades at ${at}`).toEqual([1, 1])
      expect(ends.slice(1).every(c => c.fadeInBeats === 0) && ends.slice(0, -1).every(c => c.fadeOutBeats === 0)).toBe(true)
    }
  })

  it('sounds the same from the cut on after its start or both ends are trimmed', () => {
    for (const [from, to] of [[3, 13], [6, 13], [7.5, 13], [12, 13], [3, 5], [3, 12]]) {
      const p = rig()
      const before = heard(p)
      p.apply(trimClip(p, 'a', { from, to }, { transport: t }))
      expect(heard(p), `trim ${from} to ${to}`).toEqual(before.map((v, i) => (i / 4 >= from && i / 4 < to ? v : null)))
      expect(p.clip('a').startBeat).toBe(from)
    }
  })

  it('keeps the loop through a duplicate, a copy and paste, and a trimmed end', () => {
    const p = rig()
    p.apply(duplicateClip(p, 'a'))
    p.apply(pasteClips(p, copyClips(p, ['a']), { startBeat: 40 }))
    p.apply(trimClip(p, 'a', { to: 8 }))
    expect(p.clips.map(c => c.loopBeats)).toEqual([4, 4, 4])
  })
})

describe('the file an audio clip plays', () => {
  const made = () => {
    const p = new Project()
    p.apply([
      { op: 'addTrack', id: 't' },
      { op: 'addClip', id: 'song', track: 't', kind: 'audio', startBeat: 0, lengthBeats: 4, source: 'https://x.test/a.wav', offsetSeconds: 0.5 },
      { op: 'addClip', id: 'part', track: 't', kind: 'midi', startBeat: 0, lengthBeats: 4, notes: [] }
    ])
    return p
  }

  it('can be another one, and nothing else about the clip changes', () => {
    const p = made()
    const before = { ...p.clip('song') }
    p.apply([{ op: 'setClip', id: 'song', source: 'https://x.test/b.wav' }])
    expect(p.clip('song')).toEqual({ ...before, source: 'https://x.test/b.wav' })
  })

  it('is refused on a MIDI clip, on a locked clip unless forced, and when it is not an absolute IRI', () => {
    const p = made()
    expect(() => p.apply([{ op: 'setClip', id: 'part', source: 'https://x.test/b.wav' }])).toThrow(/only an audio clip has a source/)
    expect(() => p.apply([{ op: 'setClip', id: 'song', source: 'b.wav' }])).toThrow(/absolute IRI/)
    p.apply([{ op: 'setClip', id: 'song', locked: true }])
    expect(() => p.apply([{ op: 'setClip', id: 'song', source: 'https://x.test/b.wav' }])).toThrow(/locked, so it cannot be given another file/)
    p.apply([{ op: 'setClip', id: 'song', source: 'https://x.test/b.wav', force: true }])
    expect(p.clip('song').source).toBe('https://x.test/b.wav')
  })
})
