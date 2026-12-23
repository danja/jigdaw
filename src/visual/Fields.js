// src/visual/Fields.js
//
// Looks that fill the picture. Each keeps a coarse grid that something happens on, and hands it to the pen to be spread over the whole
// picture (`pen.field`). The ideas come from Hillside's cellular automata and blobs (https://github.com/danja/hillside); the rules here are others.
//
// The grid is worked on in steps of its own, so many to a second, and not once a picture, so it is as fast at any frame rate.
import { any, kicked } from './Cast.js'

const TAU = 2 * Math.PI

/** About `cells` places, as many each way as makes each one square in a picture this wide. */
function grid (cells, wide, whole = Math.round) {
  const across = whole(Math.sqrt(cells * wide))
  return { across, down: whole(cells / across) }
}

/** How many whole steps are due after `dt` more seconds at `rate` a second. What is left over is kept in `cast.owed`. */
function due (cast, rate, dt) {
  cast.owed += rate * dt
  const steps = Math.floor(cast.owed)
  cast.owed -= steps
  return steps
}

// Coral: two substances on a wet surface (the Gray-Scott equations). One feeds the other, which spreads, splits and starves itself into spots,
// worms and mazes. The bass is how fast it lives, a hit lets a drop fall, and slowly the mixture changes from one that divides to one that branches.
const CORAL_CELLS = 14400
const DIVIDES = { feed: 0.0367, kill: 0.0635 }
const BRANCHES = { feed: 0.0545, kill: 0.062 }

function drop ({ prey, eater, across, down }, random, size) {
  const cx = Math.floor(random() * across); const cy = Math.floor(random() * down)
  for (let y = -size; y <= size; y++) {
    for (let x = -size; x <= size; x++) {
      if (x * x + y * y > size * size) continue
      const at = (cy + y + down) % down * across + (cx + x + across) % across
      prey[at] = 0.5; eater[at] = 0.4
    }
  }
}

/** One step of the two substances. The surface has no edges: what leaves on one side comes in at the other. */
function react (cast, feed, kill) {
  const { across, down, prey, eater, prey2, eater2 } = cast
  for (let y = 0; y < down; y++) {
    const row = y * across; const above = (y === 0 ? down - 1 : y - 1) * across; const below = (y === down - 1 ? 0 : y + 1) * across
    for (let x = 0; x < across; x++) {
      const left = x === 0 ? across - 1 : x - 1; const right = x === across - 1 ? 0 : x + 1
      const at = row + x
      const u = prey[at]; const v = eater[at]
      const eaten = u * v * v
      prey2[at] = u + 0.2 * (prey[row + left] + prey[row + right] + prey[above + x] + prey[below + x] - 4 * u) - eaten + feed * (1 - u)
      eater2[at] = v + 0.1 * (eater[row + left] + eater[row + right] + eater[above + x] + eater[below + x] - 4 * v) + eaten - (feed + kill) * v
    }
  }
  cast.prey = prey2; cast.prey2 = prey; cast.eater = eater2; cast.eater2 = eater
}

