// plugins/jigeqc/jigeqc-processor.js
//
// The HTML variant uses the same DSP path as the other members of the equalizer
// family. The host only swaps the interface component.
const PARAM_INDEX = Object.freeze({ enabled: 0, low_gain: 1, mid_gain: 2, high_gain: 3 })
const DB_TO_GAIN = value => 10 ** (value / 20)
// The profile declares two channels; this bounds the per-channel state.
const MAX_CHANNELS = 2

class JigeqcProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors () {
    return [
      { name: 'enabled', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'low_gain', defaultValue: 0, minValue: -18, maxValue: 18, automationRate: 'k-rate' },
      { name: 'mid_gain', defaultValue: 0, minValue: -18, maxValue: 18, automationRate: 'k-rate' },
      { name: 'high_gain', defaultValue: 0, minValue: -18, maxValue: 18, automationRate: 'k-rate' }
    ]
  }

  constructor (options) {
    super(options)
    // One filter state per channel. A single shared pair carried the left
    // channel's state into the right on every sample, leaking one into the other.
    this.lowState = new Float64Array(MAX_CHANNELS)
    this.highState = new Float64Array(MAX_CHANNELS)
    this.port.onmessage = event => {
      if (event.data?.type === 'ready') return
      if (event.data?.type === 'dispose') return
    }
    this.port.postMessage({ type: 'ready', latencyFrames: 0, tailFrames: null })
  }

  process (inputs, outputs, parameters) {
    const input = inputs[0]
    const output = outputs[0]
    const frames = output[0].length
    const enabled = this.readValue(parameters.enabled)
    const lowGain = this.readValue(parameters.low_gain)
    const midGain = this.readValue(parameters.mid_gain)
    const highGain = this.readValue(parameters.high_gain)

    // Once per quantum, not three pow() calls per sample.
    const lowLevel = DB_TO_GAIN(lowGain)
    const midLevel = DB_TO_GAIN(midGain)
    const highLevel = DB_TO_GAIN(highGain)
    const channels = Math.min(output.length, MAX_CHANNELS)

    for (let channel = 0; channel < channels; channel++) {
      // A disconnected input is an empty array: read it as silence without
      // allocating a buffer of zeros every quantum (contract sections 4.1, 4.2).
      const source = input?.[channel] ?? input?.[0] ?? null
      const target = output[channel]
      let lowState = this.lowState[channel]
      let highState = this.highState[channel]
      for (let i = 0; i < frames; i++) {
        const sample = source ? (source[i] ?? 0) : 0
        const low = lowState = lowState * 0.85 + sample * 0.15
        const high = highState = sample - lowState * 0.85 + highState * 0.15
        const mid = sample - low - high
        target[i] = enabled > 0
          ? (low * lowLevel) + (mid * midLevel) + (high * highLevel)
          : sample
      }
      this.lowState[channel] = lowState
      this.highState[channel] = highState
    }
    for (let channel = channels; channel < output.length; channel++) output[channel].fill(0)
    return true
  }

  readValue (values) {
    if (!values) return 0
    return values.length > 1 ? values[values.length - 1] : values[0]
  }
}

registerProcessor('jigeqc', JigeqcProcessor)
