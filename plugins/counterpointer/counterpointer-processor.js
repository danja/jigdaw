// plugins/counterpointer/counterpointer-processor.js
//
// The AudioWorklet processor for Counterpointer.
//
// A learned counter-melody with no audio: it fills the transport block the
// module reads, hands over incoming notes, and posts back the generated
// answer plus whatever input passes through. It is the same shape as the
// cadence processor, which is the other jig:Abi2 learned-cycle plugin with
// MIDI in both directions, and the same two rules apply. Every incoming
// event carries an absolute stream position and is applied in the quantum
// that contains it, compared by range and never by equality with a boundary.
// The queue is bounded, preallocated, and says how much it dropped.
//
// Outgoing events carry an absolute stream position too, worked out from the
// frame offset the module wrote. A frame offset is meaningless once its block
// has passed, so converting it here is not a convenience: sending it raw would
// give the host a number with no fixed meaning.
//
// The parameter list below is not a second definition. It is the same list
// as profile.json's ports, in the same order as the module's jig:paramIndex,
// and tests/host/counterpointer.test.js fails if the three disagree in a
// name, a range or a default.

const PARAM_INDEX = Object.freeze({
  key: 0, scale: 1, cycle_bars: 2, granularity: 3, follow: 4,
  counter: 5, short_random: 6, long_random: 7, density: 8,
  rhythm_follow: 9, syncopation: 10, consonance: 11, color: 12,
  embellish: 13, regularity: 14, register: 15, span: 16,
  gate: 17, velocity_follow: 18, pass_input: 19, output_channel: 20,
  freeze: 21, learn: 22, response_mode: 23
})

const QUEUE_CAPACITY = 512
const EVENT_BYTES = 8          // docs/module-abi.md fixes the record at 8 bytes
const TRANSPORT_BYTES = 64

// The transport valid bits, from the same place.
const VALID_BPM = 1
const VALID_BEAT = 2
const VALID_BBT = 4
const VALID_METER = 8
const VALID_SECONDS = 16

// Read once at load rather than in process(): Object.entries() returns a new
// array of new pairs on every call, and process() runs every render quantum.
// Contract section 4.1: process() creates no array, object, closure or string.
const PARAM_NAMES = Object.freeze(Object.keys(PARAM_INDEX))
const PARAM_INDICES = Object.freeze(PARAM_NAMES.map(name => PARAM_INDEX[name]))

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

class CounterpointerProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors () {
    return [
      { name: 'key', defaultValue: 0, minValue: 0, maxValue: 11, automationRate: 'k-rate' },
      { name: 'scale', defaultValue: 3, minValue: 0, maxValue: 23, automationRate: 'k-rate' },
      { name: 'cycle_bars', defaultValue: 2, minValue: 1, maxValue: 8, automationRate: 'k-rate' },
      { name: 'granularity', defaultValue: 0, minValue: 0, maxValue: 2, automationRate: 'k-rate' },
      { name: 'follow', defaultValue: 0.55, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'counter', defaultValue: 0.55, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'short_random', defaultValue: 0.15, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'long_random', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'density', defaultValue: 0.78, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'rhythm_follow', defaultValue: 0.65, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'syncopation', defaultValue: 0.25, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'consonance', defaultValue: 0.75, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'color', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'embellish', defaultValue: 0.25, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'regularity', defaultValue: 0.65, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'register', defaultValue: 1, minValue: 0, maxValue: 2, automationRate: 'k-rate' },
      { name: 'span', defaultValue: 0.55, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'gate', defaultValue: 0.72, minValue: 0.10, maxValue: 1, automationRate: 'k-rate' },
      { name: 'velocity_follow', defaultValue: 0.65, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'pass_input', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'output_channel', defaultValue: 0, minValue: 0, maxValue: 16, automationRate: 'k-rate' },
      { name: 'freeze', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'learn', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'response_mode', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' }
    ]
  }

