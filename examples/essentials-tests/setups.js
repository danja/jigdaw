// examples/essentials-tests/setups.js
//
// One setup for each Jig Essentials plugin: what plays into it, how it is set, and what should be heard. run.js builds each over MCP, and the
// checklist is written from these, so neither can say something the other does not.
//
// A setup has `tracks`, each a chain of [plugin, settings] with its clips, and perhaps a `master` chain. The plugin under test is the one it is named
// for. An effect is rendered twice, bypassed (`dry`) and on (`wet`). `check` returns [passed, what was measured] pairs. Times are in beats.
import { difference, MIN_DB } from './analyse.js'

export const BPM = 120
const db = value => value <= MIN_DB ? 'silence' : `${value.toFixed(1)} dB`
const span = n => [...Array(n).keys()]
const note = (pitch, startBeat, lengthBeats, velocity = 100) => ({ pitch, startBeat, lengthBeats, velocity })
const clip = (lengthBeats, notes, extra = {}) => ({ startBeat: 0, lengthBeats, notes, ...extra })
const mean = values => values.reduce((a, b) => a + b, 0) / values.length

// The sounds the effects are given. All of them are Jig Essentials instruments too, and are tested first.
const CLEAN = { osc1_wave: 3, osc2_level: 0, filter_env: 0, cutoff: 12000, resonance: 0 }
const LEAD = { osc2_level: 0, filter_env: 0, cutoff: 5000, resonance: 0 }
const PLUCK = { osc2_level: 0, amp_decay: 120, amp_sustain: 0, amp_release: 40 }
const PAD = { amp_attack: 60, amp_release: 300, filter_env: 0, cutoff: 8000 }
const HISS = { osc1_wave: 3, osc1_octave: -2, osc2_level: 0, noise_level: 100, filter_model: 3, cutoff: 800, filter_env: 0, key_track: 0, resonance: 0, output: -14 }

const CHORDS = [[60, 64, 67], [57, 60, 64], [53, 57, 60], [55, 59, 62]]
const pad = clip(16, CHORDS.flatMap((chord, bar) => chord.map(pitch => note(pitch, bar * 4, 3.9))))
const held = clip(16, CHORDS.flatMap((chord, bar) => chord.map(pitch => note(pitch, bar * 4, 4))))
const melody = pitches => clip(16, pitches.map((pitch, i) => note(pitch, i * 2, 1.8)))
const stabs = clip(16, span(4).map(bar => note(60, bar * 4, 0.2)))
const beat = (bars, hats = true) => clip(bars * 4, span(bars).flatMap(bar => [
  note(36, bar * 4, 0.25, 110), note(36, bar * 4 + 2, 0.25, 110), note(38, bar * 4 + 1, 0.25), note(38, bar * 4 + 3, 0.25),
  ...(hats ? span(8).map(i => note(42, bar * 4 + i / 2, 0.1, 70)) : [])
]))

// The phrase every pitched instrument plays: four notes, a chord, and a bar of silence to end in.
const PHRASE = [60, 64, 67, 72]
const phrase = chord => clip(16, [...PHRASE.map((pitch, i) => note(pitch, i * 2, 1.5)), ...chord.map(pitch => note(pitch, 8, 3))])
const TUNED = 'The four notes are in tune within a quarter of a semitone, it dies away after the last, and the chord is not squashed by its limiter'
const inTune = wet => {
  const off = PHRASE.map((pitch, i) => { const heard = wet.pitch(i * 2 + 0.4, i * 2 + 1.2); return heard === null ? null : heard - pitch })
  return [off.every(d => d !== null && Math.abs(d) < 0.25), `notes off by ${off.map(d => d === null ? 'no pitch' : Math.round(d * 100)).join(', ')} cents`]
}
const diesAway = wet => {
  const [on, after] = [wet.rms(8, 10), wet.rms(15, 16)]
  return [after < on - 12, `last chord ${db(on)}, a bar later ${db(after)}`]
}
// Every instrument ends in a soft limiter, so it cannot clip and its peak says nothing. Turned down before the limiter, a chord that was clean comes out
// lower by just as much, and one that was being squashed by less.
const QUIETER = -18
const clean = ({ wet, quiet }) => {
  const squashed = quiet.peak(8, 11) - QUIETER - wet.peak(8, 11)
  return [squashed < 1, `the limiter takes ${squashed.toFixed(1)} dB off the chord's peak`]
}
const instrument = (name, settings, extra = {}) => ({
  name, kind: 'Instrument', quieter: QUIETER, plays: 'Four single notes, then a chord', expect: TUNED,
  tracks: [{ label: name, chain: [[name, settings]], clips: [phrase([60, 64, 67])] }],
  check: ({ wet, quiet }) => [inTune(wet), diesAway(wet), clean({ wet, quiet })], ...extra
})

