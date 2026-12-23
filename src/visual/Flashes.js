// src/visual/Flashes.js
//
// Counting flashes as WCAG 2.3.1 defines them: a flash is a pair of opposing changes in relative luminance of 0.1 or more where the
// darker of the two is below 0.8, and more than three in any one second, over a quarter of a field of view, is not safe to watch. The
// field is ten degrees of what a person sees, which on a screen seen whole is about a third of it each way, so the picture is cut into
// blocks and each group of blocks that size is asked about by itself.

const ACROSS = 24
const DOWN = 12
const FIELD = { across: 8, down: 4 }
const CHANGE = 0.1

const linear = Float32Array.from({ length: 256 }, (_, v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })

export function createFlashCounter ({ width, height, channels = 3 }) {
  // Each block: where its luminance last turned, which way it is going, and when it made its half flashes.
  const blocks = Array.from({ length: ACROSS * DOWN }, () => ({ extreme: null, way: 0, turns: [] }))
  let worst = 0
  let time = 0

  return {
    /** The most flashes seen in any second, anywhere in the picture. */
    get worst () { return worst },
    /** See one picture, `dt` seconds after the last. */
    see (pixels, dt) {
      time += dt
      const w = Math.floor(width / ACROSS); const h = Math.floor(height / DOWN)
      blocks.forEach((block, k) => {
        let sum = 0
        let seen = 0
        const left = (k % ACROSS) * w; const top = Math.floor(k / ACROSS) * h
        for (let y = top; y < top + h; y += 3) {
          for (let x = left; x < left + w; x += 3, seen++) {
            const p = (y * width + x) * channels
            sum += 0.2126 * linear[pixels[p]] + 0.7152 * linear[pixels[p + 1]] + 0.0722 * linear[pixels[p + 2]]
          }
        }
        const now = sum / seen
        block.extreme ??= now
        if (block.way * (now - block.extreme) > 0) block.extreme = now
        else if (Math.abs(now - block.extreme) >= CHANGE && Math.min(now, block.extreme) < 0.8) {
          block.way = Math.sign(now - block.extreme)
          block.extreme = now
          block.turns.push(time)
        }
        while (block.turns.length > 0 && block.turns[0] <= time - 1) block.turns.shift()
      })
      for (let top = 0; top <= DOWN - FIELD.down; top++) {
        for (let left = 0; left <= ACROSS - FIELD.across; left++) {
          const counts = []
          for (let y = top; y < top + FIELD.down; y++) for (let x = left; x < left + FIELD.across; x++) counts.push(Math.floor(blocks[y * ACROSS + x].turns.length / 2))
          counts.sort((a, b) => b - a)
          // The number that a quarter of the field made at least.
          worst = Math.max(worst, counts[counts.length / 4 - 1])
        }
      }
    }
  }
}
