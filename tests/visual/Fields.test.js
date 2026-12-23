// tests/visual/Fields.test.js
import { describe, it, expect } from 'vitest'
import { LOOKS } from '../../src/visual/Looks.js'
import { beating, run } from './run.js'

const sum = list => list.reduce((a, b) => a + b, 0)

describe('Coral', () => {
  const covered = s => s.cast.eater.filter(v => v > 0.1).length / s.cast.eater.length
  it('grows over the picture from a few drops, and never fills it', () => {
    expect(covered(run('coral', 1 / 30))).toBeLessThan(0.06)
    for (const seconds of [15, 60]) {
      const part = covered(run('coral', seconds))
      expect(part, `${seconds} seconds`).toBeGreaterThan(0.15)
      expect(part, `${seconds} seconds`).toBeLessThan(0.8)
    }
  })
  it('starts again when it has starved', () => {
    const starve = run('coral', 5, { sound: () => ({}) })
    starve.cast.eater.fill(0)
    LOOKS.coral.draw({ field () {} }, starve)
    expect(covered(starve)).toBeGreaterThan(0)
    for (let i = 0; i < 300; i++) LOOKS.coral.draw({ field () {} }, starve)
    expect(covered(starve)).toBeGreaterThan(0.05)
  })
  it('lives as fast at any frame rate', () => {
    const [slow, fast] = [30, 60].map(fps => covered(run('coral', 4, { fps })))
    expect(Math.abs(slow - fast) / slow).toBeLessThan(0.05)
  })
})

describe('Avalanche', () => {
  it('is the same in all four quarters, however long it has fallen', () => {
    const { cast: { sand, across, down } } = run('avalanche', 20, { sound: beating })
    const uneven = []
    for (let y = 0; y < down; y++) {
      for (let x = 0; x < across; x++) {
        const at = sand[y * across + x]
        if (at !== sand[y * across + across - 1 - x] || at !== sand[(down - 1 - y) * across + x]) uneven.push([x, y])
      }
    }
    expect(uneven).toEqual([])
  })
  it('comes to rest, with every cell too low to fall, when nothing lands on it', () => {
    const s = run('avalanche', 30, { sound: time => (time < 5 ? beating(time) : { hit: 0, treble: -0.3 / 0.7 }) })
    expect(Math.max(...s.cast.sand)).toBeLessThan(4)
    expect(Math.max(...s.cast.heat)).toBeLessThan(0.01)
    expect(sum([...s.cast.sand])).toBeGreaterThan(s.cast.sand.length)
  })
})

describe('Lava', () => {
  it('swells with the band of the sound that moves it', () => {
    const swollen = sound => { const { blobs } = run('lava', 2, { sound: () => ({ bass: 0, mid: 0, treble: 0, ...sound }) }).cast; return band => sum(blobs.filter(b => b.band === band).map(b => b.swollen)) }
    const loud = swollen({ bass: 2 })
    expect(loud('bass')).toBeGreaterThan(1)
    expect(loud('mid') + loud('treble')).toBe(0)
  })
})
