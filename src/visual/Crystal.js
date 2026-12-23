// src/visual/Crystal.js
//
// Crystal: a solid with four dimensions, turning, and the shadow of its edges. The seed says which: the hypercube, the one with 24 corners that
// has no likeness in three dimensions, or the simplest, which is all diagonals. Hillside's turning cubes (https://github.com/danja/hillside) are
// where it began.
import { any } from './Cast.js'

const signs = [-1, 1]
const AXES = [0, 1, 2, 3]
const SOLIDS = {
  cube: signs.flatMap(a => signs.flatMap(b => signs.flatMap(c => signs.map(d => [a / 2, b / 2, c / 2, d / 2])))),
  // Every corner with two of its four numbers one or minus one.
  twentyFour: AXES.flatMap(i => AXES.filter(j => j > i).flatMap(j => signs.flatMap(a => signs.map(b => AXES.map(k => (k === i ? a : k === j ? b : 0) / Math.SQRT2))))),
  cross: AXES.flatMap(i => signs.map(a => AXES.map(k => (k === i ? a : 0))))
}
const apart = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]))

/** The edges are the pairs of corners that are nearest each other. */
export function edges (corners) {
  const pairs = corners.flatMap((a, i) => corners.slice(i + 1).map((b, j) => [i, i + 1 + j, apart(a, b)]))
  const least = Math.min(...pairs.map(([, , d]) => d))
  return pairs.filter(([, , d]) => d < least + 1e-6).map(([i, j]) => [i, j])
}

// The planes it turns in, as pairs of dimensions. The last three go through the fourth, and are what makes it seem to turn inside out.
const PLANES = [[0, 1], [0, 2], [1, 2], [0, 3], [1, 3], [2, 3]]
const PIECES = 10

const crystal = {
  label: 'Crystal',
  keep: 0.04,
  spread: 0.6,
  hue: s => 0.5 + s.time * 0.03 + 0.1 * s.drift[0],
  begin (random) {
    const corners = SOLIDS[any(Object.keys(SOLIDS))(random)]
    return { corners, edges: edges(corners), turned: PLANES.map(() => random() * 6), speeds: PLANES.map(() => (random() < 0.5 ? -1 : 1) * (0.12 + 0.3 * random())), size: 0.6 }
  },
  bend (x, y, r, a, s, out) {
    const turn = 0.012 * s.drift[1] + 0.006 * Math.sin(2 * r - s.time * 0.5)
    const zoom = 1 - 0.01 - 0.01 * s.bass
    out[0] = (x * Math.cos(turn) - y * Math.sin(turn)) * zoom
    out[1] = (x * Math.sin(turn) + y * Math.cos(turn)) * zoom
  },
  draw (pen, s) {
    const { cast, dt } = s
    cast.speeds.forEach((speed, i) => { cast.turned[i] += speed * dt * (0.5 + 0.5 * s.mid + 2 * s.hit) })
    cast.size += (0.85 + 0.13 * Math.min(2.5, s.bass) - cast.size) * (1 - Math.exp(-dt * 8))
    const seen = cast.corners.map(corner => {
      const p = [...corner]
      PLANES.forEach(([i, j], k) => {
        const c = Math.cos(cast.turned[k]); const q = Math.sin(cast.turned[k])
        const a = p[i] * c - p[j] * q
        p[j] = p[i] * q + p[j] * c
        p[i] = a
      })
      // Out of the fourth dimension and then out of the third, each time larger for being nearer.
      const near = 1.6 / (2.1 - p[3]); const close = 2.4 / (2.9 - p[2] * near)
      const size = near * close * cast.size * Math.min(1, pen.wide)
      return [p[0] * size, p[1] * size, p[3]]
    })
    const bright = 0.6 * Math.sqrt(32 / cast.edges.length)
    cast.edges.forEach(([i, j], e) => {
      const [ax, ay, aw] = seen[i]; const [bx, by, bw] = seen[j]
      const length = Math.hypot(bx - ax, by - ay) + 1e-6
      for (let k = 0; k <= PIECES; k++) {
        const at = k / PIECES
        // Each edge is a string, still at its ends, and shows its own stretch of the sound.
        const pluck = 0.05 * Math.sin(at * Math.PI) * s.wave[(e * 7 + k * 5) % s.wave.length]
        const deep = aw + (bw - aw) * at
        pen.to(ax + (bx - ax) * at - (by - ay) / length * pluck, ay + (by - ay) * at + (bx - ax) / length * pluck, 0.5 + 0.5 * deep, bright * (0.65 + 0.35 * deep), k === 0)
      }
    })
  }
}

export const CRYSTAL = { crystal }