const coral = {
  label: 'Coral',
  keep: 0.1,
  spread: 1,
  hue: s => 0.5 + s.time * 0.015 + 0.12 * s.drift[0],
  begin (random, wide) {
    const { across, down } = grid(CORAL_CELLS, wide)
    const cells = across * down
    const cast = {
      across, down, wait: 0, owed: 0, grid: new Float32Array(cells * 2), prey: new Float32Array(cells).fill(1), eater: new Float32Array(cells), prey2: new Float32Array(cells), eater2: new Float32Array(cells)
    }
    for (let i = 0; i < 14; i++) drop(cast, random, 3)
    return cast
  },
  bend (x, y, r, a, s, out) {
    // It is lit from the middle: what was there is carried outward, and turns, so that each thing alive has a tail of light.
    const turn = 0.008 * s.drift[1]
    const zoom = 1 - 0.008 - 0.008 * s.bass
    out[0] = (x * Math.cos(turn) - y * Math.sin(turn)) * zoom
    out[1] = (x * Math.sin(turn) + y * Math.cos(turn)) * zoom
  },
  draw (pen, s) {
    const { cast, dt, random } = s
    if (kicked(cast, s)) drop(cast, random, 2 + Math.floor(random() * 3))
    const mix = 0.5 + 0.5 * s.drift[2]
    const feed = DIVIDES.feed + (BRANCHES.feed - DIVIDES.feed) * mix; const kill = DIVIDES.kill + (BRANCHES.kill - DIVIDES.kill) * mix
    for (let i = due(cast, 150 + 200 * Math.min(2.5, s.bass), dt); i > 0; i--) react(cast, feed, kill)
    const { across, down, grid, prey, eater } = cast
    let alive = 0
    for (let i = 0; i < eater.length; i++) {
      alive += eater[i]
      grid[2 * i] = Math.min(1, 3 * eater[i]) ** 2
      // Its colour is what it has left to eat, and changes slowly from one side to the other.
      grid[2 * i + 1] = prey[i] + 0.35 * Math.sin((i % across) / 50 + s.time * 0.2)
    }
    // It can starve. Then it starts again.
    if (alive < eater.length * 0.002) drop(cast, random, 4)
    pen.field(grid, across, down, 0.14)
  }
}

// Avalanche: a sandpile (Bak, Tang and Wiesenfeld). A cell with four grains gives one to each neighbour, which may then have four. The pile
// starts just short of falling and the same in all four quarters, and so does every grain that lands on it. A cell is lit as a fall
// comes to it, more the longer it was still, so it is the edge of a fall that shines, and what runs across the picture is a snowflake, and never the same one.
const PILE_CELLS = 11583
const STILL_SECONDS = 0.6

const avalanche = {
  label: 'Avalanche',
  keep: 0.12,
  spread: 0.9,
  hue: s => 0.62 + s.time * 0.02 + 0.1 * s.drift[0],
  begin (random, wide) {
    // An odd number each way, so there is a middle.
    const { across, down } = grid(PILE_CELLS, wide, odd => 2 * Math.round((odd - 1) / 2) + 1)
    const sand = new Uint8Array(across * down)
    for (let y = 0; y <= down / 2; y++) {
      for (let x = 0; x <= across / 2; x++) {
        const grains = random() < 0.5 ? 3 : random() < 0.6 ? 2 : 1
        for (const at of quarters(x, y, across, down)) sand[at] = grains
      }
    }
    return { across, down, wait: 0, owed: 0, due: 0, sand, falls: new Uint8Array(across * down), heat: new Float32Array(across * down), still: new Float32Array(across * down).fill(1), colour: 0 }
  },
  bend (x, y, r, a, s, out) {
    const zoom = 1 - 0.004 - 0.008 * s.bass
    out[0] = x * zoom
    out[1] = y * zoom
  },
  draw (pen, s) {
    const { cast, dt, random } = s
    const { across, down, sand, falls, heat, still } = cast
    const land = (x, y, grains) => { for (const at of new Set(quarters(x, y, across, down))) sand[at] = Math.min(200, sand[at] + grains) }
    if (kicked(cast, s)) {
      cast.colour += 0.31
      // Anywhere, but more often towards the middle, where the four quarters meet.
      land(Math.floor(Math.sqrt(random()) * across / 2), Math.floor(Math.sqrt(random()) * down / 2), 4)
    }
    cast.due += (0.3 + 0.7 * s.treble) * dt
    for (; cast.due >= 1; cast.due -= 1) land(Math.floor(random() * across / 2), Math.floor(random() * down / 2), 1)
    const cool = Math.exp(-dt * 6)
    for (let i = 0; i < heat.length; i++) { heat[i] *= cool; still[i] += dt }
    for (let step = due(cast, 45, dt); step > 0; step--) {
      for (let i = 0; i < sand.length; i++) falls[i] = sand[i] >> 2
      for (let y = 0; y < down; y++) {
        for (let x = 0; x < across; x++) {
          const at = y * across + x; const each = falls[at]
          if (each === 0) continue
          sand[at] -= 4 * each
          heat[at] = Math.max(heat[at], Math.min(1, still[at] / STILL_SECONDS) ** 1.7)
          still[at] = 0
          if (x > 0) sand[at - 1] += each
          if (x < across - 1) sand[at + 1] += each
          if (y > 0) sand[at - across] += each
          if (y < down - 1) sand[at + across] += each
        }
      }
    }
    for (let y = 0, at = 0; y < down; y++) {
      for (let x = 0; x < across; x++, at++) {
        if (heat[at] > 0.03) pen.dot((x / (across - 1) * 2 - 1) * pen.wide, y / (down - 1) * 2 - 1, cast.colour + 0.7 * heat[at], 1.1 * heat[at])
      }
    }
  }
}

