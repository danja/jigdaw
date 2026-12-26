// src/testing/OfflineHost.js
//
// A minimal Web Audio stand-in that really runs a processor.
//
// This is not a mock of the loader's collaborators: the loader, the profile
// reader, the validator, the integrity check, the wasm compile and the plugin's
// own processor and DSP all run for real. Only the parts node does not have,
// the AudioContext and AudioWorkletNode, are supplied here, and they are
// supplied by actually evaluating the processor module and calling its
// process() with buffers.
//
// AGENTS.md prefers deterministic offline audio tests over device-based ones,
// and this is what makes one possible: a render is reproducible, a live context
// is not.
import { readFile } from 'node:fs/promises'
import { readdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const QUANTUM = 128

// The registry of the context whose node is currently rendering. A real
// worklet exposes one currentFrame per global scope; here every context
// carries its own registry, and binding the global to whichever addModule
// ran last silently delivered every other context's events against the
// wrong clock. Found as two dice restores diverging: the original node's
// second play read the resumed context's frame, so nothing was ever due.
let activeRegistry = null
// Counts the modules loaded, since two can be loaded within one millisecond.
let loads = 0

/** A fetch that serves a directory, so the real loader does real fetching. */
export function directoryFetch (roots) {
  return async (url) => {
    for (const [prefix, dir] of Object.entries(roots)) {
      if (!url.startsWith(prefix)) continue
      const rest = url.slice(prefix.length) || 'profile.ttl'
      const path = resolve(dir, rest === '' ? 'profile.ttl' : rest)
      try {
        const body = await readFile(path)
        return {
          ok: true,
          status: 200,
          text: async () => body.toString('utf8'),
          json: async () => JSON.parse(body.toString('utf8')),
          arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)
        }
      } catch {
        return { ok: false, status: 404 }
      }
    }
    throw new TypeError('Failed to fetch')
  }
}

/**
 * Every plugin under `pluginsDir`, served as if at `<origin>plugins/<name>/`,
 * for a test that loads a project naming several of them. Returns the two
 * PluginLoader options that differ from a single-plugin test: a `fetch`, and a
 * `processorUrl` mapping each verified processor back to the file it came
 * from, because node cannot import a blob URL.
 */
export function sitePlugins (origin, pluginsDir) {
  const prefix = new URL('plugins/', origin).href
  const roots = Object.fromEntries(readdirSync(pluginsDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => [`${prefix}${entry.name}/`, join(pluginsDir, entry.name)]))
  return {
    fetch: directoryFetch(roots),
    processorUrl: async (_bytes, url) => {
      if (!url.startsWith(prefix)) throw new Error(`not a plugin on this site: ${url}`)
      return pathToFileURL(join(pluginsDir, url.slice(prefix.length))).href
    }
  }
}

/**
 * A k-rate AudioParam: a timeline of scheduled values, read once at the start of each render quantum. A value scheduled
 * at time t is in effect from the first quantum that starts at or after t, which is what Chrome does (measured
 * 2026-12-19: a value set for one quantum's length from a quantum boundary was read in that quantum and no other).
 * It used to apply every value at once, whatever its time, so a trigger's press (contract section 5.6) and any
 * scheduled change looked right offline however they were timed. It refuses what the real one refuses.
 */
class OfflineParam {
  #context
  #events = []
  #current

  constructor (value, context) {
    this.#context = context
    this.#current = value
    this.values = new Float32Array(1)
  }

