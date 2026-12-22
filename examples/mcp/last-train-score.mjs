// examples/mcp/last-train-score.mjs
const harmony = {
  Am: [45, 57, 60, 64, 67, 71], F: [41, 53, 57, 60, 64],
  C: [36, 55, 59, 60, 64], G: [43, 55, 59, 62, 64],
  Dm: [38, 53, 57, 60, 62], E: [40, 52, 56, 59, 62]
}

export const sections = [
  { label: 'Arrival', bar: 0, chords: ['Am', 'F', 'C', 'G'] },
  { label: 'Verse', bar: 4, chords: ['Am', 'F', 'C', 'G', 'Am', 'F', 'C', 'G'] },
  { label: 'Platform', bar: 12, chords: ['Dm', 'F', 'Am', 'E'] },
  { label: 'Return', bar: 16, chords: ['Am', 'F', 'C', 'G', 'Am', 'F', 'C', 'G'] },
  { label: 'Reprise', bar: 24, chords: ['Dm', 'F', 'Am', 'E'] },
  { label: 'Last light', bar: 28, chords: ['Am', 'F', 'E', 'Am'] }
]

export function score (section) {
  const tracks = { drums: [], bass: [], keys: [], lead: [] }
  section.chords.forEach((key, index) => {
    const bar = section.bar + index
    const base = index * 4
    const [root, ...voicing] = harmony[key]
    const note = (part, at, lengthBeats, pitch, velocity) =>
      tracks[part].push({ startBeat: base + at, lengthBeats, pitch, velocity })
    for (const [voice, pitch] of voicing.entries()) {
      note('keys', voice * 0.024, bar === 31 ? 3.65 : 2.9, pitch, 52 + voice * 4 + bar % 3)
      if (bar >= 4 && bar < 28) note('keys', 3.25 + voice * 0.016, 0.42, pitch, 46 + voice * 3)
    }
    const groove = (bar >= 4 && bar < 12) || (bar >= 16 && bar < 29)
    if (groove) {
      note('bass', 0, 0.84, root, 83)
      note('bass', 1.5, 0.38, root + 7, 66)
      note('bass', 2, 0.66, root, 77)
      note('bass', 3.5, 0.37, bar % 4 === 3 ? root + 12 : root, 67)
      for (const at of [0, 1.5, 2.75]) note('drums', at, 0.12, 36, at === 0 ? 105 : 82)
      for (const at of [1, 3]) note('drums', at, 0.12, 38, at === 3 ? 96 : 89)
    } else if ((bar >= 2 && bar < 4) || bar === 15 || bar === 29) note('drums', 0, 0.12, 36, 72)
    if (bar >= 2 && bar < 30) {
      for (let hit = 0; hit < 8; hit++) {
        if (!groove && hit % 2) continue
        note('drums', hit * 0.5 + (hit % 2 ? 0.025 : 0), 0.08, hit === 7 && bar % 4 === 2 ? 46 : 42, [65, 40, 53, 45][hit % 4])
      }
    }
    if ([11, 15, 23].includes(bar)) note('drums', 3.75, 0.1, 47, 76)
    if ((bar >= 8 && bar < 12) || (bar >= 16 && bar < 24)) {
      const octave = bar >= 20 ? 12 : 0
      const motif = bar % 2 ? [[0.5, 0.42, 2], [1.5, 0.45, 1], [2.25, 1.1, 0]] : [[0.75, 0.47, 1], [1.5, 0.64, 2], [3, 0.68, 3]]
      for (const [at, duration, degree] of motif) note('lead', at, duration, voicing[degree] + 12 + octave, 76 + degree * 3)
    }
  })
  return tracks
}
