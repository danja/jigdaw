// tests/visual/Visualiser.test.js
//
// Every look, drawn for real over sound that is worse than music. The flash test is the one that must never be loosened: it is what
// makes these safe to watch, on the page and in a video.
import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createVisualiser } from '../../src/visual/Visualiser.js'
import { createListener, WINDOW } from '../../src/visual/Listener.js'
import { createFlashCounter } from '../../src/visual/Flashes.js'
import { film } from '../../src/visual/Film.js'
import { LOOKS } from '../../src/visual/Looks.js'

const sampleRate = 48000
const size = { width: 192, height: 108 }
const looks = Object.keys(LOOKS)

/** A stutter: `rate` bursts a second of a square wave and noise at full level, and silence between. */
function stutter (rate, seconds) {
  let n = 1
  const at = i => {
    n = (n * 16807) % 2147483647
    const t = i / sampleRate
    return (t * rate) % 1 < 0.5 ? 0.7 * Math.sign(Math.sin(2 * Math.PI * 60 * t)) + 0.3 * (n / 1073741824 - 1) : 0
  }
  return { sampleRate, frames: seconds * sampleRate, mono (start, into) { for (let i = 0; i < into.length; i++) into[i] = start + i < 0 ? 0 : at(start + i) } }
}
const pictures = (wav, options) => [...function * () { for (const p of film(wav, { ...size, fps: 30, seed: 1, ...options })) yield p.slice() }()]
const hash = pixels => createHash('sha256').update(pixels).digest('hex')

describe('every look', () => {
  it.each(looks)('%s never flashes more than three times a second, whatever it hears', look => {
    for (const rate of [3, 5, 8, 12]) {
      for (const fps of [30, 60]) {
        const flashes = createFlashCounter(size)
        for (const pixels of film(stutter(rate, 5), { ...size, fps, look, seed: 3 })) flashes.see(pixels, 1 / fps)
        expect(flashes.worst, `${rate} bursts a second at ${fps} frames`).toBeLessThanOrEqual(3)
      }
    }
  }, 60000)

  it.each(looks)('%s draws something, keeps detail, and is never a saturated red', look => {
    const last = pictures(stutter(4, 3), { look }).at(-1)
    const mean = last.reduce((a, b) => a + b, 0) / last.length
    expect(mean).toBeGreaterThan(5)
    expect(mean).toBeLessThan(190)
    // WCAG counts red flashes apart from brightness: red at eight tenths of the whole or more, changing by more than 20 on its scale.
    // No colour here is both that pure and that strong, so there is nothing for one to be made of.
    const linear = v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)
    let reddest = 0
    for (let i = 0; i < last.length; i += 3) {
      const [r, g, b] = [last[i], last[i + 1], last[i + 2]].map(linear)
      if (r / (r + g + b) >= 0.8) reddest = Math.max(reddest, (r - g - b) * 320)
    }
    expect(reddest).toBeLessThan(20)
  })

  it.each(looks)('%s is the same picture for the same sound and seed, and another for another seed', look => {
    const [a, b, c] = [1, 1, 2].map(seed => hash(pictures(stutter(4, 1), { look, seed }).at(-1)))
    expect(a).toBe(b)
    expect(a).not.toBe(c)
  })
})

describe('the documents', () => {
  it.each(looks)('name %s', look => {
    expect(readFileSync('docs/deployment.md', 'utf8')).toContain(`\`${look}\``)
    expect(readFileSync('docs/jiggy-features.md', 'utf8').match(/\*\*Visuals\.\*\*[^]*?\n- /)[0]).toContain(LOOKS[look].label)
  })
})

