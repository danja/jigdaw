// tests/visual/Cast.test.js
//
// The looks that remember things from one picture to the next: nothing piles up or gets lost in a long piece, and a bigger window has the
// same cast in it.
import { describe, it, expect } from 'vitest'
import { any, kicked, living } from '../../src/visual/Cast.js'
import { LOOKS } from '../../src/visual/Looks.js'
import { createVisualiser } from '../../src/visual/Visualiser.js'
import { beating, run, wide } from './run.js'

const names = Object.keys(LOOKS).filter(name => LOOKS[name].begin)

describe('every look with a cast', () => {
  it.each(names)('%s stays in and round the picture through five minutes of hits', name => {
    let far = 0
    let lost = 0
    let brightest = 0
    const seen = (x, y, along, bright) => {
      if (![x, y, along, bright].every(Number.isFinite)) lost += 1
      far = Math.max(far, Math.abs(x) / wide, Math.abs(y))
      brightest = Math.max(brightest, bright)
    }
    const s = run(name, 300, { sound: beating, seen })
    expect(lost).toBe(0)
    expect(far).toBeLessThan(4)
    expect(brightest).toBeGreaterThan(0.05)
    expect(brightest).toBeLessThan(3)
    // Whatever comes with a hit has gone again, or a long piece would get slower and slower.
    for (const things of Object.values(s.cast)) if (Array.isArray(things)) expect(things.length).toBeLessThan(400)
  }, 60000)
})

describe('the things they share', () => {
  it('counts a hit once, and another after a quarter of a second', () => {
    const cast = { wait: 0 }
    const at = hit => kicked(cast, { hit, dt: 0.1 })
    expect([at(0.2), at(1), at(1), at(1), at(1)]).toEqual([false, true, false, false, true])
  })
  it('leaves out what is over', () => {
    expect(living([{ life: 1 }, { life: 0.1 }], 0.5)).toEqual([{ life: 0.5 }])
  })
  it('chooses any of a list', () => {
    expect([0, 0.5, 0.999].map(v => any(['a', 'b', 'c'])(() => v))).toEqual(['a', 'b', 'c'])
  })
})

describe('a cast', () => {
  const heard = { bass: 1, mid: 1, treble: 1, hit: 0, level: 0.3, wave: new Float32Array(256) }
  const make = options => createVisualiser({ width: 64, height: 36, look: 'roofs', seed: 5, ...options })
  const step = v => v.frame(heard, 1 / 30, new Uint8Array(v.width * v.height * 3), 3)

  it('goes on in a picture of another size, and starts again with another look or seed', () => {
    const v = make()
    for (let i = 0; i < 10; i++) step(v)
    expect(make({ width: 128, height: 72, after: v }).state().cast).toBe(v.state().cast)
    expect(make({ look: 'tides', after: v }).state().cast).toHaveProperty('jellies')
    expect(make({ seed: 6, after: v }).state().cast).not.toBe(v.state().cast)
  })
  it('is the one the seed gives', () => {
    const birds = seed => make({ seed }).state().cast.birds
    expect(birds(5)).toEqual(birds(5))
    expect(birds(5)).not.toEqual(birds(6))
  })
  it('is not left over in a look that has none', () => {
    const v = make()
    step(v)
    v.choose('tunnel')
    expect(v.state().cast).toBeNull()
    step(v)
  })
})
