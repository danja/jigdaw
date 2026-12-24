// examples/mcp/drummer-boy-score.mjs
//
// Drummer Boy as data. The project runs at 160 BPM, so the break has a full-speed grid, and the theme is written at half that:
// one bar of the theme is two bars here. Everything is worked out from the tables below with no random numbers, so a build is repeatable.

export const TEMPO = 160
export const TOTAL_BARS = 122
const BAR = 4
const THEME_BAR = 8

/** Semitones above the tonic, with the third, sixth and seventh taken from the mode. */
const degree = (name, minor) => {
  const [, step, octave] = /^(\d)('*)$/.exec(name)
  return (minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11])[step - 1] + 12 * octave.length
}

// Lines of the theme: [beat, length, degree] in the theme's own beats, two bars of four to a line. A negative beat is a pick-up.
// b7 is the flat seventh in both modes.
const refrain = (at, a, b) => [[at, 0.48, a], [at + 0.5, 0.48, b], [at + 1, 0.48, a], [at + 1.5, 0.48, b], [at + 2, 1.6, a]]
const LINES = {
  told: { bars: 2, notes: [[0, 1.45, '1'], [1.5, 0.48, '2'], [2, 0.95, '3'], [3, 0.95, '3'], ...refrain(4, '3', '4')], chords: ['I', 'I'] },
  king: { bars: 2, notes: [[-0.5, 0.45, '1'], [0, 1.45, '1'], [1.5, 0.48, '2'], [2, 0.48, '3'], [2.5, 0.48, '3'], [3, 0.95, '3'], ...refrain(4, '3', '4')], chords: ['I', 'I'] },
  gifts: { bars: 2, notes: [[-0.5, 0.45, '2'], [0, 1.45, '3'], [1.5, 0.48, '4'], [2, 0.48, '5'], [2.5, 0.48, '5'], [3, 0.95, '5'], [4, 0.48, '6'], [4.5, 0.48, '5'], [5, 0.48, '4'], [5.5, 0.48, '3'], [6, 1.6, '2']], chords: ['I', 'V'] },
  lay: { bars: 4, notes: [[-0.5, 0.45, '5'], [0, 1.45, '5'], [1.5, 0.48, '6'], [2, 0.48, 'b7'], [2.5, 0.48, 'b7'], [3, 0.95, "1'"], [4, 0.48, "1'"], [4.5, 0.48, 'b7'], [5, 0.48, '6'], [5.5, 0.48, '5'], [6, 1.6, '4'], [8, 0.95, '6'], [9, 0.48, '5'], [9.5, 0.48, '4'], [10, 1.8, '3'], [12, 0.95, '5'], [13, 0.48, '4'], [13.5, 0.48, '3'], [14, 1.8, '2']], chords: ['I', 'IV', 'IV', 'V'] },
  come: { bars: 2, notes: [[0, 1.8, '3'], [2, 1.8, '2'], [4, 3.6, '1']], chords: ['V', 'I'] }
}

// Where each section stands, in bars of the project. `tonic` is a pitch class above C.
export const SECTIONS = [
  { name: 'Carol', bar: 0, bars: 20, tonic: 0, minor: false, style: 'carol', lines: ['told', 'king', 'gifts', 'lay'] },
  { name: 'Drop', bar: 20, bars: 28, tonic: 0, minor: true, style: 'drop', lines: ['told', 'king', 'gifts', 'lay', 'told', 'come'] },
  { name: 'Up a tone', bar: 48, bars: 16, tonic: 2, minor: false, style: 'halftime', lines: ['told', 'king', 'told', 'gifts'] },
  { name: 'Second drop', bar: 64, bars: 16, tonic: 2, minor: true, style: 'drop', lines: ['told', 'king', 'told', 'come'] },
  { name: 'Jazz', bar: 80, bars: 12, tonic: 4, minor: false, style: 'jazz', chords: 'I VI7 ii V7 iii VI7 ii V7 I VI7 ii V7' },
  { name: 'Jazz in minor', bar: 92, bars: 8, tonic: 4, minor: true, style: 'jazz', chords: 'i iv bVII7 bIII bVI iio V7 i' },
  { name: 'Jazz, higher', bar: 100, bars: 8, tonic: 4, minor: false, style: 'jazz', chords: 'I VI7 ii V7 iii VI7 ii V7' },
  { name: 'Everything', bar: 108, bars: 8, tonic: 4, minor: false, style: 'jazzdrop', chords: 'I VI7 ii V7 iii VI7 ii V7' },
  { name: 'Home', bar: 116, bars: 6, tonic: 4, minor: false, style: 'home' }
]