const C_MAJOR = [0, 2, 4, 5, 7, 9, 11]
const lineOf = (wet, step) => span(Math.floor(16 / step)).map(i => wet.pitch(i * step + step * 0.15, i * step + step * 0.85)).filter(p => p !== null)
const inScale = (line, scale) => {
  const good = line.filter(p => scale.includes(((Math.round(p) % 12) + 12) % 12)).length
  return [line.length > 0 && good / line.length >= 0.9, `${good} of ${line.length} pitches heard are in the scale`]
}
const onGrid = (onsets, step, least) => {
  const good = onsets.filter(b => Math.abs(b / step - Math.round(b / step)) * step < 0.06).length
  return [onsets.length >= least && good / onsets.length >= 0.9, `${onsets.length} starts, ${good} on the grid`]
}

const louder = (what, wet, dry, least, most = Infinity) => {
  const change = wet - dry
  return [change >= least && change <= most, `${what} ${change >= 0 ? '+' : ''}${change.toFixed(1)} dB (${db(dry)} to ${db(wet)})`]
}
const untouched = ({ wet, dry }) => {
  const most = difference(wet, dry)
  return [[dry.rms() > -60, `source ${db(dry.rms())}`], [most <= MIN_DB, `largest difference from bypassed: ${db(most)}`]]
}
const ends = (wet, dry, most) => [Math.abs(wet - dry) < most, `overall level changes by ${(wet - dry).toFixed(1)} dB`]

/** How far the kick stands over the hat half a beat after the snare. */
const gap = s => mean(span(4).map(bar => s.rms(bar * 4, bar * 4 + 0.2) - s.rms(bar * 4 + 1.5, bar * 4 + 1.6)))

const effect = (name, settings, source, rest) => ({
  name, kind: 'Effect', compare: true,
  tracks: [{ label: source[0], chain: [[source[0], source[1]], [name, settings]], clips: [source[2]] }], ...rest
})

