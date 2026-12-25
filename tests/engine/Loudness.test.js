// tests/engine/Loudness.test.js
//
// The signals and tolerances are those of EBU Tech 3341, as jig-dsp's own tests have them, and the filter is held to the
// coefficients BS.1770-4 prints.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Loudness, kWeighting } from '../../src/engine/Loudness.js'
import { measureLoudness } from '../../src/engine/AudioAnalysis.js'
import { allocatingLines } from '../../src/validate/RealtimeScan.js'

/** A 1 kHz sine at each `[dBFS, seconds]` in turn, on both sides, as the EBU signals are given. */
function heard (parts, sampleRate = 48000) {
  const meter = new Loudness(sampleRate)
  let n = 0
  for (const [level, seconds] of parts) {
    const amplitude = 10 ** (level / 20)
    for (let i = 0; i < seconds * sampleRate; i++, n++) {
      const x = amplitude * Math.sin(2 * Math.PI * 1000 * n / sampleRate)
      meter.process(x, x)
    }
  }
  return meter
}
const within = (value, expected, tolerance) => expect(Math.abs(value - expected), `${value}, expected ${expected}`).toBeLessThanOrEqual(tolerance)

describe('loudness', () => {
  it('weighs with the filters of BS.1770-4 at 48 kHz', () => {
    const { shelf, highPass } = kWeighting(48000)
    ;[1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585].forEach((c, i) => expect(shelf[i]).toBeCloseTo(c, 8))
    ;[1, -2, 1, -1.99004745483398, 0.99007225036621].forEach((c, i) => expect(highPass[i]).toBeCloseTo(c, 8))
  })

  it.each([44100, 48000, 96000])('reads a steady tone at its level at %i Hz (Tech 3341 case 1)', rate => {
    const meter = heard([[-23, 20]], rate)
    for (const value of [meter.momentary, meter.shortTerm, meter.integrated(), meter.momentaryMax, meter.shortTermMax]) within(value, -23, 0.1)
  })

  it('leaves the quiet parts out of integrated loudness (cases 2, 3 and 4)', () => {
    within(heard([[-33, 20]]).integrated(), -33, 0.1)
    within(heard([[-36, 10], [-23, 60], [-36, 10]]).integrated(), -23, 0.1)
    within(heard([[-72, 10], [-36, 10], [-23, 60], [-36, 10], [-72, 10]]).integrated(), -23, 0.1)
  })

  it('has no figure before there is enough to measure, and none after a reset', () => {
    expect(heard([[-20, 0.3]]).momentary).toBe(-Infinity)
    const second = heard([[-20, 1]])
    within(second.momentary, -20, 0.1)
    expect(second.shortTerm).toBe(-Infinity)
    second.reset()
    expect([second.momentary, second.integrated(), second.truePeak, second.frames]).toEqual([-Infinity, -Infinity, 0, 0])
  })

  it('keeps the loudest moment after it has gone', () => {
    const meter = heard([[-10, 4], [-30, 4]])
    within(meter.momentaryMax, -10, 0.1)
    within(meter.momentary, -30, 0.1)
  })

  it('goes on after a sample that is not a number', () => {
    const meter = new Loudness(48000)
    meter.process(NaN, Infinity)
    for (let n = 0; n < 48000; n++) { const x = 0.1 * Math.sin(2 * Math.PI * n / 48); meter.process(x, x) }
    within(meter.momentary, -20, 0.1)
  })
})

describe('true peak', () => {
  const db = x => 20 * Math.log10(x)

  it('sees a peak that falls between samples', () => {
    // A quarter of the rate and 45 degrees off its crests: every sample at -3 dB, the wave at 0.
    const meter = new Loudness(48000)
    for (let n = 0; n < 4800; n++) meter.process(0, Math.sin(Math.PI / 2 * n + Math.PI / 4))
    expect(db(meter.truePeak)).toBeGreaterThan(-0.4)
    expect(db(meter.truePeak)).toBeLessThan(0.2)
  })

  it('is never below the highest sample, the last one included', () => {
    const meter = new Loudness(48000)
    for (const x of [0.1, -0.2, 0, 0.9]) meter.process(x, 0)
    expect(meter.truePeak).toBeGreaterThanOrEqual(0.9)
  })

  it('reads a low tone at its own peak', () => {
    const meter = new Loudness(48000)
    for (let n = 0; n < 48000; n++) meter.process(0.5 * Math.sin(2 * Math.PI * 997 * n / 48000), 0)
    within(db(meter.truePeak), db(0.5), 0.05)
  })
})

describe('a passage measured offline', () => {
  const buffer = (left, right = left) => ({ sampleRate: 48000, length: left.length, getChannelData: c => [left, right][c] })

  it('gives its loudness and peak, and null for what silence has none of', () => {
    const tone = Float32Array.from({ length: 4 * 48000 }, (_, n) => 0.1 * Math.sin(2 * Math.PI * n / 48))
    const measured = measureLoudness(buffer(tone), 0)
    for (const name of ['integratedLufs', 'momentaryMaxLufs', 'shortTermMaxLufs', 'truePeakDbTP']) within(measured[name], -20, 0.1)
    expect(measureLoudness(buffer(new Float32Array(48000)), 0)).toEqual({ integratedLufs: null, momentaryMaxLufs: null, shortTermMaxLufs: null, truePeakDbTP: null })
  })

  it('takes one side alone as 3 LU below both', () => {
    const tone = Float32Array.from({ length: 48000 }, (_, n) => 0.1 * Math.sin(2 * Math.PI * n / 48))
    within(measureLoudness(buffer(tone, new Float32Array(48000)), 0).integratedLufs, -23.01, 0.1)
  })
})

it('allocates nothing on sight for a sample', () => {
  const source = readFileSync(resolve(import.meta.dirname, '../../src/engine/Loudness.js'), 'utf8')
  // The scan starts from process(inputs), so each class's own is given that name in turn.
  const parts = source.split(/(?=^(?:export )?class )/m).slice(1)
  expect(parts).toHaveLength(3)
  for (const part of parts) expect(allocatingLines(part.replace(/ process \((x|left, right)\)/, ' process (inputs)')), part.slice(0, 30)).toEqual([])
})
