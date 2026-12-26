// web/foreign/wam-events.js
//
// Hears the notes a Web Audio Module plays and passes them to the host. A WAM's events go from its processor to others in its group,
// on the audio thread, and never to its node, so the host puts one of these in the group beside each WAM and joins the two.
//
// It is in the AudioWorklet and is not a Web Audio Module: it has the few names WamGroup asks for, and is never connected, so
// its process() is not called. It fills rows made beforehand and posts them, as docs/messaging.md section 1.4 says a processor does.
// tests/wam/WamEvents.test.js holds the rows to src/engine/OutgoingEvents.js.
const ROWS = 64
const ROW_WIDTH = 2

class WamEvents extends AudioWorkletProcessor {
  constructor ({ processorOptions: { groupId, instanceId } }) {
    super()
    this.groupId = groupId
    this.instanceId = instanceId
    this.message = { type: 'events', count: 0, rows: new Float64Array(ROWS * ROW_WIDTH) }
    const { webAudioModules } = globalThis
    webAudioModules.addWam(this)
    this.port.onmessage = () => { webAudioModules.removeWam(this); this.port.close() }
    this.port.postMessage({ type: 'ready' })
  }

  /** What WamGroup calls with what the WAM it is joined to plays. */
  scheduleEvents (...events) {
    const { message } = this
    message.count = 0
    for (const { type, time, data } of events) {
      if (type !== 'wam-midi') continue
      const { bytes } = data
      const at = message.count * ROW_WIDTH
      message.rows[at] = time ? Math.round(time * sampleRate) : currentFrame
      message.rows[at + 1] = bytes.length * 2 ** 24 + bytes[0] * 2 ** 16 + (bytes[1] ?? 0) * 2 ** 8 + (bytes[2] ?? 0)
      message.count += 1
      if (message.count === ROWS) { this.port.postMessage(message); message.count = 0 }
    }
    if (message.count > 0) this.port.postMessage(message)
  }

  process () { return true }
}

registerProcessor('jiggy-wam-events', WamEvents)
