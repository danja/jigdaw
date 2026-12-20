// tests/testing/probe-processor.js
//
// A processor that records, per quantum it renders, the frame it started at and the value its one k-rate parameter
// had, for tests/testing/OfflineHost.test.js to read what a block of a real processor would have seen.
registerProcessor('probe', class extends AudioWorkletProcessor {
  static get parameterDescriptors () {
    return [{ name: 'reset', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' }]
  }

  constructor (options) {
    super(options)
    this.seen = []
    this.port.onmessage = () => this.port.postMessage({ seen: this.seen })
  }

  process (inputs, outputs, parameters) {
    this.seen.push([currentFrame, parameters.reset[0]])
    return true
  }
})
