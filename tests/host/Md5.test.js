// tests/host/Md5.test.js
import { createHash } from 'node:crypto'
import { describe, it, expect } from 'vitest'
import { md5 } from '../../src/host/Md5.js'

const hex = bytes => Buffer.from(bytes).toString('hex')
const bytes = Uint8Array.from({ length: 1000 }, (_, i) => (i * 167 + 13) % 256)

describe('md5', () => {
  it("gives node's digest for every length around the end of a block", () => {
    for (let n = 0; n < 200; n++) {
      const ours = md5()
      ours.update(bytes.subarray(0, n))
      expect(hex(ours.digest()), `${n} bytes`).toBe(createHash('md5').update(bytes.subarray(0, n)).digest('hex'))
    }
  })

  it('is the same however the bytes are cut up', () => {
    for (const size of [1, 7, 63, 64, 65, 130]) {
      const ours = md5()
      for (let at = 0; at < bytes.length; at += size) ours.update(bytes.subarray(at, at + size))
      expect(hex(ours.digest()), `pieces of ${size}`).toBe(createHash('md5').update(bytes).digest('hex'))
    }
  })
})