  constructor (options) {
    super(options)
    this.outbox = new Outbox(this.port)
    this.ready = false
    this.exports = null
    this.lastValues = new Float32Array(Object.keys(PARAM_INDEX).length).fill(NaN)

    this.queueFrames = new Float64Array(QUEUE_CAPACITY)
    this.queueBytes = new Uint8Array(QUEUE_CAPACITY * 3)
    this.queueCount = 0

    this.transport = null
    this.port.onmessage = event => this.handle(event.data)
  }

  /** Taken out for good. A browser page has room for few WebAssembly memories, so nothing here may keep this one. */
  release () {
    this.ready = false
    this.exports = null
    this.midiIn = null
    this.midiOut = null
    this.transportView = null
  }

  handle (message) {
    switch (message?.type) {
      case 'init': return this.init(message)
      case 'events': return this.enqueue(message.events)
      case 'transport': this.transport = message; return
      case 'dispose': this.release(); return
      default:
        // Unknown types are ignored so a newer host and an older plugin
        // interoperate as far as they are able. messaging.md.
    }
  }

  init (message) {
    try {
      if (!message.module) throw new Error('init carried no WebAssembly bytes')
      // Compiled here, synchronously: a compiled Module cannot be posted into a
      // worklet at all, it is silently never delivered. Contract section 3.3.
      const compiled = new WebAssembly.Module(message.module)
      const instance = new WebAssembly.Instance(compiled, {})
      const exports = instance.exports

      for (const name of ['jig_init', 'jig_process', 'jig_set_param', 'jig_max_frames',
        'jig_midi_in_ptr', 'jig_midi_in_capacity', 'jig_midi_in',
        'jig_midi_out_ptr', 'jig_midi_out_capacity', 'jig_midi_out_count',
        'jig_transport_ptr', 'memory']) {
        if (!(name in exports)) throw new Error(`the module does not export ${name}`)
      }

      exports.jig_init(message.sampleRate ?? sampleRate)

      // Taken once. The ABI forbids growing memory after jig_init precisely so
      // these can be held, and a view over a grown memory is zero length.
      this.inCapacity = exports.jig_midi_in_capacity()
      this.outCapacity = exports.jig_midi_out_capacity()
      this.midiIn = new DataView(exports.memory.buffer, exports.jig_midi_in_ptr(),
        this.inCapacity * EVENT_BYTES)
      this.midiOut = new DataView(exports.memory.buffer, exports.jig_midi_out_ptr(),
        this.outCapacity * EVENT_BYTES)
      this.transportView = new DataView(exports.memory.buffer, exports.jig_transport_ptr(),
        TRANSPORT_BYTES)

      this.exports = exports
      this.maxFrames = exports.jig_max_frames()
      this.ready = true
      this.port.postMessage({ type: 'ready', latencyFrames: 0, tailFrames: null })
    } catch (error) {
      this.port.postMessage({
        type: 'error', phase: 'instantiate', fatal: true, message: String(error?.message ?? error)
      })
    }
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
    if (dropped > 0) this.port.postMessage({ type: 'dropped', count: dropped, since: currentFrame })
  }

  /** Hand the module every event due in this quantum, in the ABI's layout. */
  deliverDue (blockStart, blockEnd) {
    let written = 0
    let kept = 0
    for (let i = 0; i < this.queueCount; i++) {
      const at = this.queueFrames[i]
      if (at < blockEnd) {
        if (written < this.inCapacity) {
          // An event whose frame has already passed is applied now rather than
          // dropped: moving it is better than losing it. messaging.md 1.4.
          const offset = Math.max(0, Math.min(blockEnd - blockStart - 1, at - blockStart))
          const base = written * EVENT_BYTES
          this.midiIn.setUint32(base, offset, true)
          this.midiIn.setUint8(base + 4, 3)
          this.midiIn.setUint8(base + 5, this.queueBytes[i * 3])
          this.midiIn.setUint8(base + 6, this.queueBytes[i * 3 + 1])
          this.midiIn.setUint8(base + 7, this.queueBytes[i * 3 + 2])
          written += 1
        }
        continue
      }
      this.queueFrames[kept] = at
      this.queueBytes[kept * 3] = this.queueBytes[i * 3]
      this.queueBytes[kept * 3 + 1] = this.queueBytes[i * 3 + 1]
      this.queueBytes[kept * 3 + 2] = this.queueBytes[i * 3 + 2]
      kept += 1
    }
    this.queueCount = kept
    this.exports.jig_midi_in(written)
  }

