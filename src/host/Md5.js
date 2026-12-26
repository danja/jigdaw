// src/host/Md5.js
//
// MD5, which a FLAC file carries of its samples so that a decoder can tell whether it has them back. The browser's own digests leave it out.
// It is for finding damage and nothing else: it is no protection against anyone.

const SHIFTS = [[7, 12, 17, 22], [5, 9, 14, 20], [4, 11, 16, 23], [6, 10, 15, 21]]
const CONSTANTS = Int32Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0)

/** A digest to be given bytes in pieces of any size: `update(bytes)`, then `digest()` once, for the 16 bytes. */
export function md5 () {
  const state = Int32Array.of(0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476)
  const words = new Int32Array(16)
  const block = new Uint8Array(64)
  let held = 0
  let length = 0

  function take (bytes, at) {
    for (let i = 0; i < 16; i++, at += 4) words[i] = bytes[at] | bytes[at + 1] << 8 | bytes[at + 2] << 16 | bytes[at + 3] << 24
    let [a, b, c, d] = state
    for (let i = 0; i < 64; i++) {
      const round = i >> 4
      let f, g
      if (round === 0) { f = (b & c) | (~b & d); g = i } else if (round === 1) { f = (d & b) | (~d & c); g = (5 * i + 1) & 15 } else if (round === 2) { f = b ^ c ^ d; g = (3 * i + 5) & 15 } else { f = c ^ (b | ~d); g = (7 * i) & 15 }
      const sum = (a + f + CONSTANTS[i] + words[g]) | 0
      const shift = SHIFTS[round][i & 3]
      a = d; d = c; c = b
      b = (b + (sum << shift | sum >>> (32 - shift))) | 0
    }
    state[0] += a; state[1] += b; state[2] += c; state[3] += d
  }

  function update (bytes) {
    length += bytes.length
    let at = 0
    if (held > 0) {
      at = Math.min(64 - held, bytes.length)
      block.set(bytes.subarray(0, at), held)
      held += at
      if (held < 64) return
      take(block, 0)
    }
    for (; at + 64 <= bytes.length; at += 64) take(bytes, at)
    held = bytes.length - at
    block.set(bytes.subarray(at))
  }

  return {
    update,
    digest () {
      const total = length
      const end = new Uint8Array((held < 56 ? 64 : 128) - held)
      end[0] = 0x80
      const view = new DataView(end.buffer)
      view.setUint32(end.length - 8, (total * 8) >>> 0, true)
      view.setUint32(end.length - 4, Math.floor(total / 2 ** 29), true)
      update(end)
      return new Uint8Array(state.buffer.slice(0))
    }
  }
}
