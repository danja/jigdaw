// src/engine/render-echo-processor.js
//
// Answers a message, so that an offline render can wait until what was posted to its plugins before it has been delivered (RenderPace.js).
class RenderEcho extends AudioWorkletProcessor {
  constructor (options) {
    super(options)
    this.port.onmessage = ({ data }) => this.port.postMessage(data)
  }

  process () { return false }
}

registerProcessor('jigdaw-render-echo', RenderEcho)
