// tests/visual/run.js
//
// A look with a cast, run without a picture, for the tests of what its cast does.
import { LOOKS } from '../../src/visual/Looks.js'

export const wide = 16 / 9
const chance = () => { let n = 1; return () => { n = (n * 16807) % 2147483647; return n / 2147483647 } }

/** Run the look `name`: `sound(time)` is what is heard, `seen` is told every place drawn. Returns its moment. */
export function run (name, seconds, { sound = () => ({}), seen = () => {}, fps = 30 } = {}) {
  const look = LOOKS[name]
  const random = chance()
  const s = { time: 0, dt: 1 / fps, bass: 1, mid: 1, treble: 1, hit: 0, wave: new Float32Array(256), drift: [0, 0, 0, 0], random, cast: look.begin(random, wide) }
  const pen = {
    wide,
    to: (x, y, along, bright) => seen(x, y, along, bright),
    dot: (x, y, along, bright) => seen(x, y, along, bright),
    field (grid, across, down, bright) {
      if (grid.length !== across * down * 2) throw new Error(`a grid of ${across} by ${down} has two numbers to a place, not ${grid.length} in all`)
      for (let i = 0; i < grid.length; i += 2 * 97) seen(0, 0, grid[i + 1], grid[i] * bright)
    }
  }
  for (let i = 0; i < Math.round(seconds * fps); i++) {
    s.time += s.dt
    Object.assign(s, sound(s.time))
    look.draw(pen, s)
  }
  return s
}

/** Four hits a second, each dying away as Listener.js has it. */
export const beating = time => ({ hit: Math.exp(-5 * (time % 0.25)), bass: 1 + 2 * Math.exp(-5 * (time % 0.25)), treble: 3 })
