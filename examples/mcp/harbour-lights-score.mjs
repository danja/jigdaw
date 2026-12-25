// examples/mcp/harbour-lights-score.mjs
//
// Harbour Lights as data: the sections, the notes of each part, the plugins of each track and the automation. D minor at 112 BPM.
export const TEMPO = 112
export const BAR = 4
export const SECTIONS = [
  { name: 'Intro', bar: 0, bars: 8 },
  { name: 'Verse', bar: 8, bars: 16 },
  { name: 'Chorus', bar: 24, bars: 8 },
  { name: 'Break', bar: 32, bars: 8 },
  { name: 'Last chorus', bar: 40, bars: 16 },
  { name: 'Outro', bar: 56, bars: 8 }
]
export const TOTAL_BARS = 64

// Each chord is its bass note and a voicing that moves as little as it can to the next.
const Dm9 = [38, [53, 57, 60, 64]]
const Bb = [34, [53, 57, 58, 62]]
const F = [41, [52, 55, 57, 60]]
const C = [36, [52, 55, 60, 62]]
const Dm = [38, [53, 57, 60, 62]]
const FoverA = [33, [53, 57, 60, 65]]
const Gm9 = [43, [53, 57, 58, 62]]
const Eb = [39, [55, 58, 62, 63]]
const Asus = [33, [52, 55, 57, 62]]
const A7 = [33, [52, 55, 57, 61]]
const VERSE = [Dm9, Bb, F, C]
const CHORUS = [Bb, C, Dm, FoverA]
const HARMONY = [
  ...VERSE, ...VERSE,
  ...VERSE, ...VERSE, ...VERSE, ...VERSE,
  ...CHORUS, ...CHORUS,
  Gm9, Gm9, Dm, Dm, Eb, Eb, Asus, A7,
  ...CHORUS, ...CHORUS, ...CHORUS, ...CHORUS,
  ...VERSE, Dm9, Bb, Dm9, Dm9
]

// The chorus tune: beat in the bar, pitch, length.
const HOOK = [
  [[0, 74, 1.5], [1.5, 72, 0.5], [2, 69, 1.5], [3.5, 70, 0.5]],
  [[0, 72, 1.5], [1.5, 67, 0.5], [2, 76, 1], [3, 74, 1]],
  [[0, 77, 1.5], [1.5, 76, 0.5], [2, 74, 1], [3, 72, 0.5], [3.5, 69, 0.5]],
  [[0, 72, 2.4], [2.5, 69, 0.5], [3, 67, 0.5], [3.5, 65, 0.5]],
  [[0, 74, 1.5], [1.5, 72, 0.5], [2, 69, 1.5], [3.5, 70, 0.5]],
  [[0, 72, 1], [1, 76, 1], [2, 79, 1.5], [3.5, 77, 0.5]],
  [[0, 81, 1.5], [1.5, 79, 0.5], [2, 77, 1], [3, 74, 1]],
  [[0, 76, 1], [1, 77, 0.5], [1.5, 76, 0.5], [2, 72, 1.9]]
]
// The verse only hints at it, on keys, in the gaps the chords leave.
const HINT = [[2.5, 69, 0.4], [3, 72, 0.4], [3.5, 74, 0.9]]
// The break's bowed line, a bar each.
const BOWED = [[[0, 62, 3.9]], [[0, 58, 2], [2, 60, 1.9]], [[0, 57, 3.9]], [[0, 53, 2], [2, 57, 1.9]], [[0, 58, 3.9]], [[0, 55, 2], [2, 58, 1.9]], [[0, 57, 3.9]], [[0, 61, 3.9]]]

const in_ = (bar, ...names) => SECTIONS.some(s => names.includes(s.name) && bar >= s.bar && bar < s.bar + s.bars)