// Chord tones above the tonic, root first.
const CHORDS = {
  I: [0, 4, 7, 11], VI7: [9, 13, 16, 19], ii: [2, 5, 9, 12], V7: [7, 11, 14, 17], iii: [4, 7, 11, 14],
  i: [0, 3, 7, 10], iv: [5, 8, 12, 15], bVII7: [10, 14, 17, 20], bIII: [3, 7, 10, 14], bVI: [8, 12, 15, 19], iio: [2, 5, 8, 12]
}
const triad = (name, minor) => ({ I: [0, minor ? 3 : 4, 7], IV: [5, minor ? 8 : 9, 12], V: [7, minor ? 10 : 11, 14] })[name]

// The improvisation, a bar to a line and eight quavers to a bar: semitones above the tonic, `-` holds, `.` rests. It starts from the
// tune (1 2 3 3, then 3 4 3 4 3), keeps coming back to it, and lands on a chord note on the strong beats.
const SOLO = [
  '0 - - 2 4 - 4 3', '4 5 4 5 4 1 -1 -3', '. 0 2 5 9 - 8 9', '11 9 7 5 3 5 2 -',
  '4 - . 2 4 7 11 9', '7 8 7 5 4 1 2 3', '5 4 5 9 12 - 11 9', '7 5 8 7 5 3 2 -1',
  '0 . 4 . 7 . 4 5', '4 5 4 5 4 - . .', '2 3 5 9 12 14 12 9', '11 8 7 5 4 3 2 1',
  '0 - - 2 3 - 3 2', '3 5 3 5 3 . 0 -2', '5 8 10 14 12 10 8 5', '7 - 3 2 3 7 10 -',
  '8 12 15 14 12 10 8 7', '5 . 2 5 8 . 5 8', '11 8 7 5 4 2 -1 -4', '0 - . . 12 - 11 10',
  '12 14 16 12 14 11 12 7', '9 13 16 19 17 16 13 9', '14 - 12 9 5 9 12 14', '11 7 8 11 14 17 16 14',
  '16 . 16 . 14 16 14 11', '13 9 10 13 16 . 19 18', '17 14 12 9 11 12 14 9', '11 14 11 8 7 5 3 2',
  '0 . 2 4 4 . 4 5', '4 5 4 5 4 . 7 9', '12 9 7 4 2 4 7 9', '5 9 12 14 12 9 7 5',
  '4 4 . 7 4 7 9 12', '12 14 12 14 12 . 9 7', '5 7 9 12 14 12 9 5', '7 . 11 . 14 . 17 .'
]

const clamp = (value, low, high) => Math.min(high, Math.max(low, value))
/** The pitch of this class nearest `near`. */
const nearest = (pitch, near) => near + ((((pitch - near) % 12) + 18) % 12) - 6
const swing = quaver => Math.floor(quaver / 2) + (quaver % 2 ? 0.62 : 0)

function part () {
  const notes = []
  return {
    notes,
    add (startBeat, lengthBeats, pitch, velocity) {
      notes.push({ startBeat: Number(startBeat.toFixed(4)), lengthBeats: Number(lengthBeats.toFixed(4)), pitch, velocity: Math.round(clamp(velocity, 1, 127)) })
    }
  }
}

const linePitch = (name, minor) => (name === 'b7' ? 10 : degree(name, minor))

function theme (melody, section, velocity) {
  let at = section.bar * BAR
  const chords = []
  section.lines.forEach((name, index) => {
    const line = LINES[name]
    for (const [beat, length, note] of line.notes) {
      // The very first note of the piece cannot have a pick-up before it, and no line that opens a section has one.
      if (beat < 0 && index === 0) continue
      const pitch = 60 + section.tonic + linePitch(note, section.minor)
      const accent = Number.isInteger(beat) && beat % 4 === 0 ? 8 : beat % 1 ? -7 : 0
      melody.add(at + beat * 2, length * 2, pitch, velocity + accent)
      // In the drops the tune is doubled an octave up, to be heard over the bass.
      if (section.style === 'drop') melody.add(at + beat * 2, length * 1.4, pitch + 12, velocity - 14 + accent)
    }
    line.chords.forEach((chord, i) => chords.push({ at: at + i * THEME_BAR, chord: triad(chord, section.minor), name: chord }))
    at += line.bars * THEME_BAR
  })
  return chords
}

