// src/visual/Visualiser.js
//
// Pictures that move with music, after MilkDrop: each one is the last, slightly bent and faded, with the sound drawn on top. The bending
// is worked out on a coarse grid and filled in between, as MilkDrop does, since it is smooth.
//
// Plain JavaScript and no WebGL, so that the page and the video writer (src/host/RenderVideo.js), which has no screen, draw
// with the same code. The same sounds at the same times with the same seed are the same picture, to the byte.
import { LOOKS } from './Looks.js'

const CELL = 16
// How bright the whole picture may get on average. Above it everything is turned down together, slowly, so a loud passage is not a white one.
const FULL = 0.3
// No part of the picture gets brighter faster than this, in relative luminance a second. A flash (WCAG 2.3.1) needs a rise of 0.1, so
// this many tenths is the most flashes there can be in a second, whatever the music does. Three is the limit.
const RISE = 0.2
const BLOCKS = { across: 24, down: 12 }
// In a medley, how long each pair of looks has at least, before a hit brings the next, and at most, if none comes.
const STAY = 14
const LONGEST = 30
const PARTS = Object.keys(LOOKS).filter(name => !LOOKS[name].medley && !LOOKS[name].calm)

/** A colour on the wheel, 0 to 1, as red, green and blue that add up to about the same brightness all the way round. */
function wheel (hue, out) {
  const a = 2 * Math.PI * hue
  out[0] = 0.5 + 0.5 * Math.cos(a)
  out[1] = 0.42 + 0.42 * Math.cos(a - 2.1)
  out[2] = 0.6 + 0.6 * Math.cos(a - 4.2)
}