describe('the visualiser', () => {
  const heard = () => createListener({ sampleRate }).hear(Float32Array.from({ length: WINDOW }, (_, i) => Math.sin(i / 20)), 1 / 30)
  const make = options => createVisualiser({ ...size, look: 'tunnel', ...options })

  it('goes at the same speed at any frame rate', () => {
    // The middle of a line that is only carried outward: how far it has got after a second.
    const reach = fps => {
      const v = make({ seed: 4 })
      const pixels = new Uint8Array(size.width * size.height * 3)
      const sound = heard()
      const quiet = { ...sound, level: 0 }
      for (let i = 0; i < fps; i++) v.frame(i < fps / 10 ? sound : quiet, 1 / fps, pixels, 3)
      let far = 0
      for (let i = 0; i < pixels.length; i += 3) {
        const p = i / 3
        if (pixels[i] + pixels[i + 1] + pixels[i + 2] > 60) far = Math.max(far, Math.hypot(p % size.width - size.width / 2, Math.floor(p / size.width) - size.height / 2))
      }
      return far
    }
    const [slow, fast] = [30, 60].map(reach)
    expect(slow).toBeGreaterThan(10)
    expect(Math.abs(slow - fast) / slow).toBeLessThan(0.15)
  })

  it('fades to black when the sound stops', () => {
    const v = make()
    const pixels = new Uint8Array(size.width * size.height * 3)
    for (let i = 0; i < 60; i++) v.frame(heard(), 1 / 30, pixels, 3)
    expect(Math.max(...pixels)).toBeGreaterThan(60)
    const silent = { ...heard(), level: 0 }
    for (let i = 0; i < 30 * 12; i++) v.frame(silent, 1 / 30, pixels, 3)
    expect(Math.max(...pixels)).toBeLessThan(5)
  })

  it('melts from one look to another without starting again', () => {
    const v = make()
    const pixels = new Uint8Array(size.width * size.height * 3)
    for (let i = 0; i < 60; i++) v.frame(heard(), 1 / 30, pixels, 3)
    const before = pixels.slice()
    v.choose('liquid')
    v.frame(heard(), 1 / 30, pixels, 3)
    const changed = pixels.reduce((sum, p, i) => sum + Math.abs(p - before[i]), 0) / pixels.length
    expect(changed).toBeLessThan(15)
  })

  it('carries on at another size, as bright as it was', () => {
    const v = make()
    const pixels = new Uint8Array(size.width * size.height * 3)
    for (let i = 0; i < 90; i++) v.frame(heard(), 1 / 30, pixels, 3)
    const mean = p => p.reduce((a, b) => a + b, 0) / p.length
    const large = make({ width: 384, height: 216, after: v })
    const bigger = new Uint8Array(384 * 216 * 3)
    large.frame(heard(), 1 / 30, bigger, 3)
    expect(mean(pixels)).toBeGreaterThan(10)
    expect(Math.abs(mean(bigger) - mean(pixels)) / mean(pixels)).toBeLessThan(0.15)
  })

  it('spreads a grid over the whole picture, smoothly', () => {
    // Coral hands on a grid of 160 across. In a picture four times as wide no two neighbours are far apart.
    const v = createVisualiser({ width: 640, height: 360, look: 'coral', seed: 2 })
    const pixels = new Uint8Array(640 * 360 * 3)
    for (let i = 0; i < 60; i++) v.frame(heard(), 1 / 30, pixels, 3)
    let steepest = 0
    let lit = 0
    for (let i = 3; i < pixels.length; i += 3) {
      if (i / 3 % 640 !== 0) steepest = Math.max(steepest, Math.abs(pixels[i] - pixels[i - 3]))
      if (pixels[i] > 30) lit += 1
    }
    expect(lit).toBeGreaterThan(2000)
    expect(steepest).toBeLessThan(40)
  })

  it('writes an opaque picture for a canvas', () => {
    const pixels = new Uint8ClampedArray(size.width * size.height * 4)
    make().frame(heard(), 1 / 30, pixels)
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] !== 255) throw new Error(`pixel ${i} is not opaque`)
  })

  it('refuses what it cannot draw', () => {
    expect(() => make({ look: 'plaid' })).toThrow(/no such look: plaid. There is medley, tunnel/)
    expect(() => make({ look: 'constructor' })).toThrow(/no such look/)
    expect(() => make({ width: 10.5 })).toThrow(/whole pixels/)
    expect(() => make({ seed: 0.5 })).toThrow(/whole number/)
    expect(() => make().frame(heard(), 0, new Uint8Array(1))).toThrow(/tenth of a second/)
    expect(() => make().frame(heard(), 0.2, new Uint8Array(1))).toThrow(/tenth of a second/)
  })
})

