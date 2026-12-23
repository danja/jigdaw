// tests/visual/Hillside.test.js
//
// The sand finds the still lines, and the flock is hurt only by the sound. What every look has to do is in Visualiser.test.js, and what
// every look that remembers things has to do is in Cast.test.js.
import { describe, it, expect } from 'vitest'
import { beating, run } from './run.js'

describe('Mountain', () => {
  /** How much the plate moves under the sand, on average. */
  const under = ({ cast: { sand, figure: [n, m, sign] } }) => {
    let sum = 0
    for (let i = 0; i < sand.length; i += 2) {
      const at = k => v => Math.cos(k * Math.PI * v)
      sum += Math.abs(at(n)(sand[i]) * at(m)(sand[i + 1]) + sign * at(m)(sand[i]) * at(n)(sand[i + 1]))
    }
    return sum / (sand.length / 2)
  }
  it('gathers its sand where the plate is still', () => {
    expect(under(run('mountain', 8))).toBeLessThan(under(run('mountain', 1 / 30)) * 0.35)
  })
  it('has another figure for a hit once the last has formed, and not before', () => {
    const hits = (from, until) => time => ({ hit: time > from && time < until ? 1 : 0 })
    const first = run('mountain', 1 / 30).cast.figure
    expect(run('mountain', 3, { sound: hits(1, 2) }).cast.figure).toBe(first)
    expect(run('mountain', 7, { sound: hits(6, 6.1) }).cast.figure).not.toBe(first)
  })
})

describe('Roofs', () => {
  it('keeps the flock the same size, and arcs only for the sound', () => {
    const loud = run('roofs', 30, { sound: beating })
    expect(loud.cast.birds).toHaveLength(48)
    const quiet = run('roofs', 30, { sound: () => ({ bass: 0, mid: 0, treble: 0, hit: 0 }) })
    expect(quiet.cast.arcs).toHaveLength(0)
    expect(quiet.cast.birds.every(b => b.health === 3)).toBe(true)
    expect(loud.cast.arcs.length).toBeGreaterThan(0)
    expect(loud.cast.birds.some(b => b.health < 3)).toBe(true)
  })
  it('flies as fast at any frame rate', () => {
    const gone = fps => {
      const { cast, dt } = run('roofs', 4, { fps })
      return cast.birds.reduce((sum, b) => sum + Math.hypot(b.vx, b.vy), 0) / cast.birds.length * dt * fps
    }
    expect(Math.abs(gone(60) - gone(30)) / gone(30)).toBeLessThan(0.15)
  })
})