/** Every part's notes, from beat 0 of the song. */
export function score () {
  const parts = { drums: [], bass: [], pad: [], keys: [], arp: [], lead: [], bow: [], bells: [], riser: [] }
  const add = (part, bar, beat, pitch, lengthBeats, velocity) => parts[part].push({ startBeat: bar * BAR + beat, lengthBeats, pitch, velocity })
  HARMONY.forEach(([root, voicing], bar) => {
    const chorus = in_(bar, 'Chorus', 'Last chorus')
    const beat = chorus || in_(bar, 'Verse')
    const lastOfEight = bar % 8 === 7

    if (beat || (in_(bar, 'Outro') && bar < 60)) {
      for (const at of chorus ? [0, 1, 2, 3] : [0, 1.75, 2.5]) add('drums', bar, at, 36, 0.2, at === 0 ? 118 : 106)
      for (const at of [1, 3]) add('drums', bar, at, 38, 0.2, 104)
      if (chorus) for (const at of [1, 3]) add('drums', bar, at, 39, 0.2, 72)
      for (let i = 0; i < (chorus ? 16 : 8); i++) {
        const at = i * (chorus ? 0.25 : 0.5)
        // The open hat has the off-beats of a chorus, and the closed hat what is left.
        if (chorus && at % 1 === 0.5) add('drums', bar, at, 46, 0.3, 78)
        else add('drums', bar, at, 42, 0.1, [84, 46, 66, 52][(at * 4) % 4])
      }
      if (lastOfEight) for (const [i, at] of [3.25, 3.5, 3.75].entries()) add('drums', bar, at, [48, 45, 41][i], 0.2, 88 + i * 10)
    } else if (in_(bar, 'Intro') && bar >= 4) {
      for (let i = 0; i < 8; i++) add('drums', bar, i / 2, 42, 0.1, i % 2 ? 50 : 70)
    } else if (bar >= 38 && bar < 40) {
      // The roll into the last chorus, getting louder all the way.
      const steps = bar === 38 ? 8 : 16
      for (let i = 0; i < steps; i++) add('drums', bar, i * 4 / steps, 38, 0.1, Math.round((bar === 38 ? 40 : 66) + i * 26 / steps * (bar === 38 ? 1 : 1.8)))
    }
    if ([24, 40, 48, 56].includes(bar)) add('drums', bar, 0, 49, 1, 104)

    if (chorus) for (let i = 0; i < 8; i++) add('bass', bar, i / 2, i % 2 ? root + 12 : root, 0.4, i % 2 ? 86 : 104)
    else if (in_(bar, 'Verse') || (in_(bar, 'Outro') && bar < 60)) {
      for (const [at, up, length] of [[0, 0, 1.4], [1.75, 0, 0.5], [2.5, 7, 0.4], [3, 12, 0.4], [3.5, 0, 0.4]]) add('bass', bar, at, root + up, length, at === 0 ? 106 : 90)
    } else if (in_(bar, 'Break') || bar >= 60) add('bass', bar, 0, root, 3.9, 84)

    for (const pitch of voicing) add('pad', bar, 0, pitch, 3.95, chorus ? 88 : 74)

    if (in_(bar, 'Verse', 'Outro')) {
      for (const at of bar < 60 ? [0, 1.5] : [0]) for (const pitch of voicing) add('keys', bar, at, pitch, at ? 0.7 : 1.2, at ? 62 : 74)
      if (bar % 4 === 1 || bar % 4 === 3) for (const [at, pitch, length] of HINT) add('keys', bar, at, pitch, length, 82)
    }

    if (!in_(bar, 'Break') && bar >= 2 && bar < 62) {
      const up = [0, 1, 2, 3, 2, 1, 3, 2]
      for (let i = 0; i < 16; i++) add('arp', bar, i / 4, voicing[up[i % 8]] + (i % 16 >= 8 ? 24 : 12), 0.2, i % 4 === 0 ? 92 : 66)
    }

    if (chorus) for (const [at, pitch, length] of HOOK[bar % 8]) {
      add('lead', bar, at, pitch, length, 96)
      // The second half of the last chorus has it in octaves.
      if (bar >= 48) add('bells', bar, at, pitch + 12, 0.5, 72)
    }
    if (in_(bar, 'Break')) {
      for (const [at, pitch, length] of BOWED[bar - 32]) add('bow', bar, at, pitch, length, 90)
      for (const [i, at] of [0, 1.5, 3].entries()) add('bells', bar, at, voicing[(i * 2 + bar) % 4] + 24, 0.5, 70)
    }
    if (in_(bar, 'Intro') && bar % 2 === 0) add('bells', bar, 0, voicing[3] + 24, 0.5, 66)
  })
  // Two bars into the first chorus, four into the last.
  parts.riser.push({ startBeat: 22 * BAR, lengthBeats: 2 * BAR, pitch: 57, velocity: 100 }, { startBeat: 36 * BAR, lengthBeats: 4 * BAR, pitch: 57, velocity: 100 })
  for (const notes of Object.values(parts)) notes.sort((a, b) => a.startBeat - b.startBeat || a.pitch - b.pitch)
  return parts
}

