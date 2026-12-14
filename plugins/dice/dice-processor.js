// plugins/dice/dice-processor.js
//
// The AudioWorklet processor for Dice, and the whole plugin: there is no
// WebAssembly module (Tremolo, Squelch, Lookahead).
//
// A MIDI probability gate. Each note-on passes with the set probability; a
// note-off passes if and only if its note-on did, so a dropped note never
// leaves anything downstream sustaining. Everything that is not a note passes
// through untouched.
//
// What this plugin exists to exercise is contract section 8: a second plugin
// answering state requests, beside Ferrite. The state is the xorshift32
// generator as an unsigned integer, which advances with every gated note and
// is knowable no other way: two instances with identical parameters diverge
// after different histories, and restoring a saved state re-converges them.
// Parameters are not state, so this lives in the state channel rather than in
// a port (contract 8.2).
//
// process() allocates nothing: the event queue, the passed-note flags and the
// outgoing batch are allocated in the constructor, and a full queue drops and
// reports rather than growing (messaging.md 1.4).

const QUEUE_CAPACITY = 256
const RENDER_QUANTUM = 128
const NOTE_ON = 0x90
const NOTE_OFF = 0x80

/**
 * The length of a MIDI message from its status byte. The queue keeps three
 * bytes for every message, and a program change sent on as three bytes is not
 * a program change.
 */
function midiLength (status) {
  const kind = status & 0xf0
  if (kind === 0xc0 || kind === 0xd0) return 2
  if (status === 0xf1 || status === 0xf3) return 2
  if (status >= 0xf4) return 1
  return 3
}

// Outgoing MIDI, docs/messaging.md section 1.4. One message, made once and
// posted again on each quantum that has events: rows of [frame, packed bytes],
// packed = size * 2^24 + status * 2^16 + data1 * 2^8 + data2. Filling it
// creates nothing, so it is safe in process(); posting copies the rows. A full
// outbox drops the event and reports the count in a dropped message; it never
// grows. src/engine/OutgoingEvents.js is the host's side of this layout.
const OUTBOX_CAPACITY = 256

class Outbox {
  constructor (port) {
    this.port = port
    this.message = { type: 'events', count: 0, rows: new Float64Array(OUTBOX_CAPACITY * 2) }
    this.dropped = { type: 'dropped', count: 0, since: 0 }
  }

  push (frame, size, status, data1 = 0, data2 = 0) {
    // Bytes past the message's length are zero, so a row has one reading.
    if (size < 3) data2 = 0
    if (size < 2) data1 = 0
    const message = this.message
    if (message.count >= OUTBOX_CAPACITY) {
      if (this.dropped.count === 0) this.dropped.since = frame
      this.dropped.count++
      return
    }
    const row = message.count * 2
    message.rows[row] = frame
    message.rows[row + 1] = size * 16777216 + status * 65536 + data1 * 256 + data2
    message.count++
  }

  flush () {
    if (this.message.count > 0) {
      this.port.postMessage(this.message)
      this.message.count = 0
    }
    if (this.dropped.count > 0) {
      this.port.postMessage(this.dropped)
      this.dropped.count = 0
    }
  }
}

class DiceProcessor extends AudioWorkletProcessor {
  /** The shipped seed default, read from the descriptor that declares it
   * rather than repeated here: a second copy is how a default drifts. */
  static seedDefault () {
    const found = (DiceProcessor.parameterDescriptors ?? []).find(d => d.name === 'seed')
    const value = Math.floor(found?.defaultValue ?? 1)
    return value >= 1 ? value : 1
  }