/** The hard bass: its rhythm changes every bar of four, and the last bar of a section stops short to leave a hole. */
const RIFFS = [
  [[0, 1.4, 0], [1.5, 0.4, 0], [2.5, 1.4, 0]],
  [[0, 0.9, 0], [1, 0.4, 12], [1.75, 0.7, 0], [3, 0.9, -2]],
  [[0, 2.4, 0], [2.5, 0.4, 3], [3, 0.4, 0], [3.5, 0.4, 0]],
  [[0, 0.4, 0], [0.75, 0.4, 0], [1.5, 0.9, 0], [2.5, 0.4, 7], [3, 0.9, 5]]
]

export function score () {
  const parts = Object.fromEntries(['melody', 'chords', 'bass', 'hard', 'percussion', 'drum', 'riser'].map(name => [name, part()]))
  const { melody, chords, bass, hard, percussion, drum, riser } = parts

  for (const section of SECTIONS) {
    const start = section.bar * BAR
    const root = pitch => nearest(pitch + section.tonic, 33)
    const low = pitch => { const p = nearest(pitch + section.tonic, 33); return p < 28 ? p + 12 : p }

    if (section.lines) {
      const harmony = theme(melody, section, { carol: 74, halftime: 78, drop: 92 }[section.style])
      harmony.forEach(({ at, chord, name }, index) => {
        const voicing = [chord[0], chord[1], chord[2], chord[0] + 12].map(p => nearest(p + section.tonic, 57)).filter((p, i, all) => all.indexOf(p) === i).sort((a, b) => a - b)
        if (section.style === 'drop') {
          for (const [beat, length] of [[0, 0.8], [2.5, 0.6], [5.5, 0.5]]) for (const p of voicing) chords.add(at + beat, length, p, 72)
          for (const bar of [0, 1]) {
            const last = index === harmony.length - 1 && bar === 1
            const minorName = { I: 0, IV: 5, V: 7 }[name]
            for (const [beat, length, offset] of RIFFS[(index * 2 + bar) % RIFFS.length]) {
              if (last && beat >= 2) continue
              hard.add(at + bar * BAR + beat, length, root(minorName) + offset, 104 + (beat === 0 ? 12 : 0))
            }
          }
        } else {
          // A carol at the keyboard: the chord spread a little, and again half way.
          for (const beat of [0, 4]) voicing.forEach((p, i) => chords.add(at + beat + i * 0.03, 3.8, p, (beat ? 46 : 54) + i * 3))
          const [tonic, , fifth] = [chord[0], chord[1], chord[2]]
          bass.add(at, 3.4, low(tonic), 88)
          bass.add(at + 4, section.style === 'halftime' ? 1.8 : 3.2, low(fifth), 78)
          if (section.style === 'halftime') { bass.add(at + 6, 0.9, low(tonic), 74); bass.add(at + 7, 0.8, low(tonic) + 12, 66) }
        }
      })
    }

    if (section.chords) {
      const names = section.chords.split(' ')
      names.forEach((name, bar) => {
        const at = start + bar * BAR
        const tones = CHORDS[name]
        const next = CHORDS[names[(bar + 1) % names.length]]
        // Rootless comping: third, seventh and fifth close to middle C, placed off the beat in a two bar turn.
        const voicing = [tones[1], tones[2], tones[3]].map(p => nearest(p + section.tonic, 58)).sort((a, b) => a - b)
        for (const [beat, length] of bar % 2 ? [[0.62, 0.5], [2.62, 1.2]] : [[0, 0.5], [1.62, 1]]) for (const p of voicing) chords.add(at + beat, length, p, 60 + (beat === 0 ? 6 : 0))
        if (section.style === 'jazzdrop') {
          for (const [beat, length, offset] of RIFFS[bar % RIFFS.length]) {
            // The riff's own thirds and sevenths are for a minor key, so only roots, fifths and octaves are used here.
            const safe = [0, 7, 12].includes(offset) ? offset : 0
            hard.add(at + beat, length, root(tones[0]) + safe, 108)
          }
        } else {
          const from = low(tones[0])
          const to = low(next[0])
          const walk = [from, nearest(tones[1 + (bar % 2)] + section.tonic, from + 4), nearest(tones[2] + section.tonic, from + 6), to + (bar % 2 ? 1 : -1)]
          walk.forEach((p, i) => bass.add(at + i, 0.92, Math.max(p, 28), [96, 82, 90, 80][i]))
        }
      })
    }
    if (section.style === 'home') {
      // The tune's own ending, played as it began.
      const e = 60 + section.tonic
      for (const [beat, length, note] of refrain(0, '3', '4')) melody.add(start + beat * 2, length * 2, e + degree(note, false), 72)
      for (const [beat, length, note] of LINES.come.notes) melody.add(start + 8 + beat * 2, length * 2, e + degree(note, false), 68)
      for (const [beat, chord] of [[0, 'I'], [8, 'V'], [16, 'I']]) {
        const tones = triad(chord, false)
        tones.map(p => nearest(p + section.tonic, 57)).sort((a, b) => a - b).forEach((p, i) => chords.add(start + beat + i * 0.05, 7.4, p, 52 + i * 3))
        bass.add(start + beat, 6.5, low(tones[0]), 82)
      }
    }
  }

  SOLO.forEach((line, bar) => {
    const section = SECTIONS.findLast(s => s.bar <= 80 + bar)
    const steps = line.split(' ')
    steps.forEach((step, i) => {
      if (step === '-' || step === '.') return
      let end = i + 1
      while (steps[end] === '-') end++
      const from = (80 + bar) * BAR + swing(i)
      const to = (80 + bar) * BAR + (end === 8 ? 4 : swing(end))
      melody.add(from, (to - from) * 0.92, 64 + Number(step), 84 + (i % 2 ? 6 : 0) + (section.style === 'jazzdrop' ? 10 : 0) - (i === 0 ? 4 : 0))
    })
  })

  // The little drum: a marching figure for the carol and the ending. Snare, with a low tom on the first beat.
  const march = (bar, level) => {
    const at = bar * BAR
    if (bar % 2 === 0) { drum.add(at, 0.2, 45, level); drum.add(at + 2, 0.1, 38, level * 0.72); drum.add(at + 3, 0.1, 38, level * 0.6) } else {
      for (const [beat, share] of [[0, 0.8], [1, 0.55], [1.5, 0.5], [2, 0.75], [3, 0.5], [3.5, 0.6]]) drum.add(at + beat, 0.1, 38, level * share)
    }
  }
  for (let bar = 0; bar < 16; bar++) march(bar, bar < 4 ? 46 : 58)
  for (let bar = 116; bar < 120; bar++) march(bar, 50)
  // The roll into each drop, from one a beat to four a beat, louder as it goes. The last half beat before the drop is left empty.
  const roll = (from, bars) => {
    const length = bars * BAR
    for (let beat = 0; beat < length - 0.5;) {
      const done = beat / length
      drum.add(from * BAR + beat, 0.08, 38, 38 + 74 * done)
      beat += done < 0.5 ? 1 : done < 0.75 ? 0.5 : 0.25
    }
  }
  roll(16, 4)
  roll(62, 2)

  riser.add(12 * BAR, 31.4, 60, 100)
  riser.add(60 * BAR, 15.4, 62, 100)
  riser.add(106 * BAR, 7.6, 64, 90)

  // Extra percussion: quavers on the hats with an open one before the turn, a crash at each section and snares only now and then.
  for (const section of SECTIONS) {
    if (section.style === 'carol' || section.style === 'home') continue
    for (let bar = section.bar; bar < section.bar + section.bars; bar++) {
      const at = bar * BAR
      const jazz = section.style === 'jazz'
      if (jazz) {
        for (const [beat, pitch, velocity] of [[0, 51, 62], [1, 51, 72], [1.62, 51, 50], [2, 51, 62], [3, 51, 72], [3.62, 51, 50], [1, 44, 58], [3, 44, 58]]) percussion.add(at + beat, 0.1, pitch, velocity)
      } else {
        const each = section.style === 'halftime' ? 0.5 : 0.25
        for (let beat = 0; beat < BAR; beat += each) percussion.add(at + beat, 0.06, 42, 40 + (beat % 1 === 0.5 ? 34 : beat % 1 === 0 ? 20 : 0))
        if (bar % 2) percussion.add(at + 3.5, 0.45, 46, 82)
      }
      const into = bar - section.bar
      if (into === 0 || (into % 8 === 0 && !jazz)) { percussion.add(at, 1, 49, 112); percussion.add(at, 0.2, 40, 110) }
      if (into % 8 === 7) percussion.add(at + 3, 0.2, 40, 92)
    }
  }
  percussion.add(116 * BAR, 1, 49, 70)
  return Object.fromEntries(Object.entries(parts).map(([name, { notes }]) => [name, notes.sort((a, b) => a.startBeat - b.startBeat || a.pitch - b.pitch)]))
}

