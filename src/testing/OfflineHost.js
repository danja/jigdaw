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

class OfflineParam {
  constructor (value) { this.value = value; this.values = new Float32Array(1) }
  setValueAtTime (value) { this.value = value; return this }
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

  postMessage (message, transfer = []) {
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
      this.parameters.set(descriptor.name, new OfflineParam(descriptor.defaultValue))
    }

    this.processor = new registered.ctor({ ...options, port: processorSide })
    this.connections = []
    this.frame = 0
    // As a real AudioWorkletNode does it: no output means an empty `outputs`, not one silent
    // output, so a processor that reads outputs[0] without looking gets undefined here as it
    // does in a browser. A plugin that did was silent in Chrome for weeks while every test passed.
    this.outputs = this.numberOfOutputs === 0
      ? []
      : [Array.from({ length: this.channels }, () => new Float32Array(QUANTUM))]
    this.inputs = [Array.from({ length: this.channels }, () => new Float32Array(QUANTUM))]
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
    for (let c = 0; c < this.channels; c++) {
      if (inputChannels) this.inputs[0][c].set(inputChannels[Math.min(c, inputChannels.length - 1)])
      else this.inputs[0][c].fill(0)
    }
    const parameters = {}
    for (const [name, param] of this.parameters) {
      param.values[0] = param.value
      parameters[name] = param.values
    }
    this.processor.process(this.inputs, this.outputs, parameters)
    this.frame += QUANTUM
    return this.outputs[0] ?? []
  }
}

export class OfflineContext {
  constructor ({ sampleRate = 48000 } = {}) {
    this.sampleRate = sampleRate
    this.currentTime = 0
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
        globalThis.sampleRate = 48000
        // A real AudioWorkletGlobalScope exposes the frame at the start of the
        // current quantum. Events are located against it, so without it every
        // event in the queue looks due at once. Read off whichever registry
        // is rendering, not whichever module loaded last.
        Object.defineProperty(globalThis, 'currentFrame', {
          configurable: true,
          get: () => activeRegistry?.currentFrame ?? 0
        })
        try {
          // Cache-busted so two loads in one process both evaluate.
          await import(`${url}${url.includes('?') ? '&' : '?'}v=${registry.size}-${Date.now()}`)
        } finally {
          Object.assign(globalThis, previous)
        }
      }
    }
  }
}

export { QUANTUM, join }
