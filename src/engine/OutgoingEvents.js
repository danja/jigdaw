// src/engine/OutgoingEvents.js
//
// The processor-to-host `events` message, docs/messaging.md section 1.4.
//
// A processor cannot build an array of event objects in process() (contract
// section 4.1), so it fills a preallocated Float64Array instead: two numbers a
// row, the event's absolute frame and its packed bytes, and posts one
// preallocated message whose `count` says how many rows are filled. The
// structured clone copies the rows; nothing on the audio thread is created.
//
// This module is the host's side of that, on the message thread, where
// allocating is fine. A processor cannot import it (a processor is one file,
// verified by its own digest), so each carries the few lines that pack a row,
// and tests/engine/OutgoingEvents.test.js holds the two to the same layout.
//
// Plugin output is untrusted: a row that does not decode to one MIDI message
// is discarded and counted, never passed on.

/** Numbers per row: frame, packed bytes. */
export const ROW_WIDTH = 2

const SIZE_SHIFT = 2 ** 24
const STATUS_SHIFT = 2 ** 16
const DATA1_SHIFT = 2 ** 8

/**
 * One MIDI message of one to three bytes as a single number:
 * size * 2^24 + status * 2^16 + data1 * 2^8 + data2. Exact in a double.
 */
export function packMidi (bytes) {
  const size = bytes.length
  return size * SIZE_SHIFT + (bytes[0] ?? 0) * STATUS_SHIFT + (bytes[1] ?? 0) * DATA1_SHIFT + (bytes[2] ?? 0)
}

/** The bytes of a packed message, or null when it is not one valid MIDI message. */
export function unpackMidi (packed) {
  if (!Number.isInteger(packed) || packed < 0) return null
  const size = Math.floor(packed / SIZE_SHIFT)
  if (size < 1 || size > 3) return null
  const status = Math.floor(packed / STATUS_SHIFT) % 256
  const data1 = Math.floor(packed / DATA1_SHIFT) % 256
  const data2 = packed % 256
  // A status byte has its top bit set and a data byte does not; bytes past
  // the declared size must be zero, so a row has exactly one reading.
  if (status < 0x80) return null
  if (data1 > 0x7f || data2 > 0x7f) return null
  if ((size < 2 && data1 !== 0) || (size < 3 && data2 !== 0)) return null
  return Uint8Array.from([status, data1, data2].slice(0, size))
}

/**
 * The events a processor's `events` message carries, in the order it wrote
 * them, and how many rows were discarded as malformed.
 *
 * @returns {{ events: { frame: number, bytes: Uint8Array }[], invalid: number }}
 */
export function decodeOutgoing (message) {
  const rows = message?.rows
  // Asked of the value and not with instanceof: a render's processors post to the frame it runs in (RenderFrame.js), and an array made
  // there is not an instance of this document's class. Every generator was silent in every export while it was.
  if (Object.prototype.toString.call(rows) !== '[object Float64Array]') return { events: [], invalid: Number.isInteger(message?.count) ? message.count : 0 }
  const capacity = Math.floor(rows.length / ROW_WIDTH)
  const declared = Number.isInteger(message.count) && message.count >= 0 ? message.count : 0
  const count = Math.min(declared, capacity)
  let invalid = declared - count
  const events = []
  for (let i = 0; i < count; i++) {
    const frame = rows[i * ROW_WIDTH]
    const bytes = unpackMidi(rows[i * ROW_WIDTH + 1])
    if (!bytes || !Number.isFinite(frame) || frame < 0) { invalid++; continue }
    events.push({ frame, bytes })
  }
  return { events, invalid }
}

/**
 * The message a processor would post for these events. For adapters that
 * stand in for a processor (src/wam/WamAdapter.js) and for tests.
 */
export function encodeOutgoing (events) {
  const rows = new Float64Array(Math.max(1, events.length) * ROW_WIDTH)
  events.forEach((event, i) => {
    rows[i * ROW_WIDTH] = event.frame
    rows[i * ROW_WIDTH + 1] = packMidi(event.bytes)
  })
  return { type: 'events', count: events.length, rows }
}
