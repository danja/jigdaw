// tests/visual/Shapes.test.js
//
// The looks in pictures that are not wider than they are tall.
import { describe, it, expect } from 'vitest'
import { SHAPES, shaped } from '../../src/visual/Shapes.js'
import { LOOKS } from '../../src/visual/Looks.js'
import { createVisualiser } from '../../src/visual/Visualiser.js'
import { createListener } from '../../src/visual/Listener.js'
import { createFlashCounter } from '../../src/visual/Flashes.js'

const sampleRate = 48000

describe('the shapes', () => {
  it('are drawn in the proportions they are made in, in even numbers, which the encoder needs', () => {
    for (const { drawn, made } of Object.values(SHAPES)) {
      expect(drawn[0] / drawn[1]).toBeCloseTo(made[0] / made[1])
      expect([...drawn, ...made].filter(v => v % 2)).toEqual([])
    }
  })
  it('have as many pixels as the picture they stand in for', () => {
    expect(shaped('wide', [640, 360])).toEqual([640, 360])
    expect(shaped('square', [640, 360])).toEqual([480, 480])
    expect(shaped('upright', [640, 360])).toEqual([360, 640])
  })
  it.each(['coral', 'avalanche', 'lava'])('%s has square places in all of them', look => {
    for (const [width, height] of Object.values(SHAPES).map(s => s.drawn)) {
      const { across, down } = createVisualiser({ width, height, look }).state().cast
      expect(Math.abs((width / across) / (height / down) - 1), `${width} by ${height}`).toBeLessThan(0.03)
    }
  })
  it('begin again with things that fit when the shape changes', () => {
    const wide = createVisualiser({ width: 160, height: 90, look: 'coral', seed: 2 })
    const tall = createVisualiser({ width: 90, height: 160, look: 'coral', seed: 2, after: wide }).state().cast
    expect(tall.down).toBeGreaterThan(tall.across)
  })
})

describe('upright', () => {
  it.each(Object.keys(LOOKS))('%s draws and never flashes more than three times a second', look => {
    const [width, height] = [108, 192]
    const v = createVisualiser({ width, height, look, seed: 3 })
    const listener = createListener({ sampleRate })
    const flashes = createFlashCounter({ width, height })
    const pixels = new Uint8Array(width * height * 3)
    const samples = new Float32Array(1024)
    for (let k = 0; k < 150; k++) {
      // Five bursts a second of a square wave at full level.
      for (let i = 0; i < samples.length; i++) { const t = (k * 1600 + i) / sampleRate; samples[i] = (t * 5) % 1 < 0.5 ? Math.sign(Math.sin(2 * Math.PI * 60 * t)) : 0 }
      v.frame(listener.hear(samples, 1 / 30), 1 / 30, pixels, 3)
      flashes.see(pixels, 1 / 30)
    }
    expect(flashes.worst).toBeLessThanOrEqual(3)
    expect(pixels.reduce((a, b) => a + b, 0) / pixels.length).toBeGreaterThan(5)
  }, 30000)
})