  /** The value most recently read by a quantum, as the real getter reports the value last computed. */
  get value () { return this.#current }

  /**
   * As the real setter: setValueAtTime at the context's current time, and the getter reads the new value at once. Only the
   * setter does that; after setValueAtTime the getter reads the old value until a quantum renders (measured in Chrome).
   */
  set value (value) {
    this.setValueAtTime(value, this.#context.currentTime)
    this.#current = value
  }

  setValueAtTime (value, time) {
    if (!Number.isFinite(value)) throw new TypeError(`setValueAtTime: the value ${value} is not a finite number`)
    if (!Number.isFinite(time) || time < 0) throw new RangeError(`setValueAtTime: the time ${time} is not a finite non-negative number`)
    // After any event at the same time, so the later call wins, as it does on a real AudioParam.
    const at = this.#events.findIndex(e => e.time > time)
    this.#events.splice(at === -1 ? this.#events.length : at, 0, { value, time })
    return this
  }

  /** What a quantum starting at `time` would read, without reading it: for a test asking what was scheduled. */
  valueAt (time) {
    let value = this.#current
    for (const e of this.#events) { if (e.time > time) break; value = e.value }
    return value
  }

  /** The value a quantum starting at `time` reads: the last event at or before it. */
  readAt (time) {
    while (this.#events.length > 0 && this.#events[0].time <= time) this.#current = this.#events.shift().value
    return this.#current
  }
}

class OfflinePort {
  constructor () {
    this.onmessage = null
    this.peer = null
    // What travelled, as the receiver got it: a copy taken at the moment of
    // posting. Recorded so a test can assert what did NOT travel as a message,
    // which is how messaging.md 1.5 is checked: a parameter must reach the
    // processor as an AudioParam and never as a post.
    this.posted = []
    // The objects as the sender passed them, for a test that a sender reuses
    // one preallocated message rather than building one per quantum.
    this.sent = []
  }

  /** A closed port sends nothing, and a real one says nothing about it. */
  close () { this.closed = true }

  postMessage (message, transfer = []) {
    if (this.closed) return
    this.sent.push(message)

    // A real AudioWorklet port silently drops a message carrying a
    // WebAssembly.Module: it is serializable only within an agent cluster and
    // a worklet is outside the page's. The fake used to pass one through
    // happily, which is why a contract requiring exactly that passed every
    // test here and failed on the first page load. Measured in Chrome,
    // 2026-09-17.
    if (message && typeof message === 'object') {
      for (const value of Object.values(message)) {
        if (value instanceof WebAssembly.Module) { this.posted.push(message); return }
      }
    }
    void transfer
    // Copied now, as a real port's structured clone is, not read later by
    // reference. The fake used to hand over the sender's own object a
    // microtask later, so a processor that reuses its message (messaging.md
    // section 1.4) had it reset before the receiver looked, and a sender that
    // mutated a message after posting it passed here and not in a browser.
    const copy = structuredClone(message)
    this.posted.push(copy)
    // Delivered asynchronously, as a real MessagePort would, so nothing can
    // accidentally depend on synchronous delivery.
    queueMicrotask(() => this.peer?.onmessage?.({ data: copy }))
  }
}

/**
 * A node that owns a real processor instance.
 *
 * The processor module is evaluated with AudioWorkletProcessor and
 * registerProcessor supplied, which is what an AudioWorkletGlobalScope does.
 */
export class OfflineWorkletNode {
  constructor (context, name, options = {}) {
    const registered = context.registry.get(name)
    if (!registered) throw new Error(`Unknown processor "${name}"`)

    this.context = context
    this.name = name
    this.options = options
    // As a real AudioWorkletNode reports them: the engine reads both to decide what can be connected to
    // what, and a node with no input cannot be the target of one.
    this.numberOfInputs = options.numberOfInputs ?? 1
    this.numberOfOutputs = options.numberOfOutputs ?? 1
    this.channels = (options.outputChannelCount ?? [2])[0]

    const hostSide = new OfflinePort()
    const processorSide = new OfflinePort()
    hostSide.peer = processorSide
    processorSide.peer = hostSide
    this.port = hostSide

    this.parameters = new Map()
    for (const descriptor of registered.parameterDescriptors ?? []) {
      this.parameters.set(descriptor.name, new OfflineParam(descriptor.defaultValue, context))
    }

    // The scope a processor runs in always has its rate, so a constructor may read it as well as the module may.
    const outside = globalThis.sampleRate
    globalThis.sampleRate = context.sampleRate
    try {
      this.processor = new registered.ctor({ ...options, port: processorSide })
    } finally { globalThis.sampleRate = outside }
    this.connections = []
    // On the context's clock, which every node in a real context shares: a node made after others have rendered starts
    // where they are, not at frame 0, or a value scheduled for now would lie in its future.
    this.frame = Math.round(context.currentTime * context.sampleRate)
    // As a real AudioWorkletNode does it: no output means an empty `outputs`, not one silent
    // output, so a processor that reads outputs[0] without looking gets undefined here as it
    // does in a browser. A plugin that did was silent in Chrome for weeks while every test passed.
    this.outputs = this.numberOfOutputs === 0
      ? []
      : [Array.from({ length: this.channels }, () => new Float32Array(QUANTUM))]
    // How many channels a processor is given is the input's own affair: a real node mixes what arrives to `channelCount`
    // when that is explicit, whatever the output has. Otherwise the signal's, taken here as the output's.
    this.inputChannels = options.channelCountMode === 'explicit' ? options.channelCount : this.channels
    this.inputs = [Array.from({ length: this.inputChannels }, () => new Float32Array(QUANTUM))]
  }

  connect (destination, output = 0, input = 0) {
    this.connections.push({ destination, output, input })
    return destination
  }

  disconnect (destination) { this.connections = destination === undefined ? [] : this.connections.filter(c => c.destination !== destination); return this }

  /** Run one render quantum. Returns the output channels. */
  render (inputChannels = null) {
    // Advance the worklet clock, so a processor sees the same frame a real one
    // would and events land in the quantum that contains them. Scoped to this
    // node's registry first: process() below is synchronous, so the global
    // cannot observe another context mid-quantum.
    activeRegistry = this.context.registry
    this.context.registry.currentFrame = this.frame
    for (let c = 0; c < this.inputChannels; c++) {
      if (inputChannels) this.inputs[0][c].set(inputChannels[Math.min(c, inputChannels.length - 1)])
      else this.inputs[0][c].fill(0)
    }
    const parameters = {}
    // Both times are a frame count over the rate, as a host scheduling by frames writes them, so they compare exactly.
    const start = this.frame / this.context.sampleRate
    for (const [name, param] of this.parameters) {
      param.values[0] = param.readAt(start)
      parameters[name] = param.values
    }
    this.processor.process(this.inputs, this.outputs, parameters)
    this.frame += QUANTUM
    this.context.rendered(this.frame)
    return this.outputs[0] ?? []
  }
}

export class OfflineContext {
  #renderedFrames

  /** The start of the next quantum to render, as a real context's clock reads between quanta. It used to stay at 0. */
  get currentTime () { return this.#renderedFrames / this.sampleRate }

  /** Called by a node that has rendered up to `frame`: the clock is the furthest any node has reached. */
  rendered (frame) { if (frame > this.#renderedFrames) this.#renderedFrames = frame }

  constructor ({ sampleRate = 48000 } = {}) {
    this.sampleRate = sampleRate
    this.#renderedFrames = 0
    this.registry = new Map()
    this.registry.currentFrame = 0
    this.destination = { connect () {}, disconnect () {}, incoming: [] }
    // Enough of a GainNode for the engine's master to exist offline. Without it
    // the engine falls back to the destination and the path every sink takes to
    // the speakers is never exercised by a test that runs real plugins.
    this.gains = []
    this.createGain = () => {
      const gain = {
        // An AudioParam's scheduling method, which the track strips set their
        // level through. The value is applied at once: offline time does not
        // advance between setting a level and rendering.
        gain: { value: 1, setValueAtTime (value) { this.value = value; return this } },
        connections: [],
        incoming: [],
        connect (destination, output = 0, input = 0) {
          this.connections.push({ destination, output, input })
          if (destination && Array.isArray(destination.incoming)) destination.incoming.push(this)
          return destination
        },
        disconnect (destination) { this.connections = destination === undefined ? [] : this.connections.filter(c => c.destination !== destination); return this }
      }
      this.gains.push(gain)
      return gain
    }
    // Enough of a DelayNode for latency compensation to be exercised offline.
    this.delays = []
    this.createDelay = max => {
      const delay = {
        maxDelayTime: max,
        // Scheduled changes are recorded, never applied: offline renders do
        // not route audio through delay nodes at all (they only record
        // connections for a test to inspect), so there is nothing to apply
        // them to. The schedule is the assertion.
        delayTime: { value: 0, scheduled: [], setValueAtTime (value, time) { this.scheduled.push({ value, time }) } },
        connections: [],
        connect (destination, output = 0, input = 0) { this.connections.push({ destination, output, input }); return destination },
        disconnect (destination) { this.connections = destination === undefined ? [] : this.connections.filter(c => c.destination !== destination); return this }
      }
      this.delays.push(delay)
      return delay
    }
    const registry = this.registry
    this.audioWorklet = {
      async addModule (url) {
        // A real worklet evaluates the module in a scope that provides these.
        const previous = {
          AudioWorkletProcessor: globalThis.AudioWorkletProcessor,
          registerProcessor: globalThis.registerProcessor,
          sampleRate: globalThis.sampleRate
        }
        globalThis.AudioWorkletProcessor = class {
          constructor (options) {
            this.options = options
            // The real base class gives a subclass its port before the
            // subclass constructor body runs, and Cascade's constructor
            // assigns port.onmessage immediately.
            this.port = options?.port
          }
        }
        globalThis.registerProcessor = (name, ctor) => {
          registry.set(name, { ctor, parameterDescriptors: ctor.parameterDescriptors ?? [] })
        }
        globalThis.sampleRate = sampleRate
        // A real AudioWorkletGlobalScope exposes the frame at the start of the
        // current quantum. Events are located against it, so without it every
        // event in the queue looks due at once. Read off whichever registry
        // is rendering, not whichever module loaded last.
        Object.defineProperty(globalThis, 'currentFrame', {
          configurable: true,
          get: () => activeRegistry?.currentFrame ?? 0
        })
        try {
          // Cache-busted so two loads in one process both evaluate. The time tells apart two copies of this file in one process.
          await import(`${url}${url.includes('?') ? '&' : '?'}v=${++loads}-${Date.now()}`)
        } finally {
          Object.assign(globalThis, previous)
        }
      }
    }
  }
}

export { QUANTUM, join }