  /**
   * Fill the transport block.
   *
   * Every field is flagged rather than merely written. A host that has a tempo
   * and no bar, beat and tick is ordinary, and a plugin that reads bar 1 beat 1
   * from a host that never filled them in restarts its pattern every block.
   */
  writeTransport () {
    const view = this.transportView
    const t = this.transport
    let valid = 0

    view.setUint32(0, t?.playing ? 1 : 0, true)

    if (t) {
      if (typeof t.tempo === 'number') { view.setFloat64(8, t.tempo, true); valid |= VALID_BPM }
      if (typeof t.beat === 'number') {
        view.setFloat64(16, t.beat, true)
        const perBar = t.timeSignature?.beatsPerBar ?? 4
        const bars = Math.floor(t.beat / perBar)
        view.setFloat64(24, bars * perBar, true)
        valid |= VALID_BEAT
        view.setInt32(32, bars + 1, true)
        view.setInt32(36, Math.floor(t.beat - bars * perBar) + 1, true)
        view.setUint32(4, 960, true)
        view.setInt32(40, Math.floor((t.beat % 1) * 960), true)
        valid |= VALID_BBT
      }
      // An object with named fields, which is what Transport.messageAt sends.
      // Reading it as a pair would silently give a meter of undefined, and the
      // bar numbering that depends on it would be wrong rather than absent.
      if (typeof t.timeSignature?.beatsPerBar === 'number') {
        view.setInt32(44, t.timeSignature.beatsPerBar, true)
        view.setInt32(48, t.timeSignature.beatUnit ?? 4, true)
        valid |= VALID_METER
      }
      if (typeof t.frame === 'number') {
        view.setFloat64(56, t.frame / sampleRate, true)
        valid |= VALID_SECONDS
      }
    }
    view.setUint32(52, valid, true)
  }

  /** Take what the module emitted and post it, on the stream clock. */
  collect (blockStart) {
    const produced = Math.min(this.exports.jig_midi_out_count(), this.outCapacity)
    if (produced === 0) return
    const out = this.outbox
    for (let i = 0; i < produced; i++) {
      const base = i * EVENT_BYTES
      const size = this.midiOut.getUint8(base + 4)
      if (size < 1 || size > 3) continue   // the ABI says ignore
      out.push(blockStart + this.midiOut.getUint32(base, true), size,
        this.midiOut.getUint8(base + 5), this.midiOut.getUint8(base + 6), this.midiOut.getUint8(base + 7))
    }
    out.flush()
  }

  process (inputs, outputs, parameters) {
    if (!this.ready) return true

    // A quantum is 128 frames whether or not this plugin writes any of them. It
    // has no audio output, so the block length comes from the render quantum
    // rather than from a buffer that is not there.
    const frames = Math.min(outputs[0]?.[0]?.length ?? 128, this.maxFrames)
    const blockStart = currentFrame

    this.deliverDue(blockStart, blockStart + frames)

    for (let paramSlot = 0; paramSlot < PARAM_NAMES.length; paramSlot++) {
      const name = PARAM_NAMES[paramSlot]
      const index = PARAM_INDICES[paramSlot]
      const values = parameters[name]
      if (!values) continue
      const value = values.length === 1 ? values[0] : values[values.length - 1]
      if (value !== this.lastValues[index]) {
        this.exports.jig_set_param(index, value)
        this.lastValues[index] = value
      }
    }

    this.writeTransport()
    this.exports.jig_process(frames)
    this.collect(blockStart)

    // A learned processor keeps running: the transport may start at any time.
    return true
  }
}

registerProcessor('counterpointer', CounterpointerProcessor)