// Each track's plugins in order; the first takes its notes. `hall` and `echo` are the levels of its sends.
export const TRACKS = [
  { part: 'drums', label: 'Drums', gain: 0.75, pan: 0, hall: 0.06, plugins: [
    ['jigdrum', { kit: 3, room: 10, drive: 2, hat_level: -5, open_level: -6, cym_level: -4 }],
    ['jigcomp', { b1_threshold: -16, b1_ratio: 3, b1_attack: 25, b1_release: 90, b1_makeup: 2 }]] },
  { part: 'bass', label: 'Bass', gain: 0.75, pan: 0, plugins: [
    ['jigsynth', { osc1_wave: 0, osc2_wave: 1, osc2_detune: 6, osc2_level: 45, sub_level: 45, output: 11, cutoff: 420, resonance: 18, drive: 4, filter_env: 1.8, amp_attack: 2, amp_decay: 500, amp_sustain: 75, amp_release: 90, flt_decay: 260, flt_sustain: 20, voices: 1, glide: 25 }],
    ['jigbass', { frequency: 90, harmonics: 25, drive: 4, sub: 0, mono_below: 150 }],
    ['jigduck', { trigger_source: 1, sensitivity: -30, depth: 7, length: 35 }]] },
  { part: 'pad', label: 'Pad', gain: 0.5, pan: 0, hall: 0.3, bus: true, plugins: [
    ['jigsynth', { osc1_wave: 0, osc2_wave: 0, osc2_detune: 12, osc2_level: 80, cutoff: 900, resonance: 8, filter_env: 0.6, amp_attack: 350, amp_decay: 1500, amp_sustain: 85, amp_release: 1600, flt_attack: 700, flt_sustain: 60, lfo1_rate: 0.13, mod1_source: 1, mod1_dest: 3, mod1_amount: 12, unison: 2, unison_detune: 18 }],
    ['jigeq', { b1_on: 1, b1_freq: 160, b1_slope: 1, b3_on: 1, b3_freq: 350, b3_gain: -3 }],
    ['jigstereo', { width: 135, bass_mono: 200 }],
    ['jigduck', { trigger_source: 1, sensitivity: -30, depth: 9, length: 60 }]] },
  { part: 'keys', label: 'Tine keys', gain: 0.4, pan: -0.2, hall: 0.2, echo: 0.12, bus: true, plugins: [
    ['jigkeys', { instrument: 1, tone: 58, tremolo: 25, tremolo_rate: 4.2 }],
    ['jigmod', { mode: 0, rate_hz: 0.6, depth: 35, mix: 35 }]] },
  { part: 'arp', label: 'Arp', gain: 0.4, pan: 0.25, hall: 0.15, echo: 0.3, bus: true, plugins: [
    ['jigsynth', { osc1_wave: 4, osc1_pw: 30, osc2_level: 0, output: 12, cutoff: 700, resonance: 35, filter_env: 1.6, amp_attack: 1, amp_decay: 220, amp_sustain: 0, amp_release: 180, flt_attack: 1, flt_decay: 160, flt_sustain: 0 }],
    ['jigeq', { b1_on: 1, b1_freq: 250, b1_slope: 1 }]] },
  { part: 'lead', label: 'Lead', gain: 0.75, pan: 0, hall: 0.22, echo: 0.25, plugins: [
    ['jigsynth', { osc1_wave: 0, osc2_wave: 1, osc2_detune: 9, osc2_level: 60, cutoff: 2600, resonance: 15, filter_env: 0.8, amp_attack: 8, amp_decay: 600, amp_sustain: 75, amp_release: 220, voices: 1, glide: 45, lfo1_rate: 5.2, mod1_source: 1, mod1_dest: 0, mod1_amount: 1 }],
    ['jigdistort', { mode: 0, drive: 9 }],
    ['jigeq', { b1_on: 1, b1_freq: 220, b1_slope: 1, b5_on: 1, b5_freq: 2600, b5_gain: 2, b5_q: 0.8 }]] },
  { part: 'bow', label: 'Bowed string', gain: 0.8, pan: -0.1, hall: 0.4, plugins: [
    ['jigstring', { excitation: 1, body: 3, position: 14, brightness: 55, bow_pressure: 55, voices: 2 }]] },
  { part: 'bells', label: 'Glass bells', gain: 0.45, pan: 0.3, hall: 0.4, echo: 0.25, plugins: [
    ['jigperc', { object: 3, material: 2, decay: 160, mallet: 2, output: 3 }]] },
  { part: 'riser', label: 'Riser', gain: 0.4, pan: 0, hall: 0.3, plugins: [
    ['jigsynth', { osc1_wave: 0, osc2_level: 40, osc2_detune: 25, noise_level: 80, cutoff: 200, resonance: 40, filter_env: 0, key_track: 0, amp_attack: 3000, amp_sustain: 100, amp_release: 200, voices: 1 }]] }
]

