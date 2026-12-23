// src/visual/Hillside.js
//
// Looks with things living in them, after four of the simulations in Hillside (https://github.com/danja/hillside, MIT, by the author of
// this repository): a flock with electric arcs, a flow of tubes, sand on a ringing plate, and tides. What moves and why is from there. It
// is drawn here with the pen the other looks have, on a picture that is bent and faded, and chance comes from the seed and time from the
// frame, so a video is the same each time it is made.
import { any, kicked, living } from './Cast.js'

const TAU = 2 * Math.PI

// Roofs: birds that keep together, keep apart and keep in step (Craig Reynolds). Two that come close may be joined by an arc, and a hit
// throws one across the flock. An arc hurts one of the two, and the third bursts it.
const BIRDS = 48
const NEAR = 0.17
const SEEN = 0.36
const HEALTH = 3

const bird = (random, wide) => {
  const a = random() * TAU
  return { x: (random() * 2 - 1) * wide, y: random() * 2 - 1, vx: 0.4 * Math.cos(a), vy: 0.4 * Math.sin(a), health: HEALTH, tint: random() * 0.5 }
}

function fly (b, birds, s, wide) {
  let apartX = 0; let apartY = 0; let goX = 0; let goY = 0; let midX = 0; let midY = 0; let seen = 0
  for (const other of birds) {
    const dx = other.x - b.x; const dy = other.y - b.y
    const d = Math.hypot(dx, dy)
    if (d === 0 || d > SEEN) continue
    seen += 1
    goX += other.vx; goY += other.vy
    midX += dx; midY += dy
    if (d < NEAR) { apartX -= dx / d * (1 - d / NEAR); apartY -= dy / d * (1 - d / NEAR) }
  }
  let ax = -0.5 * b.x / wide + (1.6 + 1.2 * s.bass) * apartX
  let ay = -0.7 * b.y + (1.6 + 1.2 * s.bass) * apartY
  if (seen > 0) {
    ax += 1.6 * (goX / seen - b.vx) + 1.2 * midX / seen
    ay += 1.6 * (goY / seen - b.vy) + 1.2 * midY / seen
  }
  b.vx += ax * s.dt; b.vy += ay * s.dt
  const speed = Math.hypot(b.vx, b.vy)
  const wanted = Math.min(0.55 + 0.2 * s.mid, Math.max(0.3, speed))
  b.vx *= wanted / speed; b.vy *= wanted / speed
  b.x += b.vx * s.dt; b.y += b.vy * s.dt
  // Off one side and in at the other.
  if (Math.abs(b.x) > wide * 1.05) b.x = -Math.sign(b.x) * wide * 1.05
  if (Math.abs(b.y) > 1.05) b.y = -Math.sign(b.y) * 1.05
}

function arc (cast, a, b, s, wide) {
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  const count = Math.max(2, Math.ceil(length / 0.05))
  const stray = Math.min(0.06, 0.02 + length * 0.05)
  const points = Array.from({ length: count + 1 }, (_, i) => {
    const at = i / count
    const off = i === 0 || i === count ? 0 : stray
    return [a.x + (b.x - a.x) * at + (s.random() - 0.5) * 2 * off, a.y + (b.y - a.y) * at + (s.random() - 0.5) * 2 * off]
  })
  cast.arcs.push({ points, life: 0.25 })
  const hurt = s.random() < 0.5 ? a : b
  hurt.health -= 1
  if (hurt.health > 0) return
  for (let i = 0; i < 16; i++) {
    const way = s.random() * TAU; const speed = 0.15 + 0.6 * s.random()
    cast.sparks.push({ x: hurt.x, y: hurt.y, vx: speed * Math.cos(way), vy: speed * Math.sin(way), tint: hurt.tint, life: 0.6 })
  }
  Object.assign(hurt, bird(s.random, wide))
}

