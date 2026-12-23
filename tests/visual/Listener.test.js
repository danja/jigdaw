// tests/visual/Listener.test.js
import { describe, it, expect } from 'vitest'
import { createListener, WINDOW, WAVE } from '../../src/visual/Listener.js'

const sampleRate = 48000
const tone = (hz, level = 0.5, from = 0) => Float32Array.from({ length: WINDOW }, (_, i) => level * Math.sin(2 * Math.PI * hz * (i + from) / sampleRate))
const listen = (samples, times = 1) => {
  const listener = createListener({ sampleRate })
  let heard
  for (let i = 0; i < times; i++) heard = listener.hear(samples, 1 / 30)
  return heard
}

describe('the listener', () => {
  it('hears which band is left when the others stop', () => {
    const all = { bass: 100, mid: 800, treble: 5000 }
    const chord = Float32Array.from({ length: WINDOW }, (_, i) => Object.values(all).reduce((sum, hz) => sum + tone(hz, 0.3)[i], 0))
    for (const [name, hz] of Object.entries(all)) {
      const listener = createListener({ sampleRate })
      for (let i = 0; i < 120; i++) listener.hear(chord, 1 / 30)
      let heard
      for (let i = 0; i < 30; i++) heard = listener.hear(tone(hz, 0.3), 1 / 30)
      expect(heard[name], `${name} goes on`).toBeGreaterThan(0.7)
      for (const other of Object.keys(all).filter(n => n !== name)) expect(heard[other], `${other} stops`).toBeLessThan(0.25)
    }
  })

  it('calls a steady sound ordinary, whether it is loud or quiet', () => {
    const loud = listen(tone(100, 0.8), 600)
    const quiet = listen(tone(100, 0.05), 600)
    expect(loud.bass).toBeCloseTo(1, 1)
    expect(quiet.bass).toBeCloseTo(1, 1)
  })

  it('says when the bass hits, and that it has passed', () => {
    const listener = createListener({ sampleRate })
    for (let i = 0; i < 90; i++) listener.hear(tone(100, 0.05), 1 / 30)
    expect(listener.hear(tone(100, 0.8), 1 / 30).hit).toBeGreaterThan(0.5)
    let after
    for (let i = 0; i < 30; i++) after = listener.hear(tone(100, 0.05), 1 / 30)
    expect(after.hit).toBeLessThan(0.05)
  })

  it('is still in silence', () => {
    const heard = listen(new Float32Array(WINDOW), 30)
    expect(heard).toMatchObject({ bass: 0, mid: 0, treble: 0, level: 0, hit: 0 })
    expect(Math.max(...heard.wave)).toBe(0)
  })

  it('draws a steady note from the same place each time', () => {
    const [a, b] = [0, 137].map(from => [...listen(tone(200, 0.5, from)).wave])
    expect(a).toHaveLength(WAVE)
    a.forEach((v, i) => expect(Math.abs(v - b[i])).toBeLessThan(0.06))
  })
})