const step = (bar, value) => ({ atBeat: bar * BAR, value, curve: 'step' })
/** JigChop hears a change of style at the next bar line, so each is written half a bar before the bar it is for. */
const chop = (bar, value) => ({ atBeat: Math.max(0, bar * BAR - 2), value, curve: 'step' })

// JigChop's controls over the song. Source 0 is the written-by-rule style and 2 is silence until a key is played.
// Backbeat: 0 as played, 1 on two and four, 2 half-time, 3 jungle, 4 free. Fill and Repeat count bars.
export const CHOP = {
  source: [chop(0, 2), chop(20, 0), chop(47, 2), chop(50, 0), chop(63, 2), chop(64, 0), chop(116, 2)],
  backbeat: [chop(0, 3), chop(48, 2), chop(64, 3), chop(80, 1), chop(108, 3)],
  density: [chop(0, 62), chop(34, 74), chop(48, 34), chop(64, 80), chop(80, 42), chop(100, 55), chop(108, 85)],
  shuffle: [chop(0, 35), chop(34, 55), chop(48, 15), chop(64, 65), chop(80, 25), chop(100, 40), chop(108, 70)],
  stutter: [chop(0, 18), chop(34, 32), chop(48, 4), chop(64, 45), chop(80, 6), chop(108, 50)],
  gaps: [chop(0, 8), chop(48, 24), chop(64, 10), chop(80, 14), chop(108, 6)],
  reverse: [chop(0, 6), chop(48, 0), chop(64, 16), chop(80, 0), chop(108, 14)],
  swing: [chop(0, 0), chop(80, 34), chop(108, 12)]
}

