// src/visual/Looks.js
//
// The looks. Each says how the last picture is bent before the new one goes on top, how fast it fades, what is drawn, and in what
// colours. Distances are from the middle of the picture, where 1 is the top edge, so a look is the same at any size.
//
//   bend(x, y, r, a, s, out)   where the point at (x, y) was a thirtieth of a second ago; r and a are the same point as a radius
//                              and an angle. Written to out[0] and out[1].
//   draw(pen, s)               what is new
//   hue(s)                     where on the colour wheel, 0 to 1, new lines are; keep and spread are how much of the last picture stays a
//                              second and how far apart the colours of one picture are
//
// `s` is the moment: `time` in seconds, `bass`, `mid`, `treble`, `hit`, `wave` (Listener.js), and `drift`, four slow numbers from -1 to 1
// that come from the seed. Nothing here reads a clock or a random number, so the same sound and seed make the same picture.
// Looks that also remember things from one picture to the next are in the other files here. Cast.js says what else those are given.
import { CRYSTAL } from './Crystal.js'
import { FIELDS } from './Fields.js'
import { HILLSIDE } from './Hillside.js'

const TAU = 2 * Math.PI

/** The waveform round a circle, closed: its end is faded into its beginning, and the colours go out and come back. */
function ring (pen, s, { radius, depth, turn, petals }) {
  const n = s.wave.length
  for (let i = 0; i <= n; i++) {
    const at = i / n
    const seam = Math.min(1, Math.min(at, 1 - at) * 12)
    const a = at * TAU + turn
    const r = radius * (1 + 0.3 * petals * Math.cos(5 * a)) + s.wave[i % n] * depth * seam
    pen.to(r * Math.cos(a), r * Math.sin(a), 1 - Math.abs(2 * at - 1), 1, i === 0)
  }
}

export const LOOKS = {
  // All of the others but the calm one, a while of each: what one draws, moved the way another moves (Visualiser.js).
  medley: { label: 'Medley', medley: true },

  tunnel: {
    label: 'Tunnel',
    keep: 0.45,
    spread: 0.35,
    hue: s => s.time * 0.05 + 0.1 * s.drift[0],
    bend (x, y, r, a, s, out) {
      const zoom = 1 - 0.022 - 0.022 * s.bass * (0.4 + r)
      const turn = 0.012 * s.drift[1] + 0.012 * Math.sin(3 * r - s.time * 0.7) * s.mid
      const c = Math.cos(turn) * zoom; const q = Math.sin(turn) * zoom
      out[0] = x * c - y * q
      out[1] = x * q + y * c
    },
    draw (pen, s) {
      ring(pen, s, { radius: 0.28 + 0.06 * s.bass, depth: 0.16, turn: s.time * 0.3, petals: 0.5 + 0.5 * s.drift[2] })
    }
  },

  liquid: {
    label: 'Liquid',
    keep: 0.6,
    spread: 0.5,
    hue: s => 0.55 + s.time * 0.023 + 0.15 * s.drift[0],
    bend (x, y, r, a, s, out) {
      const k = 0.006 + 0.009 * s.mid
      out[0] = x * 0.994 + k * Math.sin(4.1 * y + s.time * 1.1 + 2 * s.drift[1]) + k * 0.6 * Math.sin(9.3 * y - s.time * 0.8)
      out[1] = y * 0.994 + k * Math.cos(3.7 * x - s.time * 0.9 + 2 * s.drift[2]) + k * 0.6 * Math.cos(8.1 * x + s.time * 1.3)
    },
    draw (pen, s) {
      const n = s.wave.length
      for (const side of [-1, 1]) {
        for (let i = 0; i < n; i++) {
          const x = (i / (n - 1) * 2 - 1) * pen.wide
          const ends = Math.cos(x / pen.wide * Math.PI / 2)
          pen.to(x, side * (0.28 + 0.2 * Math.sin(x * 1.3 + s.time * 0.5 + side)) + s.wave[i] * 0.22 * ends, i / n + (side > 0 ? 0.4 : 0), ends, i === 0)
        }
      }
    }
  },

  petals: {
    label: 'Petals',
    keep: 0.5,
    spread: 0.45,
    hue: s => 0.85 + s.time * 0.035,
    bend (x, y, r, a, s, out) {
      // Six curling leaves turn against each other, and breathe with the bass.
      const leaf = Math.cos(6 * a + 5 * r - s.time * 0.6)
      const turn = 0.02 * leaf * (0.5 + s.mid) + 0.008 * s.drift[0]
      const zoom = 1 - 0.012 - 0.014 * s.bass * (0.6 + 0.4 * leaf)
      const c = Math.cos(turn) * zoom; const q = Math.sin(turn) * zoom
      out[0] = x * c - y * q
      out[1] = x * q + y * c
    },
    draw (pen, s) {
      const n = s.wave.length / 2
      for (let leaf = 0; leaf < 6; leaf++) {
        for (const side of [-1, 1]) {
          for (let i = 0; i < n; i++) {
            const at = i / (n - 1)
            const r = 0.08 + 0.5 * at
            const a = leaf * TAU / 6 + s.time * 0.17 + side * (0.12 + 0.3 * Math.sin(at * Math.PI) + 0.35 * s.wave[i] * at)
            pen.to(r * Math.cos(a), r * Math.sin(a), at, 0.12 + 0.3 * at, i === 0)
          }
        }
      }
    }
  },

  ...HILLSIDE,
  ...FIELDS,
  ...CRYSTAL,

  // The calm one: slow, soft, and no part of it jumps with a beat. It is what is offered where a person has asked for less movement.
  drift: {
    label: 'Drift',
    calm: true,
    keep: 0.8,
    spread: 0.3,
    hue: s => 0.5 + 0.12 * Math.sin(s.time * 0.05) + 0.1 * s.drift[0],
    bend (x, y, r, a, s, out) {
      out[0] = x + 0.0016 * Math.sin(2.3 * y + s.time * 0.21)
      out[1] = y + 0.0022 + 0.0016 * Math.sin(1.9 * x - s.time * 0.17)
    },
    draw (pen, s) {
      const n = s.wave.length
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1) * 2 - 1) * pen.wide
        const swell = 0.18 * Math.sin(x * 1.1 + s.time * 0.23) + 0.09 * Math.sin(x * 2.7 - s.time * 0.31)
        pen.to(x, 0.45 + swell + s.wave[i] * 0.05, i / n, 0.45, i === 0)
      }
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1) * 2 - 1) * pen.wide
        pen.to(x, -0.1 + 0.22 * Math.sin(x * 0.8 - s.time * 0.19 + 2) + 0.07 * Math.sin(x * 2.2 + s.time * 0.27) + s.wave[i] * 0.04, 1 - i / n, 0.3, i === 0)
      }
    }
  }
}
