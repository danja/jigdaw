// tests/engine/ExportFormat.test.js
import { describe, it, expect } from 'vitest'
import { EXPORT_FORMAT, exportFormat, prepareExport, resample } from '../../src/engine/ExportFormat.js'

const sine = (hz, rate, seconds, level = 0.5) => Float32Array.from({ length: Math.round(rate * seconds) }, (_, i) => level * Math.sin(2 * Math.PI * hz * i / rate))
const stereo = (left, right = left, sampleRate = 48000) => ({ sampleRate, length: left.length, numberOfChannels: 2, getChannelData: c => c === 0 ? left : right })
const rms = x => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length)
const db = x => 20 * Math.log10(x)
/** Away from the ends, where a filter has only half of what it needs. */
const middle = x => x.subarray(2000, x.length - 2000)

describe('exportFormat', () => {
  it('is what Export has always written when nothing is asked for', () => {
    expect(exportFormat()).toEqual({ fileType: 'wav', bitDepth: 16, dither: false, sampleRate: null, channels: 2, normalize: 'none', targetLufs: -14, ceilingDbTP: -1, tailSeconds: 2 })
  })

  it.each([
    [{ bitDepth: 8 }, /bitDepth is 16, 24 or 32: 8/], [{ sampleRate: 22050 }, /sampleRate is one of/], [{ channels: 3 }, /channels is 1 or 2/],
    [{ normalize: 'loud' }, /normalize is one of/], [{ targetLufs: 0 }, /targetLufs is from -40/], [{ ceilingDbTP: 1 }, /ceilingDbTP is from -20/],
    [{ ceilingDbTP: NaN }, /ceilingDbTP/], [{ tailSeconds: -1 }, /tailSeconds is from 0/], [{ dither: 'yes' }, /dither is true or false/],
    [{ bitDepth: 24, dither: true }, /dither is for 16 bits/], [{ fileType: 'mp3' }, /fileType is one of wav, flac, aiff: mp3/],
    [{ fileType: 'flac', bitDepth: 32 }, /a FLAC file is 16 or 24 bits/], [{ fileType: 'aiff', bitDepth: 32 }, /an AIFF file is 16 or 24 bits/], [{ bitdepth: 24 }, /no such export option: bitdepth/]
  ])('refuses %o and says why', (given, says) => { expect(() => exportFormat(given)).toThrow(says) })
})

describe('resample', () => {
  it.each([[48000, 44100], [44100, 48000], [48000, 96000], [96000, 44100]])('keeps a tone from %i at %i what it was, in level, pitch and place', (from, to) => {
    for (const hz of [50, 997, 10000, 19000]) {
      const [out] = resample([sine(hz, from, 0.5)], from, to)
      expect(out.length).toBe(Math.round(to * 0.5))
      const error = middle(out).map((v, i) => v - 0.5 * Math.sin(2 * Math.PI * hz * (i + 2000) / to))
      expect(db(rms(error) / rms(sine(hz, to, 0.5))), `${hz} Hz`).toBeLessThan(-85)
    }
  })

  it('takes out what the new rate cannot hold, where dropping samples would fold it back', () => {
    const [out] = resample([sine(24500, 96000, 0.5)], 96000, 44100)
    expect(db(rms(middle(out)) / 0.354)).toBeLessThan(-85)
  })

  it('keeps a constant and gives back the same samples for the same rate', () => {
    const flat = [new Float32Array(9600).fill(0.25)]
    for (const x of middle(resample(flat, 48000, 44100)[0])) expect(x).toBeCloseTo(0.25, 6)
    expect(resample(flat, 48000, 48000)).toBe(flat)
  })
})

describe('prepareExport', () => {
  const quiet = stereo(sine(997, 48000, 3, 0.05))

  it('changes nothing unless it is asked to', () => {
    const { buffer, gainDb, shortByDb } = prepareExport(quiet, EXPORT_FORMAT)
    expect([buffer.getChannelData(0), buffer.getChannelData(1)]).toEqual([quiet.getChannelData(0), quiet.getChannelData(1)])
    expect([buffer.sampleRate, gainDb, shortByDb]).toEqual([48000, 0, 0])
  })

  it('brings the loudness to the target, and reports the levels of the file', () => {
    const { levels, gainDb, shortByDb } = prepareExport(quiet, exportFormat({ normalize: 'loudness', targetLufs: -16 }))
    expect(levels.loudness.integratedLufs).toBeCloseTo(-16, 1)
    expect(gainDb).toBeGreaterThan(5)
    expect(shortByDb).toBe(0)
  })

  it('stops at the ceiling and says how far short that is', () => {
    const peaky = sine(997, 48000, 3, 0.02)
    peaky[70000] = 0.9
    const { levels, shortByDb } = prepareExport(stereo(peaky), exportFormat({ normalize: 'loudness', targetLufs: -14, ceilingDbTP: -1 }))
    expect(levels.loudness.truePeakDbTP).toBeCloseTo(-1, 1)
    expect(levels.loudness.integratedLufs + shortByDb).toBeCloseTo(-14, 1)
    expect(shortByDb).toBeGreaterThan(5)
  })

  it('brings the true peak to the ceiling, down as well as up', () => {
    for (const level of [0.05, 1.8]) {
      const { levels } = prepareExport(stereo(sine(997, 48000, 1, level)), exportFormat({ normalize: 'peak', ceilingDbTP: -3 }))
      expect(levels.loudness.truePeakDbTP).toBeCloseTo(-3, 1)
    }
  })

  it('averages two sides into one, and sets the level after that', () => {
    const { buffer, levels } = prepareExport(stereo(sine(997, 48000, 3, 0.4), sine(997, 48000, 3, 0)), exportFormat({ channels: 1, sampleRate: 44100, normalize: 'loudness', targetLufs: -20 }))
    expect([buffer.numberOfChannels, buffer.sampleRate, buffer.length]).toEqual([1, 44100, 132300])
    expect(levels.loudness.integratedLufs).toBeCloseTo(-20, 1)
  })

  it('leaves silence, and what is too short to have a loudness, as it is', () => {
    for (const sound of [new Float32Array(48000), sine(997, 48000, 0.1)]) {
      expect(prepareExport(stereo(sound), exportFormat({ normalize: 'loudness' }))).toMatchObject({ gainDb: 0, shortByDb: 0 })
    }
    expect(prepareExport(stereo(new Float32Array(48000)), exportFormat({ normalize: 'peak' })).gainDb).toBe(0)
  })
})