  static get parameterDescriptors () {
    return [
      { name: 'probability', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'seed', defaultValue: 1, minValue: 1, maxValue: 9999, automationRate: 'k-rate' },
      { name: 'reseed', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' }
    ]
  }

  constructor (options) {
    super(options)
    this.outbox = new Outbox(this.port)
    this.ready = false
    // Seeded from the shipped default up front, so there is no observable
    // unseeded state: the first stateRequest already reports the generator
    // a fresh load plays, and a changed seed port applies only through
    // reseed, never implicitly on the first quantum.
    this.rng = DiceProcessor.seedDefault()
    this.reseedWasHigh = false
    this.queueFrames = new Float64Array(QUEUE_CAPACITY)
    this.queueBytes = new Uint8Array(QUEUE_CAPACITY * 3)
    this.queueCount = 0
    this.dropped = 0
    // Whether each channel and pitch is currently held through the gate.
    this.passed = new Uint8Array(16 * 128)
    this.port.onmessage = event => this.handle(event.data)
  }

  handle (message) {
    if (message?.type === 'init') return this.onInit(message)
    if (!this.ready) return
    if (message?.type === 'events') this.enqueue(message.events)
    else if (message?.type === 'stateRequest') {
      this.port.postMessage({ type: 'state', token: message.token, state: { rng: this.rng } })
    }
  }

  onInit (message) {
    const saved = message.state?.rng
    if (saved !== undefined && saved !== null) {
      // A save from an incompatible version restores as the shipped default,
      // not as a broken generator: reported, then ignored. Zero is refused
      // the same way: the generator never produces zero from a nonzero
      // state (xorshift32 is a permutation), so zero on the wire is not a
      // usable seed.
      if (!Number.isInteger(saved) || saved < 1 || saved > 0xffffffff) {
        this.port.postMessage({
          type: 'error', phase: 'state', fatal: false,
          message: `saved generator state is not a usable seed: ${JSON.stringify(saved)}`
        })
      } else {
        this.rng = saved
      }
    }
    this.ready = true
    this.port.postMessage({ type: 'ready', latencyFrames: 0, tailFrames: null })
  }

  /** One xorshift32 step, kept unsigned throughout. */
  draw () {
    let x = this.rng >>> 0
    x ^= (x << 13) >>> 0
    x ^= x >>> 17
    x ^= (x << 5) >>> 0
    this.rng = x >>> 0
    return this.rng / 0x100000000
  }

  enqueue (events) {
    if (!events?.length) return
    let dropped = 0
    for (const event of events) {
      if (this.queueCount >= QUEUE_CAPACITY) { dropped += 1; continue }
      const slot = this.queueCount
      this.queueFrames[slot] = event.frame
      const bytes = event.bytes
      this.queueBytes[slot * 3] = bytes[0] ?? 0
      this.queueBytes[slot * 3 + 1] = bytes[1] ?? 0
      this.queueBytes[slot * 3 + 2] = bytes[2] ?? 0
      this.queueCount += 1
    }
    if (dropped > 0) {
      this.dropped += dropped
      this.port.postMessage({ type: 'dropped', count: dropped, since: currentFrame })
    }
  }

  gate (status, data1, data2) {
    const kind = status & 0xf0
    const channel = status & 0x0f
    const slot = channel * 128 + (data1 & 0x7f)
    if (kind === NOTE_ON && data2 > 0) {
      if (this.draw() < this.probability) {
        this.passed[slot] = 1
        return true
      }
      return false
    }
    if (kind === NOTE_OFF || (kind === NOTE_ON && data2 === 0)) {
      if (this.passed[slot] === 1) {
        this.passed[slot] = 0
        return true
      }
      return false
    }
    return true
  }

  process (inputs, outputs, parameters) {
    // This plugin has no audio output, so a real AudioWorkletNode passes `outputs` empty: a MIDI
    // processor that returned early on a missing output would never run. The block is a render
    // quantum however many outputs there are.
    if (!this.ready) return true

    const probability = parameters.probability[0]
    const seed = Math.max(1, Math.floor(parameters.seed[0]))
    const reseedHigh = parameters.reseed[0] >= 0.5
    // A rising edge, in the style of DrumGen's triggers: a level would
    // re-seed on every restore carrying reseed 1 and destroy the state it
    // arrived with. The seed port applies only here, never implicitly: the
    // constructor already holds the shipped default.
    if (reseedHigh && !this.reseedWasHigh) this.rng = seed
    this.reseedWasHigh = reseedHigh
    this.probability = Math.min(1, Math.max(0, probability))

    const blockEnd = currentFrame + RENDER_QUANTUM
    const out = this.outbox
    let kept = 0
    for (let i = 0; i < this.queueCount; i++) {
      if (this.queueFrames[i] < blockEnd) {
        const status = this.queueBytes[i * 3]
        const data1 = this.queueBytes[i * 3 + 1]
        const data2 = this.queueBytes[i * 3 + 2]
        if (this.gate(status, data1, data2)) {
          out.push(this.queueFrames[i], midiLength(status), status, data1, data2)
        }
        continue
      }
      this.queueFrames[kept] = this.queueFrames[i]
      this.queueBytes[kept * 3] = this.queueBytes[i * 3]
      this.queueBytes[kept * 3 + 1] = this.queueBytes[i * 3 + 1]
      this.queueBytes[kept * 3 + 2] = this.queueBytes[i * 3 + 2]
      kept += 1
    }
    this.queueCount = kept
    // The gate delays nothing, so passed events keep their frame.
    out.flush()

    return true
  }
}

registerProcessor('dice', DiceProcessor)