const roofs = {
  label: 'Roofs',
  keep: 0.3,
  spread: 0.75,
  hue: s => 0.5 + s.time * 0.02 + 0.1 * s.drift[0],
  begin: (random, wide) => ({ birds: Array.from({ length: BIRDS }, () => bird(random, wide)), arcs: [], sparks: [], wait: 0 }),
  bend (x, y, r, a, s, out) {
    // The trails are drawn slowly outward and round, so the flock flies over a sky that turns.
    const turn = 0.006 * s.drift[1]
    const zoom = 1 - 0.004 - 0.006 * s.bass
    out[0] = (x * Math.cos(turn) - y * Math.sin(turn)) * zoom
    out[1] = (x * Math.sin(turn) + y * Math.cos(turn)) * zoom
  },
  draw (pen, s) {
    const { cast, dt, random } = s
    const { birds } = cast
    for (const b of birds) fly(b, birds, s, pen.wide)
    if (kicked(cast, s)) {
      const from = any(birds)(random)
      arc(cast, from, any(birds.filter(b => b !== from))(random), s, pen.wide)
    }
    for (let i = 0; i < birds.length; i++) {
      for (let j = i + 1; j < birds.length; j++) {
        const close = Math.hypot(birds[i].x - birds[j].x, birds[i].y - birds[j].y) < NEAR * 0.7
        if (close && random() < 0.12 * s.treble * dt) arc(cast, birds[i], birds[j], s, pen.wide)
      }
    }
    for (const b of birds) {
      const speed = Math.hypot(b.vx, b.vy)
      const hx = b.vx / speed * 0.02; const hy = b.vy / speed * 0.02
      // A body along the way it goes, so its trail is a smooth one, and wings too faint to leave a mark at every picture.
      pen.to(b.x - hx, b.y - hy, b.tint, 0, true)
      pen.to(b.x + 1.6 * hx, b.y + 1.6 * hy, b.tint, 1.3)
      for (const side of [-1, 1]) {
        pen.to(b.x + hx, b.y + hy, b.tint, 0, true)
        pen.to(b.x - 1.2 * hx - side * 1.3 * hy, b.y - 1.2 * hy + side * 1.3 * hx, b.tint, 0.35)
      }
    }
    cast.arcs = living(cast.arcs, dt)
    for (const { points, life } of cast.arcs) points.forEach(([x, y], i) => pen.to(x, y, 0.8 + 0.2 * i / points.length, 6 * life, i === 0))
    cast.sparks = living(cast.sparks, dt)
    for (const spark of cast.sparks) {
      pen.to(spark.x, spark.y, spark.tint, 0, true)
      spark.x += spark.vx * dt; spark.y += spark.vy * dt
      pen.to(spark.x, spark.y, spark.tint, 3 * spark.life)
    }
  }
}

// Tubes: threads carried both ways along a field that the bass and the middle fold tighter.
const THREADS = 260
/** Somewhere in the band across the middle where a thread comes in, more of them near its centre. */
const middle = random => (random() + random() + random()) * 2 / 3 - 1

const tubes = {
  label: 'Tubes',
  keep: 0.7,
  spread: 0.8,
  hue: s => 0.55 + s.time * 0.015 + 0.12 * s.drift[0],
  begin: (random, wide) => ({
    threads: Array.from({ length: THREADS }, () => ({
      x: middle(random) * wide, y: middle(random) * 0.3, way: random() < 0.5 ? -1 : 1, speed: 0.05 + 0.11 * random(), thick: random() ** 3 * 0.016, tint: random()
    }))
  }),
  bend (x, y, r, a, s, out) {
    out[0] = x + 0.0012 * Math.sin(3 * y + s.time * 0.4)
    out[1] = y + 0.0012 * Math.cos(2.6 * x - s.time * 0.3)
  },
  draw (pen, s) {
    const { cast, dt, random } = s
    const push = 0.35 * s.hit * dt
    const time = s.time * 0.2
    const k1 = 5 + 0.5 * s.bass; const k2 = 3 + 0.4 * s.mid
    for (const t of cast.threads) {
      const nx = 2.5 * t.x / pen.wide; const ny = 2.5 * t.y
      const u = Math.sin(k1 * ny + time) + Math.sin(k2 * nx - time * 0.7)
      const v = Math.abs(Math.sin(k2 * nx + time * 0.5) - Math.cos(k1 * nx - time))
      const step = t.way * t.speed * (0.7 + 0.8 * s.bass) * dt
      const r = Math.hypot(t.x, t.y) + 0.01
      const dx = step * u + push * t.x / r; const dy = step * v + push * t.y / r
      const length = Math.hypot(dx, dy) + 1e-6
      const sx = -dy / length * t.thick; const sy = dx / length * t.thick
      for (const side of t.thick > 0.004 ? [-1, 1] : [0]) {
        pen.to(t.x + side * sx, t.y + side * sy, t.tint, 0, true)
        pen.to(t.x + dx + side * sx, t.y + dy + side * sy, t.tint, 0.22)
      }
      t.x += dx; t.y += dy
      if (Math.abs(t.y) > 1.05) { t.x = middle(random) * pen.wide; t.y = middle(random) * 0.3; t.way = -t.way }
      if (Math.abs(t.x) > pen.wide * 1.03) t.x = -Math.sign(t.x) * pen.wide * 1.03
    }
  }
}

