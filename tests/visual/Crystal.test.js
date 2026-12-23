// tests/visual/Crystal.test.js
import { describe, it, expect } from 'vitest'
import { edges } from '../../src/visual/Crystal.js'
import { createVisualiser } from '../../src/visual/Visualiser.js'
import { run } from './run.js'

describe('Crystal', () => {
  it('is one of three regular solids of four dimensions, by the seed', () => {
    // The known numbers of corners and edges, and that every corner has as many edges as any other.
    const seen = new Set()
    for (let seed = 1; seed <= 20; seed++) {
      const { corners, edges } = createVisualiser({ width: 64, height: 36, look: 'crystal', seed }).state().cast
      seen.add(`${corners.length}/${edges.length}`)
      const each = corners.map((_, i) => edges.filter(pair => pair.includes(i)).length)
      expect(new Set(each).size).toBe(1)
      for (const corner of corners) expect(Math.hypot(...corner)).toBeCloseTo(1)
    }
    expect([...seen].sort()).toEqual(['16/32', '24/96', '8/24'])
  })
  it('joins the corners that are nearest each other', () => {
    expect(edges([[0, 0], [1, 0], [1, 1], [0, 1]])).toEqual([[0, 1], [0, 3], [1, 2], [2, 3]])
  })
  it('turns with a hit more than without', () => {
    const turned = hit => { const { cast } = run('crystal', 1, { sound: () => ({ hit }) }); return cast.turned.reduce((all, t, i) => all + Math.abs(t - run('crystal', 0).cast.turned[i]), 0) }
    expect(turned(1)).toBeGreaterThan(turned(0) * 2)
  })
})
