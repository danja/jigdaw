// src/engine/Metering.js
//
// Live levels of the tracks and the master, measured in the audio thread (meter-processor.js) and kept here for the last
// half minute. The Mixer's meters and the agents' `levels_read` read the same figures, so a person and an agent cannot be
// told different things about the same moment. It goes on in a background tab, where animation frames do not.
//
// A track is taken after its fader and pan, and the master after its own level: what is heard. A bus is a track.
import { MASTER_TRACK } from '../model/ArrangementOps.js'
import { levelsOf, loudnessOf } from './AudioAnalysis.js'

/** The fields of one report, in the order meter-processor.js writes them. */
export const REPORT = Object.freeze({
  start: 0, frames: 1, peakLeft: 2, peakRight: 3, sumLeft: 4, sumRight: 5, sumProduct: 6, fullScale: 7, nonFinite: 8,
  // The master only, and since the last reset rather than for this report.
  loudFrames: 9, momentary: 10, shortTerm: 11, integrated: 12, truePeak: 13
})
const FIELDS = Object.keys(REPORT).length
const QUANTUM = 128
/** How often a level is reported, which is as often as a moving meter needs. */
const REPORTS_PER_SECOND = 30
/** How far back a reading can go. */
export const HISTORY_SECONDS = 30
const BUFFERS = 4

export class Metering {
  #context
  #engine
  #processorUrl
  #WorkletNode
  #mixer
  #quanta
  #capacity
  #sink = null
  #channels = new Map()
  #waiting = []

  /**
   * `mixer` true measures every track, and the loudness of the master. False measures the master's level alone, for a page that
   * shows and offers nothing else.
   */
  constructor ({ context, engine, processorUrl, mixer, WorkletNode = globalThis.AudioWorkletNode }) {
    if (!context || !engine || !processorUrl) throw new Error('Metering needs a context, an engine and a processor URL')
    if (typeof mixer !== 'boolean') throw new Error('Metering needs to be told whether there is a mixer to measure for')
    this.#context = context
    this.#engine = engine
    this.#processorUrl = processorUrl
    this.#mixer = mixer
    this.#WorkletNode = WorkletNode
    this.#quanta = Math.round(context.sampleRate / REPORTS_PER_SECOND / QUANTUM)
    this.#capacity = Math.ceil(HISTORY_SECONDS * context.sampleRate / (this.#quanta * QUANTUM))
  }

