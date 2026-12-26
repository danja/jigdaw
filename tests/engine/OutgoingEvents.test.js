// tests/engine/OutgoingEvents.test.js
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { join, resolve } from 'node:path'
import { packMidi, unpackMidi, decodeOutgoing, encodeOutgoing, ROW_WIDTH } from '../../src/engine/OutgoingEvents.js'

const root = resolve(import.meta.dirname, '../..')

describe('outgoing events', () => {
  it('round-trips one, two and three byte messages', () => {
    for (const bytes of [[0xf8], [0xc3, 12], [0x90, 60, 100], [0xb0, 0x7f, 0x7f]]) {
      expect(Array.from(unpackMidi(packMidi(bytes)))).toEqual(bytes)
    }
  })

  it('decodes what it encodes, in order, frames exact past 2^32', () => {
    const events = [
      { frame: 2 ** 40 + 3, bytes: Uint8Array.from([0x90, 64, 90]) },
      { frame: 2 ** 40 + 3, bytes: Uint8Array.from([0x80, 64, 0]) }
    ]
    const { events: decoded, invalid } = decodeOutgoing(encodeOutgoing(events))
    expect(invalid).toBe(0)
    expect(decoded.map(e => [e.frame, Array.from(e.bytes)])).toEqual(events.map(e => [e.frame, Array.from(e.bytes)]))
  })

  it('reads only the rows count says are filled', () => {
    const message = encodeOutgoing([{ frame: 5, bytes: [0x90, 1, 2] }, { frame: 6, bytes: [0x80, 1, 0] }])
    message.count = 1
    expect(decodeOutgoing(message).events).toHaveLength(1)
  })

  it('discards and counts what is not one valid MIDI message, since plugin output is untrusted', () => {
    const rows = new Float64Array(6 * ROW_WIDTH)
    const put = (i, frame, packed) => { rows[i * ROW_WIDTH] = frame; rows[i * ROW_WIDTH + 1] = packed }
    put(0, 0, packMidi([0x90, 60, 100])) // valid
    put(1, 0, packMidi([0x40, 60, 100])) // no status bit
    put(2, 0, packMidi([0x90, 0x80, 1])) // data byte with its top bit set
    put(3, 0, 4 * 2 ** 24 + 0x90 * 2 ** 16) // four bytes
    put(4, -1, packMidi([0x90, 60, 100])) // before the stream began
    put(5, 0, packMidi([0xc0, 5]) + 1) // a byte past the declared size
    const { events, invalid } = decodeOutgoing({ type: 'events', count: 8, rows })
    expect(events).toHaveLength(1)
    // Five bad rows, and two the count claimed that the rows cannot hold.
    expect(invalid).toBe(7)
  })

  it('reads rows made in another document, as those of a render are', () => {
    const { count, rows } = encodeOutgoing([{ frame: 5, bytes: [0x90, 60, 100] }])
    const theirs = runInNewContext('new Float64Array(rows)', { rows: [...rows] })
    expect(theirs instanceof Float64Array, 'it is not an array of this document').toBe(false)
    expect(decodeOutgoing({ type: 'events', count, rows: theirs })).toMatchObject({ events: [{ frame: 5 }], invalid: 0 })
  })

  it('refuses the earlier array form rather than reading it', () => {
    const old = { type: 'events', events: [{ frame: 0, bytes: Uint8Array.from([0x90, 60, 100]) }] }
    expect(decodeOutgoing(old).events).toEqual([])
  })

  // A processor cannot import this module, so each one packs rows itself.
  // Every processor that posts events must carry the same formula.
  it('is the layout every processor that posts events packs', () => {
    const posting = readdirSync(join(root, 'plugins'), { withFileTypes: true })
      .filter(d => d.isDirectory())
      .flatMap(d => readdirSync(join(root, 'plugins', d.name)).filter(f => f.endsWith('-processor.js')).map(f => join('plugins', d.name, f)))
      .filter(f => /type: 'events'/.test(readFileSync(join(root, f), 'utf8')))
    expect(posting.length).toBeGreaterThanOrEqual(12)
    for (const file of posting) {
      const source = readFileSync(join(root, file), 'utf8')
      expect(source, file).toContain("{ type: 'events', count: 0, rows: new Float64Array(OUTBOX_CAPACITY * 2) }")
      expect(source, file).toContain('size * 16777216 + status * 65536 + data1 * 256 + data2')
      expect(source, file).not.toMatch(/type: 'events', events/)
    }
  })
})