const line = (bar, value, curve = 'linear') => ({ atBeat: bar * BAR, value, curve })

/** The hats' high-pass filter: it sweeps up and back over eight bars, and is always open at a crash, which would be thin without its lows. */
export function hatSweep () {
  const points = [step(0, 250)]
  for (const section of SECTIONS) {
    if (['carol', 'home'].includes(section.style)) continue
    for (let bar = section.bar; bar < section.bar + section.bars; bar += 4) {
      const crash = (bar - section.bar) % 8 === 0
      points.push(line(bar, crash ? 250 : 7000, 'smooth'))
      if (crash) points.push(line(bar + 0.5, 400, 'smooth'))
    }
  }
  points.push(line(116, 250, 'step'))
  return points
}

// JigSkream: slow vowels under the first drop, faster ones as it goes on. The numbers are its Talk length choices.
export const TALK = [step(0, 3), step(28, 6), step(32, 3), step(36, 7), step(40, 6), step(44, 8), step(64, 6), step(68, 8), step(72, 5), step(76, 9), step(108, 6), step(112, 8)]
export const SCREAM = [step(0, 40), line(20, 40), line(48, 62, 'step'), line(64, 55), line(80, 85, 'step'), line(108, 60), line(116, 90)]

// The riser: noise and a saw behind a filter that opens. Each closes again before the next.
export const RISE = [line(12, 180, 'smooth'), line(20, 11000, 'step'), line(60, 220, 'smooth'), line(64, 12000, 'step'), line(106, 400, 'smooth'), line(108, 12000, 'step')]

// The keys are held back for the carol and the ending, so that the drops have somewhere to go. Decibels.
export const KEYS = [step(0, -3), line(16, -3), line(19.9, -1, 'step'), step(20, 0), step(48, -2), step(64, 0), step(80, 1), line(116, -4, 'step')]

// The plucked bass is under the tune in the carol and drives the jazz.
export const PLUCK = [step(0, 5), step(48, 6), step(80, 10), step(116, 4)]

export const FADE = [step(0, 1), line(118, 1, 'linear'), line(121.75, 0)]

/** Two choirs. The pad is in A major and is tuned to each major key; the sung chord is on E, mostly
 * its fifth with only a trace of a third, so it does for the minor keys of the drops too. */
export const CHOIRS = {
  pad: { soundId: 862321, query: 'ethereal choir drone', label: 'Angels', places: [{ bar: 0, bars: 18, tune: 3 }, { bar: 48, bars: 15, tune: 5 }, { bar: 80, bars: 18, tune: 7 }, { bar: 114, bars: 8, tune: 7 }] },
  chord: { soundId: 508717, query: 'choral chord', label: 'Choir in the drops', places: [{ bar: 20, bars: 16, tune: -4 }, { bar: 36, bars: 12, tune: -4 }, { bar: 64, bars: 16, tune: -2 }, { bar: 108, bars: 8, tune: 0 }] }
}
/** Tuning moves half a bar ahead of each place, where the choir is not sounding. */
export const tuning = ({ places }) => places.map(({ bar, tune }) => step(Math.max(0, bar - 0.5), tune))
