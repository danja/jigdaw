// src/engine/meter-processor.js
//
// Measures one stereo signal: every sample, each side by itself. An AnalyserNode cannot do this, because it mixes
// its input to mono before anyone reads it, so a hard-panned signal reads 6 dB low and one side inverted reads as silence.
//
// Asked to, it measures loudness and true peak as well (Loudness.js), over all it has heard since the last reset.
//
// The real-time rules apply in full. The figures are gathered in fields and written, once an interval, into a buffer
// the main thread lent, which is transferred there and comes back by a later message. An interval that ends with no
// buffer to hand goes on instead, so a busy main thread gets one longer report and no sample goes unmeasured.
//
// The order of the fields in a report is REPORT in src/engine/Metering.js, and tests/engine/Metering.test.js runs this
// file through that one.

import { Loudness } from './Loudness.js'

const FRAMES = 128

class MeterProcessor extends AudioWorkletProcessor {
  constructor (options) {
    super(options)
    this.quanta = options.processorOptions.quanta
    this.loudness = options.processorOptions.loudness ? new Loudness(sampleRate) : null
    this.empty = []
    this.running = true
    this.start = -1
    this.clear()
    this.port.onmessage = event => this.handle(event.data)
  }

  handle (message) {
    if (message instanceof ArrayBuffer) this.empty.push(new Float64Array(message))
    else if (message?.type === 'stop') this.running = false
    else if (message?.type === 'reset') this.loudness?.reset()
    // Unknown types are ignored, messaging.md section 1.
  }

  clear () {
    this.counted = 0
    this.peakLeft = 0
    this.peakRight = 0
    this.sumLeft = 0
    this.sumRight = 0
    this.sumProduct = 0
    this.fullScale = 0
    this.nonFinite = 0
  }

  process (inputs) {
    if (!this.running) return false
    if (this.counted === 0) this.start = currentFrame
    const input = inputs[0]
    // No channels at all is a source that is not sounding, which is measured as the silence it is.
    if (input.length > 0) this.measure(input[0], input.length > 1 ? input[1] : input[0])
    if (this.loudness) this.weigh(input)
    this.counted += 1
    if (this.counted >= this.quanta && this.empty.length > 0) this.report(this.empty.pop())
    return true
  }

  weigh (input) {
    const sounding = input.length > 0
    const left = input[0]
    const right = input.length > 1 ? input[1] : left
    for (let i = 0; i < FRAMES; i++) this.loudness.process(sounding ? left[i] : 0, sounding ? right[i] : 0)
  }

  measure (left, right) {
    for (let i = 0; i < left.length; i++) {
      const l = left[i]
      const r = right[i]
      if (!Number.isFinite(l) || !Number.isFinite(r)) {
        if (!Number.isFinite(l)) this.nonFinite += 1
        else if (Math.abs(l) >= 1) this.fullScale += 1
        if (!Number.isFinite(r)) this.nonFinite += 1
        else if (Math.abs(r) >= 1) this.fullScale += 1
        continue
      }
      const absLeft = Math.abs(l)
      const absRight = Math.abs(r)
      if (absLeft > this.peakLeft) this.peakLeft = absLeft
      if (absRight > this.peakRight) this.peakRight = absRight
      if (absLeft >= 1) this.fullScale += 1
      if (absRight >= 1) this.fullScale += 1
      this.sumLeft += l * l
      this.sumRight += r * r
      this.sumProduct += l * r
    }
  }

  report (buffer) {
    buffer[0] = this.start
    buffer[1] = this.counted * FRAMES
    buffer[2] = this.peakLeft
    buffer[3] = this.peakRight
    buffer[4] = this.sumLeft
    buffer[5] = this.sumRight
    buffer[6] = this.sumProduct
    buffer[7] = this.fullScale
    buffer[8] = this.nonFinite
    if (this.loudness) {
      buffer[9] = this.loudness.frames
      buffer[10] = this.loudness.momentary
      buffer[11] = this.loudness.shortTerm
      buffer[12] = this.loudness.integrated()
      buffer[13] = this.loudness.truePeak
    }
    this.clear()
    this.port.postMessage(buffer.buffer, [buffer.buffer])
  }
}

registerProcessor('jigdaw-meter', MeterProcessor)