export const SETUPS = [
  // Instruments, which the rest depend on.
  instrument('jigsynth', { osc2_detune: 0 }),
  {
    name: 'jigdrum', kind: 'Instrument', plays: 'A rock beat: kick, snare and eighth-note hats', expect: 'A start on every eighth, kick on 1 and 3, hats at the top',
    tracks: [{ label: 'jigdrum', chain: [['jigdrum', {}]], clips: [beat(4)] }],
    check: ({ wet }) => {
      const kick = mean(span(4).map(bar => wet.band(30, 120, bar * 4, bar * 4 + 0.4)))
      const hat = mean(span(4).map(bar => wet.band(30, 120, bar * 4 + 3.5, bar * 4 + 3.9)))
      const onsets = wet.onsets()
      const heard = span(32).filter(i => onsets.some(b => Math.abs(b - i / 2) < 0.06)).length
      return [[heard >= 31, `${heard} of 32 eighths start a sound`], [kick - hat > 12, `lows ${db(kick)} on the kick, ${db(hat)} on a hat`],
        [wet.band(6000, 16000) > -60, `highs ${db(wet.band(6000, 16000))}`]]
    }
  },
  instrument('jigkeys', { instrument: 1 }),
  instrument('jigstring', {}),
  instrument('jigperc', { resonator: 60 }, { expect: TUNED + '. A wooden bar, as a marimba' }),
  instrument('jigwind', {}, {
    plays: 'Five single notes, since it plays one at a time', tracks: [{ label: 'jigwind', chain: [['jigwind', {}]], clips: [phrase([60])] }]
  }),
  instrument('jiggm', {}, { expect: TUNED + '. Piano, from its built-in sounds' }),
  instrument('jigsampler', { loop: 1, release: 120 }, { expect: TUNED + '. The sample it comes with, middle C as a sine' }),

  // Writers of MIDI, each into an instrument.
  {
    name: 'jigarp', kind: 'MIDI generator', plays: 'Held chords (C, Am, F, G) into it, and it into JigSynth', expect: 'Sixteenth notes, each a note of the chord held',
    tracks: [{ label: 'Arpeggio', chain: [['jigarp', { octaves: 2, gate: 60 }], ['jigsynth', PLUCK]], clips: [held] }],
    check: ({ wet }) => {
      const good = span(64).filter(i => { const p = wet.pitch(i / 4 + 0.03, i / 4 + 0.22); return p !== null && CHORDS[Math.floor(i / 16)].some(c => (Math.round(p) - c) % 12 === 0) }).length
      return [onGrid(wet.onsets(), 0.25, 56), [good >= 56, `${good} of 64 sixteenths are notes of the chord`]]
    }
  },
  {
    name: 'jigbassgen', kind: 'MIDI generator', plays: 'Nothing into it, and it into JigSynth', expect: 'A walking bass in A minor, below middle C',
    tracks: [{ label: 'Bass', chain: [['jigbassgen', { style: 2, harmony: 1, key: 9, density: 60 }], ['jigsynth', LEAD]], clips: [] }],
    check: ({ wet }) => {
      const line = lineOf(wet, 1)
      return [[line.length >= 12, `${line.length} of 16 beats have a note`], inScale(line, C_MAJOR), [line.length > 0 && Math.max(...line) < 60, `highest note ${Math.round(Math.max(...line))}`],
        [new Set(line.map(Math.round)).size >= 4, `${new Set(line.map(Math.round)).size} different notes`]]
    }
  },
  {
    name: 'jigbeatgen', kind: 'MIDI generator', plays: 'Nothing into it, and it into JigDrum', expect: 'A house beat on the sixteenth grid, kick on every beat',
    tracks: [{ label: 'Beat', chain: [['jigbeatgen', { style: 2, humanise: 0 }], ['jigdrum', {}]], clips: [] }],
    check: ({ wet }) => {
      const kicks = span(16).filter(b => wet.band(30, 120, b, b + 0.4) > wet.band(30, 120) - 6).length
      return [onGrid(wet.onsets(), 0.25, 16), [kicks >= 14, `${kicks} of 16 beats have a kick`]]
    }
  },
  {
    name: 'jigchordgen', kind: 'MIDI generator', plays: 'Nothing into it, and it into JigSynth as sine waves', expect: 'A chord a bar in C major, changing from bar to bar',
    tracks: [{ label: 'Chords', chain: [['jigchordgen', {}], ['jigsynth', CLEAN]], clips: [] }],
    check: ({ wet }) => {
      const bars = span(4).map(bar => wet.pitchClasses(bar * 4 + 1, bar * 4 + 3.5))
      const outside = Math.max(...bars.map(share => share.reduce((sum, value, i) => sum + (C_MAJOR.includes(i) ? 0 : value), 0)))
      const names = bars.map(share => share.map((value, i) => value > 0.08 ? i : -1).filter(i => i >= 0).join('.'))
      return [[bars.every(share => share.some(v => v > 0)) && outside < 0.03, `at most ${(outside * 100).toFixed(1)}% of the sound is outside the key`],
        [names.every(n => n.split('.').length >= 3), `notes in each bar (C is 0): ${names.join(', ')}`], [new Set(names).size >= 2, `${new Set(names).size} different chords`]]
    }
  },
  {
    name: 'jigmelgen', kind: 'MIDI generator', plays: 'Nothing into it, and it into JigSynth', expect: 'A melody in C major, between middle C and two octaves up',
    tracks: [{ label: 'Melody', chain: [['jigmelgen', {}], ['jigsynth', { ...LEAD, amp_release: 10 }]], clips: [] }],
    check: ({ wet }) => {
      const line = lineOf(wet, 0.25)
      return [[line.length >= 24, `a note in ${line.length} of 64 sixteenths`], inScale(line, C_MAJOR),
        [line.length > 0 && Math.min(...line) > 59 && Math.max(...line) < 85, `notes from ${Math.round(Math.min(...line))} to ${Math.round(Math.max(...line))}`],
        [new Set(line.map(Math.round)).size >= 4, `${new Set(line.map(Math.round)).size} different notes`]]
    }
  },

  // Tone.
  effect('jigeq', { b1_on: 1, b1_type: 3, b1_freq: 120, b1_slope: 3, b4_on: 1, b4_freq: 1000, b4_gain: 6, b4_q: 1 }, ['jigdrum', {}, beat(4)], {
    plays: 'A drum beat', expect: 'A low cut at 120 Hz takes out the kick\'s lows, a bell adds 6 dB at 1 kHz, and 5 kHz stays as it was',
    check: ({ wet, dry }) => [louder('30 to 60 Hz', wet.band(30, 60), dry.band(30, 60), -60, -15), louder('900 to 1100 Hz', wet.band(900, 1100), dry.band(900, 1100), 5, 6.5),
      louder('5 to 6 kHz', wet.band(5000, 6000), dry.band(5000, 6000), -1, 1)]
  }),
  effect('jigtilt', { tilt: 3 }, ['jigsynth', PAD, pad], {
    plays: 'A sawtooth pad', expect: 'Darker below 1 kHz and brighter above, by 3 dB an octave',
    check: ({ wet, dry }) => [louder('200 to 300 Hz', wet.band(200, 300), dry.band(200, 300), -8, -4), louder('4 to 5 kHz', wet.band(4000, 5000), dry.band(4000, 5000), 4.5, 8.5)]
  }),
  effect('jigfilter', { cutoff: 500, resonance: 30, lfo_depth: 2, sync: 1, rate_beats: 3 }, ['jigsynth', PAD, pad], {
    plays: 'A sawtooth pad', expect: 'The top goes, and the brightness sweeps once a bar',
    check: ({ wet, dry }) => {
      const range = s => { const levels = span(12).map(i => s.band(700, 2500, 0.5 + i / 4, 0.9 + i / 4)); return Math.max(...levels) - Math.min(...levels) }
      return [louder('5 to 10 kHz', wet.band(5000, 10000), dry.band(5000, 10000), -100, -20), [range(wet) > range(dry) + 8, `brightness moves by ${range(wet).toFixed(1)} dB in a bar, ${range(dry).toFixed(1)} bypassed`]]
    }
  }),
  effect('jigbass', { frequency: 120, harmonics: 70, drive: 9 }, ['jigsynth', CLEAN, melody([33, 36, 31, 28, 33, 36, 31, 28])], {
    plays: 'A bass line of plain sine waves', expect: 'Harmonics above the note that were not there, and the note itself still there',
    check: ({ wet, dry }) => [louder('120 to 500 Hz', wet.band(120, 500), dry.band(120, 500), 10), louder('30 to 80 Hz', wet.band(30, 80), dry.band(30, 80), -3, 3)]
  }),
  effect('jigdistort', { mode: 1, drive: 18 }, ['jigsynth', CLEAN, melody([57, 60, 64, 62, 57, 60, 64, 62])], {
    plays: 'A melody of plain sine waves', expect: 'Tube harmonics appear, and auto-gain keeps the level within 4 dB',
    check: ({ wet, dry }) => [louder('700 Hz to 4 kHz', wet.band(700, 4000), dry.band(700, 4000), 15), louder('Overall', wet.rms(), dry.rms(), -4, 4)]
  }),

  // Level.
  effect('jigcomp', { b1_threshold: -30, b1_ratio: 4, b1_attack: 1, b1_release: 80, b1_makeup: 8 }, ['jigdrum', {}, beat(4)], {
    plays: 'A drum beat', expect: 'The gap between the loud kick and the quiet hats narrows by at least 3 dB',
    check: ({ wet, dry }) => [[gap(dry) - gap(wet) >= 3, `kick over hat: ${gap(dry).toFixed(1)} dB bypassed, ${gap(wet).toFixed(1)} dB on`]]
  }),
  {
    name: 'jigglue', kind: 'Effect', compare: true, plays: 'Drums and a pad, with it on the master', expect: 'The kick stands out less from what follows it, by at least 2 dB, and the pad is still there',
    tracks: [{ label: 'Drums', chain: [['jigdrum', {}]], clips: [beat(4)] }, { label: 'Pad', chain: [['jigsynth', { ...PAD, output: -6 }]], clips: [pad] }],
    master: [['jigglue', { threshold: -32, ratio: 1, attack: 1, release: 0, makeup: 4 }]],
    check: ({ wet, dry }) => [[gap(dry) - gap(wet) >= 2, `kick over what follows: ${gap(dry).toFixed(1)} dB bypassed, ${gap(wet).toFixed(1)} dB on`], louder('Between hits', wet.rms(1.5, 1.6), dry.rms(1.5, 1.6), -12, 12)]
  },
  effect('jiglimit', { drive: 12, ceiling: -1 }, ['jigdrum', {}, beat(4)], {
    plays: 'A drum beat, driven 12 dB harder', expect: 'Louder, with no peak over the -1 dB ceiling',
    check: ({ wet, dry }) => [[dry.peak() + 12 > -1, `unlimited, the peak would be ${(dry.peak() + 12).toFixed(1)} dB`], [wet.peak() <= -0.95, `peak ${db(wet.peak())}`], louder('Average', wet.rms(), dry.rms(), 4)]
  }),
  effect('jiggate', { threshold: -30, hold: 20, release: 60 }, ['jigdrum', { room: 80 }, beat(4, false)], {
    plays: 'Kick and snare with a lot of room', expect: 'The hits keep their level and the room between them goes',
    check: ({ wet, dry }) => {
      const at = (s, from, to) => mean(span(16).map(b => s.rms(b + from, b + to)))
      return [louder('Hits', at(wet, 0, 0.1), at(dry, 0, 0.1), -1.5, 1.5), louder('Between them', at(wet, 0.8, 0.95), at(dry, 0.8, 0.95), -200, -12)]
    }
  }),
  effect('jigtrans', { attack_gain: 9, sustain_gain: -12, clip: 1 }, ['jigdrum', { room: 40 }, beat(4, false)], {
    plays: 'Kick and snare', expect: 'More of the hit and less of what follows it, with its soft clip keeping the hit under full scale',
    check: ({ wet, dry }) => {
      const hit = s => mean(span(16).map(b => s.peak(b, b + 0.1) - s.rms(b + 0.3, b + 0.6)))
      return [[hit(wet) - hit(dry) >= 6, `hit over body: ${hit(dry).toFixed(1)} dB bypassed, ${hit(wet).toFixed(1)} dB on`]]
    }
  }),
  {
    name: 'jigduck', kind: 'Effect', compare: true, plays: 'A pad through it, with a kick on beats 1 and 3 on its sidechain. The kick\'s own track is muted', expect: 'The pad dips at the kick, and not on beats 2 and 4',
    tracks: [{ label: 'Kick', muted: true, chain: [['jigdrum', { room: 0 }]], clips: [clip(16, span(8).map(i => note(36, i * 2, 0.25, 120)))] },
      { label: 'Pad', chain: [['jigsynth', PAD], ['jigduck', { trigger_source: 1, depth: 12, length: 60 }]], clips: [pad] }],
    wires: [{ from: 'jigdrum', to: 'jigduck', toPort: 1 }],
    check: ({ wet, dry }) => {
      const change = at => mean(span(3).map(i => wet.rms(i * 4 + 2 + at, i * 4 + 2.15 + at) - dry.rms(i * 4 + 2 + at, i * 4 + 2.15 + at)))
      return [[change(0.03) < -6, `just after the kick ${change(0.03).toFixed(1)} dB`], [Math.abs(change(1.1)) < 1, `a beat later ${change(1.1).toFixed(1)} dB`]]
    }
  },
  effect('jigutil', { gain: -6, pan: 0.5 }, ['jigsynth', PAD, pad], {
    plays: 'A pad', expect: '6 dB quieter and to the right',
    check: ({ wet, dry }) => [louder('Right', wet.rms(0, 16, 'right'), dry.rms(0, 16, 'right'), -6.1, -5.9), louder('Left', wet.rms(0, 16, 'left'), dry.rms(0, 16, 'left'), -40, -9)]
  }),
  effect('jigpmix', { probability: 50, unit: 1 }, ['jigdrum', {}, beat(8)], {
    plays: 'Eight bars of drums', expect: 'Some bars play as they were and the others are silent',
    check: ({ wet, dry }) => {
      const change = span(8).map(bar => wet.rms(bar * 4 + 0.2, bar * 4 + 3.8) - dry.rms(bar * 4 + 0.2, bar * 4 + 3.8))
      const [plays, silent] = [change.filter(c => Math.abs(c) < 0.5).length, change.filter(c => c < -40).length]
      return [[plays > 0 && silent > 0 && plays + silent === 8, `${plays} bars play, ${silent} are silent, of 8`]]
    }
  }),

  // Pitch.
  effect('jigpitch', { semitones: 7 }, ['jigsynth', LEAD, melody(PHRASE)], {
    plays: 'A melody', expect: 'Every note a fifth higher',
    check: ({ wet }) => { const off = PHRASE.map((p, i) => { const heard = wet.pitch(i * 2 + 0.5, i * 2 + 1.4); return heard === null ? 99 : heard - p }); return [[off.every(d => Math.abs(d - 7) < 0.2), `moved by ${off.map(d => d.toFixed(2)).join(', ')} semitones`]] }
  }),
  {
    name: 'jigtune', kind: 'Effect', compare: true, plays: 'A melody put 35 cents sharp by JigPitch', expect: 'Each note comes back to within 10 cents of the scale',
    tracks: [{ label: 'Melody', chain: [['jigsynth', LEAD], ['jigpitch', { cents: 35 }], ['jigtune', { speed: 10 }]], clips: [melody(PHRASE)] }],
    check: ({ wet, dry }) => {
      const off = s => PHRASE.map((p, i) => { const heard = s.pitch(i * 2 + 0.7, i * 2 + 1.5); return heard === null ? 9999 : Math.round((heard - p) * 100) })
      return [[off(dry).every(c => c > 25 && c < 45), `bypassed ${off(dry).join(', ')} cents out`], [off(wet).every(c => Math.abs(c) <= 10), `tuned ${off(wet).join(', ')} cents out`]]
    }
  },
  effect('jigharmony', { v1_interval: 3, v1_level: 0, humanise: 0 }, ['jigsynth', LEAD, melody([60, 62, 64, 67, 60, 62, 64, 67])], {
    plays: 'A melody of C, D, E and G', expect: 'A second voice a third above, in C major: E, F, G and B',
    check: ({ wet, dry }) => {
      const hz = p => 440 * 2 ** ((p - 69) / 12)
      const change = [64, 65, 67, 71].map((p, i) => { const at = s => s.band(hz(p) * 0.975, hz(p) * 1.025, i * 2 + 0.4, i * 2 + 1.6); return at(wet) - at(dry) })
      return [[change.every(c => c > 12), `the third above each note rises by ${change.map(c => c.toFixed(0)).join(', ')} dB`]]
    }
  }),
  effect('jigtapestop', { stop_time: 1000 }, ['jigsynth', LEAD, clip(16, [note(69, 0, 16)])], {
    plays: 'One long note. Stop is automated: on at beat 8, off at beat 12', expect: 'The note falls in pitch to silence, then comes back to where it was',
    envelopes: [{ symbol: 'stop', points: [{ atBeat: 0, value: 0, curve: 'step' }, { atBeat: 8, value: 1, curve: 'step' }, { atBeat: 12, value: 0, curve: 'step' }] }],
    check: ({ wet }) => {
      const [before, falling, back] = [wet.pitch(6, 7), wet.pitch(8.7, 8.95), wet.pitch(14, 15)]
      const say = p => p === null ? 'none' : p.toFixed(1)
      return [[before !== null && falling !== null && falling < before - 2, `note ${say(before)} before, ${say(falling)} as it slows`], [wet.rms(11, 11.9) < -60, `stopped: ${db(wet.rms(11, 11.9))}`],
        [back !== null && Math.abs(back - 69) < 0.1, `note ${say(back)} after`]]
    }
  }),

  // Space and movement.
  effect('jigdelay', { feedback: 40, mix: 35 }, ['jigsynth', PLUCK, stabs], {
    plays: 'One short note a bar', expect: 'Quarter-note echoes, each fainter than the last',
    check: ({ wet, dry }) => {
      const echoes = [1, 2, 3].map(b => mean(span(4).map(bar => wet.rms(bar * 4 + b, bar * 4 + b + 0.25))))
      const steps = [echoes[0] - echoes[1], echoes[1] - echoes[2]]
      return [[echoes[0] > dry.rms(1, 1.25) + 20, `first echo ${db(echoes[0])}, bypassed ${db(dry.rms(1, 1.25))}`], [steps.every(s => s > 5 && s < 11), `each fainter by ${steps.map(s => s.toFixed(1)).join(', ')} dB`]]
    }
  }),
  ...[['jigverb', { decay: 2.5, mix: 35 }, 'A tail after each note, dying away'], ['jigir', { response: 2, mix: 40 }, 'The sound of a hall after each note, dying away']].map(([name, settings, expect]) =>
    effect(name, settings, ['jigsynth', PLUCK, stabs], {
      plays: 'One short note a bar', expect,
      check: ({ wet, dry }) => {
        const at = (s, from) => mean(span(4).map(bar => s.rms(bar * 4 + from, bar * 4 + from + 0.5)))
        return [louder('A beat after the note', at(wet, 1), at(dry, 1), 20), [at(wet, 1) - at(wet, 3) > 6, `two beats later ${(at(wet, 1) - at(wet, 3)).toFixed(1)} dB fainter`], [wet.correlation() < 0.99, `correlation ${wet.correlation().toFixed(2)}`]]
      }
    })),
  effect('jigmod', { depth: 60 }, ['jigsynth', PAD, pad], {
    plays: 'A mono pad', expect: 'Chorus: a wider sound. A half and half mix of a sound and its delayed copies is about 3 dB quieter',
    check: ({ wet, dry }) => [[dry.correlation() > 0.999 && wet.correlation() < 0.97, `correlation ${dry.correlation().toFixed(2)} bypassed, ${wet.correlation().toFixed(2)} on`], ends(wet.rms(), dry.rms(), 5)]
  }),
  effect('jigstereo', { spread: 70 }, ['jigsynth', PAD, pad], {
    plays: 'A mono pad', expect: 'Width it did not have, at about the same level',
    check: ({ wet, dry }) => [[dry.correlation() > 0.999 && wet.correlation() < 0.9, `correlation ${dry.correlation().toFixed(2)} bypassed, ${wet.correlation().toFixed(2)} on`], ends(wet.rms(), dry.rms(), 3)]
  }),

  // Voice and repair.
  effect('jigvoc', { level_on: 1, level_threshold: -30, presence: 4 }, ['jigsynth', { ...LEAD, output: 6 }, clip(16, span(8).flatMap(i => [note(60, i * 2, 1.8, i % 2 ? 40 : 120), note(24, i * 2, 1.8, 40)]))], {
    plays: 'A line that is loud then soft, over a low rumble, standing in for a voice', expect: 'Less rumble, more presence, and the soft notes nearer the loud ones',
    check: ({ wet, dry }) => {
      const gap = s => mean([0, 4, 8, 12].map(b => s.rms(b + 0.6, b + 1.7) - s.rms(b + 2.6, b + 3.7)))
      return [louder('25 to 45 Hz', wet.band(25, 45), dry.band(25, 45), -60, -6), louder('3 to 5 kHz over the middle', wet.band(3000, 5000) - wet.band(400, 900), dry.band(3000, 5000) - dry.band(400, 900), 2),
        [gap(dry) - gap(wet) > 1.5, `loud over soft: ${gap(dry).toFixed(1)} dB bypassed, ${gap(wet).toFixed(1)} dB on`]]
    }
  }),
  {
    name: 'jigdenoise', kind: 'Effect', compare: true, plays: 'Short notes over steady hiss, with it on the master', expect: 'After a few seconds the hiss between notes falls by at least 8 dB, and the notes stay',
    tracks: [{ label: 'Notes', chain: [['jigsynth', LEAD]], clips: [clip(32, span(16).map(i => note([60, 64, 67, 72][i % 4], i * 2, 0.8)))] },
      { label: 'Hiss', chain: [['jigsynth', HISS]], clips: [clip(32, [note(12, 0, 32)])] }],
    master: [['jigdenoise', { reduction: 18 }]],
    check: ({ wet, dry }) => {
      const at = (s, from, to) => mean(span(7).map(i => s.rms(18 + i * 2 + from, 18 + i * 2 + to)))
      return [louder('Between notes', at(wet, 1.5, 1.85), at(dry, 1.5, 1.85), -60, -8), louder('Notes', at(wet, 0.2, 0.7), at(dry, 0.2, 0.7), -2, 2)]
    }
  },

  // Meters, which must change nothing.
  ...[['jigmeter', {}, 'A drum beat', ['jigdrum', {}, beat(4)]], ['jigspect', {}, 'A drum beat', ['jigdrum', {}, beat(4)]], ['jigtuner', {}, 'Single notes', ['jigsynth', LEAD, melody(PHRASE)]]].map(([name, settings, plays, source]) =>
    effect(name, settings, source, { kind: 'Meter', plays, expect: 'The sound passes through unchanged, sample for sample', check: untouched })),

  // Played by hand: its buttons are presses, which only a playing session has.
  {
    name: 'jigloop', kind: 'Effect', live: true, press: 'record', plays: 'A bar of silence, one bar of drums, then nothing. Record is pressed in the silence', expect: 'The bar goes round again after the drums have stopped',
    tracks: [{ label: 'jigdrum', chain: [['jigdrum', {}], ['jigloop', { sync: 2, length: 1 }]], clips: [{ ...beat(1), startBeat: 4 }] }],
    // The recording begins with the first drum.
    check: ({ wet }) => {
      const bars = span(4).map(bar => wet.rms(bar * 4 + 0.05, bar * 4 + 3.95))
      return [[bars[0] > -50, `the bar as played ${db(bars[0])}`], [bars.slice(1).every(b => Math.abs(b - bars[0]) < 1.5), `the next three ${bars.slice(1).map(db).join(', ')}`]]
    }
  }
]