/** The places in each quarter of the pile that (x, y), in the first, stands for. */
function quarters (x, y, across, down) {
  return [y * across + x, y * across + across - 1 - x, (down - 1 - y) * across + x, (down - 1 - y) * across + across - 1 - x]
}

// Lava: blobs that rise and sink and run together. Each is moved by one band of the sound, and lines of equal height run in over them.
const LAMP_CELLS = 11664

const lava = {
  label: 'Lava',
  keep: 0.15,
  spread: 0.55,
  hue: s => 0.9 + s.time * 0.018 + 0.1 * s.drift[0],
  begin (random, wide) {
    const { across, down } = grid(LAMP_CELLS, wide)
    return {
      across,
      down,
      grid: new Float32Array(across * down * 2),
      run: 0,
      blobs: Array.from({ length: 11 }, (_, i) => ({
        home: ((i + 0.5) / 11 * 2 - 1) * wide * 0.85, band: any(['bass', 'mid', 'treble'])(random), size: 0.13 + 0.13 * random(), swollen: 0,
        phase: random() * TAU, rise: 0.12 + 0.16 * random(), sway: 0.15 + 0.3 * random(), at: random() * TAU
      }))
    }
  },
  bend (x, y, r, a, s, out) {
    out[0] = x + 0.003 * Math.sin(3.1 * y + s.time * 0.6)
    out[1] = y + 0.004 + 0.003 * Math.cos(2.7 * x - s.time * 0.5)
  },
  draw (pen, s) {
    const { cast, dt } = s
    const { across, down } = cast
    cast.run += dt * (0.15 + 0.35 * s.bass)
    const places = cast.blobs.map(b => {
      // It takes a moment to swell and to go down, so a blob breathes and does not twitch.
      b.swollen += (Math.min(2.5, s[b.band]) - b.swollen) * (1 - Math.exp(-dt * 6))
      b.at += dt * b.rise * (1.2 + b.swollen)
      const size = b.size * (0.8 + 0.3 * b.swollen)
      return [b.home + b.sway * Math.sin(0.7 * b.at + b.phase), 0.95 * Math.sin(b.at), size * size]
    })
    for (let row = 0, g = 0; row < down; row++) {
      const y = row / (down - 1) * 2 - 1
      for (let column = 0; column < across; column++, g += 2) {
        const x = (column / (across - 1) * 2 - 1) * pen.wide
        let height = 0
        for (const [bx, by, square] of places) height += square / ((x - bx) ** 2 + (y - by) ** 2 + 0.004)
        const inside = Math.min(1, Math.max(0, (height - 0.7) / 0.5))
        const deep = Math.log(height + 0.01)
        const line = 0.5 + 0.5 * Math.cos(TAU * (1.3 * deep - cast.run))
        cast.grid[g] = inside * (0.12 + 0.88 * line ** 3) + 0.05 * line * (1 - inside)
        cast.grid[g + 1] = 0.35 * deep
      }
    }
    pen.field(cast.grid, across, down, 0.14)
  }
}

export const FIELDS = { coral, avalanche, lava }