// Mountain: sand on a metal plate that rings (Ernst Chladni). It is thrown about where the plate moves and gathers where it is still. The
// figure is the usual sum for a square plate, stretched to the picture. A hit makes the sand jump, and one that comes when the last figure
// has had time to form throws it off and brings another.
const GRAINS = 4000
const FIGURES = [[1, 2], [1, 3], [2, 3], [1, 4], [2, 5], [3, 4], [3, 5], [2, 4], [4, 5], [1, 5]].flatMap(([n, m]) => [[n, m, 1], [n, m, -1]])
const FORM_SECONDS = 5

const mountain = {
  label: 'Mountain',
  keep: 0.12,
  spread: 0.45,
  hue: s => 0.08 + s.time * 0.012 + 0.08 * s.drift[0],
  begin: random => ({ sand: Float32Array.from({ length: GRAINS * 2 }, random), figure: any(FIGURES)(random), since: 0, wait: 0 }),
  bend (x, y, r, a, s, out) {
    const zoom = 1 - 0.003 * s.bass
    out[0] = x * zoom; out[1] = y * zoom
  },
  draw (pen, s) {
    const { cast, dt, random } = s
    cast.since += dt
    if (kicked(cast, s) && cast.since > FORM_SECONDS) {
      cast.since = 0
      cast.figure = any(FIGURES.filter(f => f !== cast.figure))(random)
    }
    const [n, m, sign] = cast.figure
    const N = n * Math.PI; const M = m * Math.PI
    const { sand } = cast
    const slide = 0.35 * (0.5 + 0.5 * s.mid) / (N * N + M * M) * dt
    const jump = Math.sqrt(dt) * (0.012 + 0.05 * s.hit + 0.5 * Math.exp(-5 * cast.since))
    const shake = Math.sqrt(dt) * (0.05 + 0.05 * s.bass)
    for (let i = 0; i < sand.length; i += 2) {
      const u = sand[i]; const v = sand[i + 1]
      const cu = Math.cos(N * u); const cv = Math.cos(N * v); const du = Math.cos(M * u); const dv = Math.cos(M * v)
      const w = cu * dv + sign * du * cv
      const moving = Math.min(1, Math.abs(w))
      const wu = -N * Math.sin(N * u) * dv - sign * M * Math.sin(M * u) * cv
      const wv = -M * cu * Math.sin(M * v) - sign * N * du * Math.sin(N * v)
      const far = jump + shake * moving
      // Folded back in at the edge, as sand is that meets the rim.
      const x = Math.abs(u - slide * w * wu + far * (random() - 0.5))
      const y = Math.abs(v - slide * w * wv + far * (random() - 0.5))
      sand[i] = x > 1 ? 2 - x : x
      sand[i + 1] = y > 1 ? 2 - y : y
      pen.dot((sand[i] * 2 - 1) * pen.wide * 0.97, (sand[i + 1] * 2 - 1) * 0.95, moving, 0.22)
    }
  }
}

// Tides: lines of water that lift where a ripple passes, and jellyfish that open and close over them.
const ROWS = 18
const jelly = (random, wide) => ({
  x: (random() * 1.8 - 0.9) * wide, y: random() * 1.4 - 0.7, vx: (0.02 + 0.05 * random()) * (random() < 0.5 ? -1 : 1), size: 0.09 + 0.1 * random(),
  phase: random() * TAU, pulse: 0.5 + 0.6 * random(), arms: 5 + Math.floor(random() * 4), tint: random()
})