describe('a medley', () => {
  const sound = hit => ({ ...createListener({ sampleRate }).hear(Float32Array.from({ length: WINDOW }, (_, i) => Math.sin(i / 20)), 1 / 30), hit })
  /** Which looks were drawn and which moved them, each time that changed, and when. */
  function parts (seconds, hitAt, seed = 1) {
    const v = createVisualiser({ width: 32, height: 18, look: 'medley', seed })
    const pixels = new Uint8Array(32 * 18 * 3)
    const quiet = sound(0); const loud = sound(1)
    const seen = []
    const note = time => { const { current, mover } = v.state(); if (seen.at(-1)?.current !== current || seen.at(-1)?.mover !== mover) seen.push({ time, current, mover }) }
    note(0)
    for (let i = 1; i <= seconds * 30; i++) { v.frame(hitAt(i / 30) ? loud : quiet, 1 / 30, pixels, 3); note(i / 30) }
    return seen
  }

  it('stays a while, changes on a hit, and does not wait for one for ever', () => {
    const [, second, third] = parts(60, time => time < 5 || (time > 20 && time < 20.1)).map(p => p.time)
    expect(second).toBeCloseTo(20, 0)
    expect(third).toBeCloseTo(50, 0)
  })
  it('puts together looks that were not there before, never the calm one, and the same for the same seed', () => {
    const played = parts(300, () => true)
    expect(played.length).toBeGreaterThan(15)
    played.forEach(({ current, mover }, i) => {
      for (const look of [current, mover]) {
        expect(look.calm).toBeUndefined()
        expect(look.medley).toBeUndefined()
        if (i > 0) expect([played[i - 1].current, played[i - 1].mover]).not.toContain(look)
      }
    })
    const names = list => list.map(p => `${p.current.label} ${p.mover.label}`)
    expect(names(parts(60, () => true))).toEqual(names(played).slice(0, parts(60, () => true).length))
    expect(names(parts(60, () => true, 2))).not.toEqual(names(parts(60, () => true)))
  })
  it('never flashes more than three times a second as it changes', () => {
    const flashes = createFlashCounter(size)
    for (const pixels of film(stutter(5, 70), { ...size, fps: 30, look: 'medley', seed: 3 })) flashes.see(pixels, 1 / 30)
    expect(flashes.worst).toBeLessThanOrEqual(3)
  }, 60000)
  it('goes on with the same two looks in a picture of another size', () => {
    const v = make('medley')
    for (let i = 0; i < 16 * 30; i++) v.frame(sound(1), 1 / 30, new Uint8Array(size.width * size.height * 3), 3)
    const { current, mover, cast } = v.state()
    const large = createVisualiser({ width: 384, height: 216, look: 'medley', seed: 1, after: v }).state()
    expect(large.current).toBe(current)
    expect(large.mover).toBe(mover)
    expect(large.cast).toBe(cast)
  }, 30000)
  const make = look => createVisualiser({ ...size, look, seed: 1 })
})

describe('the flash counter', () => {
  // The guard over the looks has itself to be able to see a flash.
  const count = (hz, dark, bright, part = 1) => {
    const counter = createFlashCounter(size)
    const pixels = new Uint8Array(size.width * size.height * 3)
    for (let f = 0; f < 120; f++) {
      const v = Math.floor(f * 2 * hz / 60) % 2 ? bright : dark
      for (let i = 0; i < pixels.length; i += 3) pixels.fill(i / 3 % size.width < size.width * part ? v : 0, i, i + 3)
      counter.see(pixels, 1 / 60)
    }
    return counter.worst
  }
  it('counts a flashing screen, and one flashing at one side', () => {
    expect(count(5, 0, 255)).toBeGreaterThanOrEqual(4)
    expect(count(10, 0, 255)).toBeGreaterThanOrEqual(9)
    expect(count(5, 0, 255, 0.2)).toBeGreaterThanOrEqual(4)
  })
  it('does not count a slow one, a faint one or a small one', () => {
    expect(count(2, 0, 255)).toBeLessThanOrEqual(3)
    expect(count(10, 100, 120)).toBe(0)
    expect(count(10, 0, 255, 0.04)).toBe(0)
  })
})
