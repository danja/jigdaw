// src/engine/render-brake-processor.js
//
// Holds an offline render back while the page schedules what comes next, in a browser that cannot suspend one (Firefox, 2026).
// It says how far the render has got, and the page answers once it has scheduled that far. A render too far ahead of the answer
// waits a little in each quantum. Messages are only delivered between quanta, so it can slow the render and never stop it:
// the wait grows with the distance, and a render that still outruns what was scheduled says so, since it has lost notes.
//
// This waits inside process(), which nothing heard live may do. It is only ever put in an offline context, where nobody is listening.

const SHORTEST_WAIT_MS = 1
const LONGEST_WAIT_MS = 60

class RenderBrake extends AudioWorkletProcessor {
  constructor ({ processorOptions: { every, slack, limit } }) {
    super()
    // In frames: how often to say where the render is, how far past the last answer it may run freely, and how far was scheduled.
    this.every = every
    this.slack = slack
    this.limit = limit
    this.next = every
    this.answered = 0
    this.lost = false
    this.released = false
    this.port.onmessage = ({ data }) => {
      if (data === 'release') this.released = true
      else this.answered = Math.max(this.answered, data)
    }
  }

  process () {
    if (this.released) return false
    if (currentFrame >= this.next) {
      this.port.postMessage(currentFrame)
      this.next = currentFrame + this.every
    }
    const ahead = currentFrame - this.answered
    if (ahead >= this.limit && !this.lost) {
      this.lost = true
      this.port.postMessage('lost')
    }
    if (ahead > this.slack) {
      const share = Math.min(1, (ahead - this.slack) / (this.limit - this.slack))
      const until = Date.now() + SHORTEST_WAIT_MS + share * (LONGEST_WAIT_MS - SHORTEST_WAIT_MS)
      while (Date.now() < until);
    }
    return true
  }
}

registerProcessor('jigdaw-render-brake', RenderBrake)