/** Numbers from 0 to 1, the same ones for the same seed (mulberry32). */
function chance (seed) {
  let at = seed | 0
  return () => {
    at = (at + 0x6d2b79f5) | 0
    let t = Math.imul(at ^ (at >>> 15), 1 | at)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

/** `after` is a visualiser to carry on from, at another size: its picture, its moment and how bright each part of it was. */
export function createVisualiser ({ width, height, look, seed = 1, after = null }) {
  if (!(Number.isInteger(width) && Number.isInteger(height) && width >= CELL && height >= CELL)) throw new Error(`a picture is whole pixels, ${CELL} or more each way: ${width} by ${height}`)
  if (!Number.isInteger(seed)) throw new Error(`a seed is a whole number: ${seed}`)
  const wide = width / height
  // What is drawn and coloured is `current`, and how the last picture is bent is `mover`: two looks in a medley, and otherwise the same one.
  let current
  let mover
  let chosen
  let stayed = 0
  const use = (drawn, moved) => {
    current = LOOKS[drawn]
    mover = LOOKS[moved]
    moment.cast = current.begin ? current.begin(moment.random, wide) : null
    stayed = 0
  }
  /** Two looks that are not the two there are. */
  const pair = () => {
    const one = () => PARTS.filter(name => LOOKS[name] !== current && LOOKS[name] !== mover)
    use(...[one(), one()].map(names => names[Math.floor(moment.random() * names.length)]))
  }
  const choose = name => {
    if (!Object.hasOwn(LOOKS, name)) throw new Error(`no such look: ${name}. There is ${Object.keys(LOOKS).join(', ')}`)
    chosen = name
    moment.random = chance(seed)
    if (LOOKS[name].medley) pair()
    else use(name, name)
  }

  // Where the four slow numbers start and how fast they go: from the seed, by a small hash.
  const part = k => { let h = Math.imul(seed ^ (k * 0x9e3779b1), 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32 }
  const phases = [0, 1, 2, 3].map(k => ({ at: 2 * Math.PI * part(k), speed: 0.05 + 0.12 * part(k + 4) }))
  const moment = { time: 0, bass: 0, mid: 0, treble: 0, hit: 0, wave: null, drift: [0, 0, 0, 0], dt: 0, random: null, cast: null }
  choose(look)

  let last = new Float32Array(width * height * 3)
  let next = new Float32Array(width * height * 3)
  const columns = Math.ceil(width / CELL) + 1
  const rows = Math.ceil(height / CELL) + 1
  const grid = new Float32Array(columns * rows * 2)
  const half = height / 2
  const from = [0, 0]
  const colour = [0, 0, 0]
  let exposure = 1
  if (after) {
    const old = after.state()
    exposure = old.exposure
    moment.time = old.time
    // The same birds in the same places, and not a new flock because the window grew. In a picture of another shape they would not fit.
    if (old.look === look && old.seed === seed && Math.abs(old.width / old.height / wide - 1) < 0.1) ({ cast: moment.cast, random: moment.random, current, mover, stayed } = old)
    for (let y = 0, to = 0; y < height; y++) {
      const row = Math.floor((y + 0.5) * old.height / height) * old.width
      for (let x = 0; x < width; x++, to += 3) {
        const p = (row + Math.floor((x + 0.5) * old.width / width)) * 3
        last[to] = old.picture[p]; last[to + 1] = old.picture[p + 1]; last[to + 2] = old.picture[p + 2]
      }
    }
  }
  // The luminance each block was last shown at, and how much each is turned down to rise no faster than it may.
  const shown = after ? after.state().shown.slice() : new Float32Array(BLOCKS.across * BLOCKS.down)
  const gains = new Float32Array(BLOCKS.across * BLOCKS.down)
  // For each pixel of a row, the block to its left and how far it is to the next one's middle.
  const places = Array.from({ length: width }, (_, x) => Math.min(BLOCKS.across - 1, Math.max(0, (x + 0.5) / width * BLOCKS.across - 0.5)))

  /** Fill `next` with `last`, bent and faded, by as much as belongs to `dt`. */
  function bend (dt) {
    const fade = current.keep ** dt
    const share = dt * 30
    for (let row = 0, g = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++, g += 2) {
        const x = (column * CELL - width / 2) / half
        const y = (row * CELL - half) / half
        mover.bend(x, y, Math.hypot(x, y), Math.atan2(y, x), moment, from)
        grid[g] = (x + (from[0] - x) * share) * half + width / 2
        grid[g + 1] = (y + (from[1] - y) * share) * half + half
      }
    }
    const right = width - 1.001; const bottom = height - 1.001; const line = width * 3
    for (let y = 0, to = 0; y < height; y++) {
      const row = (y / CELL) | 0
      const down = y / CELL - row
      for (let column = 0; column < columns - 1; column++) {
        const a = (row * columns + column) * 2; const b = a + columns * 2
        let u = grid[a] + (grid[b] - grid[a]) * down
        let v = grid[a + 1] + (grid[b + 1] - grid[a + 1]) * down
        const du = (grid[a + 2] + (grid[b + 2] - grid[a + 2]) * down - u) / CELL
        const dv = (grid[a + 3] + (grid[b + 3] - grid[a + 3]) * down - v) / CELL
        const end = Math.min(width, (column + 1) * CELL)
        for (let x = column * CELL; x < end; x++, to += 3, u += du, v += dv) {
          const px = u < 0 ? 0 : u > right ? right : u
          const py = v < 0 ? 0 : v > bottom ? bottom : v
          const ix = px | 0; const iy = py | 0
          const fx = px - ix; const fy = py - iy
          const p = (iy * width + ix) * 3; const q = p + line
          const w11 = fx * fy * fade; const w10 = fx * fade - w11; const w01 = fy * fade - w11; const w00 = fade - w10 - w01 - w11
          next[to] = last[p] * w00 + last[p + 3] * w10 + last[q] * w01 + last[q + 3] * w11
          next[to + 1] = last[p + 1] * w00 + last[p + 4] * w10 + last[q + 1] * w01 + last[q + 4] * w11
          next[to + 2] = last[p + 2] * w00 + last[p + 5] * w10 + last[q + 2] * w01 + last[q + 5] * w11
        }
      }
    }
  }

  // A line is soft dots along its length, each about this wide, so it is as thick in a small picture as in a large one.
  const dot = Math.max(1, height / 270)
  const pen = {
    wide,
    x: 0, y: 0, strength: 0,
    /** Draw on to (x, y), or start there. `along` is how far round the colours, `bright` how strong. */
    to (x, y, along, bright, start = false) {
      const tx = x * half + width / 2; const ty = y * half + half
      if (!start) {
        wheel(current.hue(moment) + along * current.spread, colour)
        const steps = Math.min(400, Math.max(1, Math.ceil(Math.hypot(tx - pen.x, ty - pen.y) / dot)))
        for (let i = 1; i <= steps; i++) splat(pen.x + (tx - pen.x) * i / steps, pen.y + (ty - pen.y) * i / steps, bright * pen.strength)
      }
      pen.x = tx; pen.y = ty
    },
    /** One soft dot at (x, y). */
    dot (x, y, along, bright) {
      wheel(current.hue(moment) + along * current.spread, colour)
      splat(x * half + width / 2, y * half + half, bright * pen.strength)
    },
    /** Spread a grid over the whole picture: two numbers to a place, how strong it is there and how far round the colours, a row at a time. */
    field (grid, across, down, bright) {
      const colours = new Float32Array(across * down * 3)
      const base = current.hue(moment)
      for (let i = 0, to = 0; i < grid.length; i += 2, to += 3) {
        const strong = grid[i] * bright * pen.strength
        if (strong === 0) continue
        wheel(base + grid[i + 1] * current.spread, colour)
        colours[to] = colour[0] * strong; colours[to + 1] = colour[1] * strong; colours[to + 2] = colour[2] * strong
      }
      const row = new Float32Array(across * 3)
      for (let y = 0, to = 0; y < height; y++) {
        const v = y * (down - 1) / (height - 1); const top = Math.min(down - 2, v | 0); const part = v - top
        const a = top * across * 3; const b = a + across * 3
        for (let i = 0; i < row.length; i++) row[i] = colours[a + i] + (colours[b + i] - colours[a + i]) * part
        for (let x = 0; x < width; x++, to += 3) {
          const u = x * (across - 1) / (width - 1); const left = Math.min(across - 2, u | 0); const f = u - left; const p = left * 3
          next[to] += row[p] + (row[p + 3] - row[p]) * f
          next[to + 1] += row[p + 1] + (row[p + 4] - row[p + 1]) * f
          next[to + 2] += row[p + 2] + (row[p + 5] - row[p + 2]) * f
        }
      }
    }
  }
  const reach = Math.ceil(dot * 1.5)
  function splat (x, y, bright) {
    const cx = Math.round(x); const cy = Math.round(y)
    const left = Math.max(-reach, -cx); const right = Math.min(reach, width - 1 - cx)
    const top = Math.max(-reach, -cy); const bottom = Math.min(reach, height - 1 - cy)
    for (let j = top; j <= bottom; j++) {
      for (let i = left; i <= right; i++) {
        const dx = cx + i - x; const dy = cy + j - y
        const w = bright * Math.max(0, 1 - (dx * dx + dy * dy) / (2.25 * dot * dot))
        if (w === 0) continue
        const p = ((cy + j) * width + cx + i) * 3
        next[p] += colour[0] * w; next[p + 1] += colour[1] * w; next[p + 2] += colour[2] * w
      }
    }
  }

  const light = v => { const c = v * exposure; return (c / (0.6 + c)) ** 2.2 }
  /** Set `gains` so that no block rises faster than RISE. */
  function holdBack (dt) {
    for (let k = 0; k < gains.length; k++) {
      const column = k % BLOCKS.across; const row = (k - column) / BLOCKS.across
      const right = Math.floor((column + 1) * width / BLOCKS.across); const bottom = Math.floor((row + 1) * height / BLOCKS.down)
      let sum = 0
      let seen = 0
      for (let y = Math.floor(row * height / BLOCKS.down); y < bottom; y += 4) {
        for (let x = Math.floor(column * width / BLOCKS.across); x < right; x += 4, seen++) {
          const p = (y * width + x) * 3
          sum += 0.2126 * light(next[p]) + 0.7152 * light(next[p + 1]) + 0.0722 * light(next[p + 2])
        }
      }
      const now = sum / seen
      const most = shown[k] + RISE * dt
      gains[k] = now > most ? (most / now) ** (1 / 2.2) : 1
      shown[k] = Math.min(now, most)
    }
  }

  return {
    width,
    height,
    /** Change the look. The picture carries on from the one there is, so the change is a melt and not a cut. */
    choose,
    /** What another needs to carry on from here (`after`). */
    state: () => ({ width, height, look: chosen, seed, picture: last, time: moment.time, cast: moment.cast, random: moment.random, current, mover, stayed, exposure, shown }),
    /**
     * Move on `dt` seconds, with what was `heard` (Listener.js), and write the picture into `pixels`: `channels` bytes each, 3 for a video
     * and 4 for a canvas.
     */
    frame (heard, dt, pixels, channels = 4) {
      if (!(dt > 0 && dt <= 0.1)) throw new Error(`a frame is above 0 and at most a tenth of a second after the last: ${dt}`)
      moment.time += dt
      moment.dt = dt
      for (const key of ['bass', 'mid', 'treble', 'hit', 'wave']) moment[key] = heard[key]
      phases.forEach(({ at, speed }, k) => { moment.drift[k] = Math.sin(at + moment.time * speed * 2 * Math.PI) })
      stayed += dt
      if (LOOKS[chosen].medley && (stayed > LONGEST || (stayed > STAY && heard.hit > 0.3))) pair()
      bend(dt)
      // Strong enough to be seen when there is little sound, and never so strong with a hit that it is a flash.
      pen.strength = Math.min(1, heard.level * 12) * (0.5 + 0.25 * heard.treble / 3 + 0.25 * heard.hit) * dt * 30
      current.draw(pen, moment)
      let total = 0
      for (let i = 0; i < next.length; i += 96) total += 1 - Math.exp(-(next[i] + next[i + 1] + next[i + 2]) / 3)
      const mean = total / (next.length / 96)
      const wanted = mean > FULL ? FULL / mean : 1
      exposure += (wanted - exposure) * (1 - Math.exp(-dt * 2))
      holdBack(dt)
      for (let y = 0, i = 0, o = 0; y < height; y++) {
        const place = Math.min(BLOCKS.down - 1, Math.max(0, (y + 0.5) / height * BLOCKS.down - 0.5))
        const above = (place | 0) * BLOCKS.across; const below = Math.min(BLOCKS.down - 1, (place | 0) + 1) * BLOCKS.across
        const down = place - (place | 0)
        for (let x = 0; x < width; x++, i += 3, o += channels) {
          const k = places[x] | 0; const beside = k < BLOCKS.across - 1 ? k + 1 : k; const across = places[x] - k
          const over = gains[above + k] + (gains[above + beside] - gains[above + k]) * across
          const under = gains[below + k] + (gains[below + beside] - gains[below + k]) * across
          const full = 255 * (over + (under - over) * down)
          // Brighter and brighter comes nearer to full and never reaches it, so nothing is clipped to a flat patch.
          const r = next[i] * exposure; const g = next[i + 1] * exposure; const b = next[i + 2] * exposure
          pixels[o] = full * r / (0.6 + r)
          pixels[o + 1] = full * g / (0.6 + g)
          pixels[o + 2] = full * b / (0.6 + b)
          if (channels === 4) pixels[o + 3] = 255
        }
      }
      ;[last, next] = [next, last]
    }
  }
}