/** The two returns every send goes to. */
export const RETURNS = {
  hall: { label: 'Hall', gain: 1.6, plugins: [['jigverb', { character: 1, size: 65, decay: 2.8, mix: 100, low_cut: 220, high_cut: 9000 }]] },
  echo: { label: 'Echo', gain: 1.2, plugins: [['jigdelay', { mode: 1, time_beats: 7, feedback: 38, low_cut: 300, high_cut: 5500, duck: 6, mix: 100 }]] }
}
export const BUS = ['jigglue', { threshold: -14, ratio: 0, attack: 4, release: 2, key_hpf: 3 }]
export const MASTER = [
  ['jigeq', { b1_on: 1, b1_type: 3, b1_freq: 28, b1_slope: 3, b7_on: 1, b7_freq: 10000, b7_gain: 1.5 }],
  ['jigglue', { threshold: -10, ratio: 0, attack: 5, release: 4, key_hpf: 3 }],
  ['jiglimit', { drive: 5, ceiling: -1, release: 120, lookahead: 2 }]
]

const at = (bar, value, curve = 'smooth') => ({ atBeat: bar * BAR, value, curve })
/** Automation: the part, which of its plugins, the control and its points. */
export const ENVELOPES = [
  ['pad', 0, 'cutoff', [at(0, 350), at(8, 900, 'step'), at(20, 900), at(24, 2400, 'step'), at(32, 700), at(40, 2800, 'step'), at(56, 1500), at(64, 300)]],
  ['arp', 0, 'cutoff', [at(2, 250), at(8, 700), at(24, 2000), at(32, 900, 'step'), at(40, 1500), at(56, 2800), at(62, 300)]],
  ['riser', 0, 'cutoff', [at(22, 200), at(24, 9000, 'step'), at(36, 150), at(40, 12000, 'step')]]
]
export const FADE = [at(0, 1, 'step'), at(61, 1), at(64, 0)]
