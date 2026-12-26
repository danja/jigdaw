// src/testing/FlacReader.js
//
// Read a FLAC file back, for the tests of src/host/Flac.js. Written from RFC 9639 and sharing nothing with the encoder. It refuses what a real
// decoder refuses: a wrong checksum, a reserved code, a sample outside the bit depth, and a total or digest that is not what was decoded.
import { createHash } from 'node:crypto'

const must = (holds, what) => { if (!holds) throw new Error(`not a good FLAC file: ${what}`) }

function crc (bytes, bits, polynomial) {
  let value = 0
  for (const byte of bytes) {
    for (let k = 7; k >= 0; k--) {
      const top = (value >> (bits - 1)) & 1
      value = (value << 1) & ((1 << bits) - 1)
      if (top ^ ((byte >> k) & 1)) value ^= polynomial
    }
  }
  return value
}

/** `{ sampleRate, bits, frames, channels, kinds }`, with whole numbers for samples. `kinds` counts the ways that the blocks were written. */
export function readFlac (bytes) {
  let at = 0
  const bit = () => { must(at < bytes.length * 8, 'it ends early'); const b = (bytes[at >> 3] >> (7 - (at & 7))) & 1; at++; return b }
  const take = n => { let v = 0; for (let i = 0; i < n; i++) v = v * 2 + bit(); return v }
  const signed = n => { const v = take(n); return v >= 2 ** (n - 1) ? v - 2 ** n : v }
  must(take(32) === 0x664c6143, 'its name')
  must(take(8) === 0x80 && take(24) === 34, 'one block of facts')
  const [least, most, smallest, largest] = [take(16), take(16), take(24), take(24)]
  const [sampleRate, count, bits, frames] = [take(20), take(3) + 1, take(5) + 1, take(36)]
  const digest = Buffer.from(bytes.subarray(at >> 3, (at >> 3) + 16)).toString('hex')
  at += 128
  must(least >= 16 && least === most, 'the block length')
  const channels = Array.from({ length: count }, () => [])
  const kinds = {}
  const note = kind => { kinds[kind] = (kinds[kind] ?? 0) + 1 }

  function residual (order, length) {
    const method = take(2)
    must(method < 2, 'the coding method')
    const width = method === 0 ? 4 : 5
    const parts = 2 ** take(4)
    must(length % parts === 0 && length / parts >= order, 'the partitions')
    const out = []
    for (let p = 0; p < parts; p++) {
      const parameter = take(width)
      must(parameter !== 2 ** width - 1, 'no escape is used here')
      for (let i = p === 0 ? order : 0; i < length / parts; i++) {
        let high = 0
        while (!bit()) high++
        const v = high * 2 ** parameter + take(parameter)
        out.push(v % 2 ? -(v + 1) / 2 : v / 2)
      }
    }
    return out
  }

  function subframe (length, depth) {
    must(bit() === 0, 'the padding bit')
    const type = take(6)
    must(bit() === 0, 'no wasted bits are used here')
    if (type === 0) { note('constant'); return Array(length).fill(signed(depth)) }
    if (type === 1) { note('verbatim'); return Array.from({ length }, () => signed(depth)) }
    must((type >= 8 && type <= 12) || type >= 32, 'a subframe type that is reserved')
    const predicted = type >= 32
    note(predicted ? 'predicted' : 'fixed')
    const order = predicted ? type - 31 : type - 8
    const out = Array.from({ length: order }, () => signed(depth))
    let coefficients = [[], [1], [2, -1], [3, -3, 1], [4, -6, 4, -1]][order]
    let shift = 0
    if (predicted) {
      const precision = take(4) + 1
      must(precision < 16, 'the precision')
      shift = signed(5)
      must(shift >= 0, 'a negative shift')
      coefficients = Array.from({ length: order }, () => signed(precision))
    }
    for (const away of residual(order, length)) out.push(away + Math.floor(coefficients.reduce((sum, c, j) => sum + c * out[out.length - 1 - j], 0) / 2 ** shift))
    must(out.every(s => s >= -(2 ** (depth - 1)) && s < 2 ** (depth - 1)), 'a sample outside its bits')
    return out
  }

  for (let number = 0; at < bytes.length * 8; number++) {
    const start = at >> 3
    must(take(16) === 0xfff8, 'where a frame begins')
    const [size, rate, assignment, depth] = [take(4), take(4), take(4), take(4)]
    must({ 16: 8, 24: 12 }[bits] === depth, 'the bit depth of a frame')
    must(rate === 0 || { 44100: 9, 48000: 10, 96000: 11 }[sampleRate] === rate, 'the rate of a frame')
    let coded = take(8)
    if (coded >= 0xc0) {
      let more = 1
      while (coded & (0x40 >> more)) more++
      coded &= 0x3f >> more
      for (; more > 0; more--) { must(take(2) === 2, 'the number of a frame'); coded = coded * 64 + take(6) }
    }
    must(coded === number, `frame ${number} says it is ${coded}`)
    must(size === 12 || size === 7, 'the length of a frame')
    const length = size === 12 ? 4096 : take(16) + 1
    must(crc(bytes.subarray(start, at >> 3), 8, 0x07) === take(8), 'the checksum of a frame header')
    const side = { 8: 1, 9: 0, 10: 1 }[assignment]
    must(side !== undefined || assignment === count - 1, 'the channels of a frame')
    let [a, b] = Array.from({ length: count }, (_, c) => subframe(length, bits + (c === side ? 1 : 0)))
    if (side !== undefined) note(`stereo ${assignment}`)
    if (assignment === 8) b = a.map((l, i) => l - b[i])
    if (assignment === 9) a = b.map((r, i) => r + a[i])
    if (assignment === 10) {
      const middle = a.map((m, i) => 2 * m + (b[i] & 1))
      ;[a, b] = [middle.map((m, i) => (m + b[i]) / 2), middle.map((m, i) => (m - b[i]) / 2)]
    }
    while (at % 8) must(bit() === 0, 'the padding of a frame')
    must(crc(bytes.subarray(start, at >> 3), 16, 0x8005) === take(16), 'the checksum of a frame')
    const taken = (at >> 3) - start
    must(taken >= smallest && taken <= largest, 'the size of a frame')
    for (const [c, samples] of [a, b].slice(0, count).entries()) for (const s of samples) channels[c].push(s)
  }
  must(channels[0].length === frames, 'the number of samples')
  const plain = Buffer.alloc(frames * count * bits / 8)
  let to = 0
  for (let i = 0; i < frames; i++) for (const channel of channels) to = plain.writeIntLE(channel[i], to, bits / 8)
  must(createHash('md5').update(plain).digest('hex') === digest, 'the digest of the samples')
  return { sampleRate, bits, frames, channels, kinds }
}