  get ready () { return this.#sink !== null }

  async start () {
    await this.#context.audioWorklet.addModule(this.#processorUrl)
    // Kept pulled and silent: a node that leads nowhere is not run.
    const sink = this.#context.createGain()
    sink.gain.value = 0
    sink.connect(this.#context.destination)
    this.#sink = sink
    this.#engine.watchTracks(() => this.#sync())
    this.#sync()
  }

  /**
   * Measure the tracks there are now. Told by the node a track sounds through and not by its id: a project opened after
   * another numbers its tracks the same, and a meter left on the old strip would read silence for ever.
   */
  #sync () {
    const taps = new Map([[MASTER_TRACK, this.#engine.master]])
    if (this.#mixer) for (const id of this.#engine.trackIds()) taps.set(id, this.#engine.trackTap(id))
    for (const [id, channel] of this.#channels) if (taps.get(id) !== channel.tap) this.#close(id, channel)
    for (const [id, tap] of taps) if (!this.#channels.has(id)) this.#open(id, tap)
  }

  #open (id, tap) {
    const node = new this.#WorkletNode(this.#context, 'jigdaw-meter', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 2,
      channelCountMode: 'explicit',
      channelInterpretation: 'speakers',
      processorOptions: { quanta: this.#quanta, loudness: this.#mixer && id === MASTER_TRACK }
    })
    const channel = { tap, node, count: 0, reports: new Float64Array(this.#capacity * FIELDS) }
    node.port.onmessage = ({ data }) => {
      if (!(data instanceof ArrayBuffer)) return
      channel.reports.set(new Float64Array(data), (channel.count % this.#capacity) * FIELDS)
      channel.count += 1
      node.port.postMessage(data, [data])
      if (id === MASTER_TRACK) for (const done of this.#waiting.splice(0)) done()
    }
    for (let i = 0; i < BUFFERS; i++) {
      const buffer = new ArrayBuffer(FIELDS * Float64Array.BYTES_PER_ELEMENT)
      node.port.postMessage(buffer, [buffer])
    }
    node.connect(this.#sink)
    tap.connect(node)
    this.#channels.set(id, channel)
  }

  #close (id, { tap, node }) {
    // The strip may have been taken down already, and its connections with it.
    try { tap.disconnect(node) } catch { /* already gone */ }
    node.disconnect()
    node.port.postMessage({ type: 'stop' })
    node.port.onmessage = null
    this.#channels.delete(id)
  }

  /** Measure the master's loudness from here on: what is integrated, and the true peak held, begin again. */
  resetLoudness () { this.#channels.get(MASTER_TRACK)?.node.port.postMessage({ type: 'reset' }) }

  /** The master's loudness now, and over the `seconds` since the last reset. */
  loudness () {
    if (!this.#mixer) throw new Error('loudness is measured only where there is a mixer')
    const channel = this.#channels.get(MASTER_TRACK)
    const at = channel?.count > 0 ? ((channel.count - 1) % this.#capacity) * FIELDS : null
    const field = (name, none) => at === null ? none : channel.reports[at + REPORT[name]]
    return {
      seconds: field('loudFrames', 0) / this.#context.sampleRate,
      ...loudnessOf({
        momentaryLufs: field('momentary', -Infinity),
        shortTermLufs: field('shortTerm', -Infinity),
        integratedLufs: field('integrated', -Infinity)
      }, field('truePeak', 0))
    }
  }

  /** Resolves at the master's next report: a clock that a background tab does not slow down. */
  nextReport () { return new Promise(resolve => this.#waiting.push(resolve)) }

  /**
   * For a meter on the screen: a function giving the highest sample on each side since it was last called, as
   * `{ left, right }`, or null when nothing has been reported since. Each meter has its own, so two that show the same
   * signal do not take readings from one another.
   */
  reader (id) {
    let channel = null
    let seen = 0
    return () => {
      const now = this.#channels.get(id)
      if (!now) return null
      if (now !== channel) { channel = now; seen = now.count }
      if (seen === channel.count) return null
      let left = 0
      let right = 0
      for (let n = Math.max(seen, channel.count - this.#capacity); n < channel.count; n++) {
        const at = (n % this.#capacity) * FIELDS
        left = Math.max(left, channel.reports[at + REPORT.peakLeft])
        right = Math.max(right, channel.reports[at + REPORT.peakRight])
      }
      seen = channel.count
      return { left, right }
    }
  }

  /**
   * The levels of a track, or of the master, over the last `seconds`, and nothing from before `since` (a time on the
   * context's clock). `seconds` in the result is how much was measured, 0 where there is nothing yet. Levels are null for
   * silence, and for a signal holding a sample that is not a number, which `nonFinite` counts.
   */
  read (id, { seconds, since = 0 }) {
    if (!(seconds > 0 && seconds <= HISTORY_SECONDS)) throw new Error(`levels are read over up to ${HISTORY_SECONDS} seconds, not ${seconds}`)
    const { sampleRate } = this.#context
    const channel = this.#channels.get(id)
    const total = new Float64Array(FIELDS)
    if (channel?.count > 0) {
      const { reports, count } = channel
      const last = ((count - 1) % this.#capacity) * FIELDS
      const end = reports[last + REPORT.start] + reports[last + REPORT.frames]
      const from = Math.max(end - seconds * sampleRate, since * sampleRate)
      for (let n = count - 1; n >= Math.max(0, count - this.#capacity); n--) {
        const at = (n % this.#capacity) * FIELDS
        if (reports[at + REPORT.start] < from) break
        for (let f = REPORT.frames; f <= REPORT.nonFinite; f++) {
          const value = reports[at + f]
          total[f] = f === REPORT.peakLeft || f === REPORT.peakRight ? Math.max(total[f], value) : total[f] + value
        }
      }
    }
    const sums = Object.fromEntries(Object.entries(REPORT).map(([name, field]) => [name, total[field]]))
    return { seconds: sums.frames / sampleRate, ...levelsOf(sums) }
  }
}