const tides = {
  label: 'Tides',
  keep: 0.12,
  spread: 0.45,
  hue: s => 0.45 + 0.1 * Math.sin(s.time * 0.05) + 0.08 * s.drift[0],
  begin: (random, wide) => ({ ripples: [], jellies: Array.from({ length: 7 }, () => jelly(random, wide)), wait: 0 }),
  bend (x, y, r, a, s, out) {
    out[0] = x + 0.001 * Math.sin(2.3 * y + s.time * 0.3)
    out[1] = y + 0.0025 + 0.001 * Math.sin(1.9 * x - s.time * 0.2)
  },
  draw (pen, s) {
    const { cast, dt, random } = s
    if (kicked(cast, s)) cast.ripples.push({ x: (random() - 0.5) * 1.2 * pen.wide, y: (random() - 0.5) * 0.9, radius: 0.05, strong: 0.6 + 0.4 * s.hit, lobes: 5 + Math.floor(random() * 6), life: 2.2 })
    cast.ripples = living(cast.ripples, dt)
    for (const ripple of cast.ripples) ripple.radius += 0.55 * dt

    const lift = 0.06 + 0.035 * s.bass + 0.02 * s.mid
    const points = 80
    for (let row = 0; row < ROWS; row++) {
      const deep = row / (ROWS - 1)
      const base = (deep * 2 - 1) * 1.02
      const bright = 0.1 + 0.1 * (1 - Math.abs(deep - 0.5))
      for (let i = 0; i <= points; i++) {
        const at = i / points
        const x = (at * 2 - 1) * pen.wide
        const slow = Math.sin(at * 7.2 + deep * 5.4 + s.time * 0.3) * 0.52 + Math.sin(at * 3.1 - deep * 8.7 + s.time * 0.19) * 0.34
        const eddy = Math.cos((at - 0.5) ** 2 * 13 + deep * 9.2 - s.time * 0.26) * 0.22
        let y = base + (slow + eddy) * lift + 0.004 * s.treble * Math.sin(at * 60 + s.time * 2 + row)
        for (const ripple of cast.ripples) {
          const near = 1 - Math.abs(Math.hypot(x - ripple.x, base - ripple.y) - ripple.radius) / 0.14
          if (near > 0) y -= near * near * ripple.strong * 0.09 * ripple.life / 2.2
        }
        pen.to(x, y, deep, bright, i === 0)
      }
    }
    for (const ripple of cast.ripples) {
      for (let i = 0; i <= 60; i++) {
        const a = i / 60 * TAU
        const r = ripple.radius * (1 + 0.06 * Math.sin(a * ripple.lobes + s.time))
        pen.to(ripple.x + r * Math.cos(a), ripple.y + r * Math.sin(a), 0.2, 0.11 * ripple.strong * ripple.life, i === 0)
      }
    }
    for (const j of cast.jellies) {
      // It goes up as it closes and sinks as it opens.
      const beat = Math.sin(s.time * j.pulse * 2 + j.phase)
      j.x += j.vx * dt; j.y -= (0.03 + 0.07 * beat) * (0.6 + 0.4 * s.bass) * dt
      if (Math.abs(j.x) > pen.wide + 0.2) j.x = -Math.sign(j.x) * (pen.wide + 0.2)
      if (j.y < -1.3) j.y = 1.2
      const across = j.size * (1 - 0.16 * beat) * (0.94 + 0.06 * s.bass); const high = j.size * (0.85 + 0.12 * beat)
      const tint = 0.9 + 0.8 * j.tint
      for (let i = 0; i <= 24; i++) {
        const a = Math.PI + Math.PI * i / 24
        pen.to(j.x + across * Math.cos(a), j.y + high * Math.sin(a), tint, 0.5, i === 0)
      }
      for (let i = 0; i <= 24; i++) {
        const at = i / 24 * 2 - 1
        pen.to(j.x + across * at, j.y + 0.12 * j.size * Math.sin(at * 9 + s.time * 1.5), tint, 0.4, i === 0)
      }
      for (let arm = 0; arm < j.arms; arm++) {
        const root = ((arm + 0.5) / j.arms * 2 - 1) * across * 0.8
        const long = j.size * (1.5 + 0.5 * Math.sin(arm * 2.3 + j.phase))
        for (let i = 0; i <= 12; i++) {
          const down = i / 12
          pen.to(j.x + root * (1 - 0.3 * down) + down * j.size * (0.16 + 0.05 * s.treble) * Math.sin(down * 5 - s.time * 2.2 + arm + j.phase), j.y + down * long, tint + 0.2 * down, 0.35 * (1 - down), i === 0)
        }
      }
    }
  }
}

export const HILLSIDE = { roofs, tubes, mountain, tides }
