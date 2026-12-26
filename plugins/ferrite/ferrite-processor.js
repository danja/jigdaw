// plugins/ferrite/ferrite-processor.js
//
// The AudioWorklet processor for Ferrite. Two jig:asset resources arrive
// alongside the module in the init message (docs/messaging.md section 1.2):
// the .nam model and the cabinet impulse response, each copied into its own
// buffer inside the module's memory and handed off with its own
// jig_load_<name> call, the same shape plugins/_jsfx-runtime's compiled
// script uses for its one asset.
//
// Both are also jig:userReplaceable: a person can load a different file for
// either from the generated panel, at any time, and the currently loaded
// bytes are this plugin's whole state (contract section 8), handed back
// whenever the host asks and restored from init's `state` field when a
// saved session provides one. Three call sites, one method, applyAsset
// below, so "load a file" means the same thing whichever of the three asked
// for it.
//
// jig_load_nam and jig_load_ir both return a status this module defines
// itself (0 ok, 1 loaded but the file's own sample rate does not match the
// host's, negative on a real parse failure): a convention between this
// processor and its own module, not part of the host contract, exactly as
// for-plugin-authors.md says that ABI is free to be. Reported to the host
// as messaging.md's own `error` with `fatal: false` for the negative case
// and `fatal: false` again for the rate mismatch, never as a made up
// message type nothing listens for.
const PARAM_INDEX = Object.freeze({ input: 0, output: 1, amp: 2, mix: 3, light: 4 })

/** Which module exports each asset key loads through. Adding a third asset
 * some day is one more entry here, not a third copy of applyAsset. */
const ASSETS = Object.freeze({
  nam: {
    label: 'the neural amp model', ptr: 'jig_nam_ptr', maxLen: 'jig_nam_max_len', load: 'jig_load_nam',
    failures: { '-1': 'is not UTF-8 text', '-2': 'is not a .nam model this plugin can read', '-3': 'could not be built' }
  },
  ir: {
    label: 'the impulse response', ptr: 'jig_ir_ptr', maxLen: 'jig_ir_max_len', load: 'jig_load_ir',
    failures: {
      '-1': 'is not a WAV file this plugin can read: PCM 16, 24 or 32 bit, or 32 bit float',
      '-2': 'is silent',
      '-3': 'is longer than 131072 samples, 2.7 seconds at 48 kHz'
    }
  }
})

// Read once at load rather than in process(): Object.entries() returns a new
// array of new pairs on every call, and process() runs every render quantum.
// Contract section 4.1: process() creates no array, object, closure or string.
const PARAM_NAMES = Object.freeze(Object.keys(PARAM_INDEX))
const PARAM_INDICES = Object.freeze(PARAM_NAMES.map(name => PARAM_INDEX[name]))

class FerriteProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors () {
    return [
      { name: 'input', defaultValue: 1.0, minValue: 0.0, maxValue: 4.0, automationRate: 'k-rate' },
      { name: 'output', defaultValue: 1.0, minValue: 0.0, maxValue: 2.0, automationRate: 'k-rate' },
      { name: 'amp', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'mix', defaultValue: 1.0, minValue: 0.0, maxValue: 1.0, automationRate: 'k-rate' },
      { name: 'light', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' }
    ]
  }

  constructor (options) {
    super(options)
    this.ready = false
    this.exports = null
    this.module = null
    this.rate = 0
    this.inputViews = []
    this.outputViews = []
    this.lastValues = new Float32Array(Object.keys(PARAM_INDEX).length).fill(NaN)
    // The bytes currently applied for each asset, kept so a stateRequest can
    // hand them back. Each is an ArrayBuffer this processor exclusively
    // owns, transferred in rather than copied, because ownership passing
    // once at the message boundary is the whole reason postMessage
    // transfers rather than clones.
    this.currentAssets = { nam: null, ir: null }
    this.port.onmessage = event => this.handle(event.data)
  }

  /** Taken out for good. A browser page has room for few WebAssembly memories, so nothing here may keep this one. */
  release () {
    this.ready = false
    this.exports = null
    this.module = null
    this.inputViews = []
    this.outputViews = []
  }

  handle (message) {
    switch (message?.type) {
      case 'init': return this.onInit(message)
      case 'loadAsset': return this.onLoadAsset(message)
      case 'stateRequest': return this.onStateRequest(message)
      case 'dispose': return this.release()
      default: return
    }
  }

  onInit (message) {
    try {
      if (!message.module) throw new Error('init carried no WebAssembly bytes')
      this.module = new WebAssembly.Module(message.module)
      this.rate = message.sampleRate ?? sampleRate
      this.instantiate(message.assets ?? {})
      if (message.state) this.restoreState(message.state)
      this.ready = true
      this.port.postMessage({ type: 'ready', latencyFrames: 0, tailFrames: null })
    } catch (error) {
      // A failed load is reported, not thrown. Contract section 10.2: the
      // rest of the graph keeps running and this node stays silent.
      this.port.postMessage({
        type: 'error', phase: 'instantiate', fatal: true, message: String(error?.message ?? error)
      })
    }
  }

  /** messaging.md 1.2: a person choosing a different file from the
   * generated panel, after the plugin is already running. Never fatal: the
   * plugin keeps whatever it had loaded before if the new file does not
   * parse.
   */
  onLoadAsset ({ key, bytes }) {
    if (!this.ready) return
    try {
      this.replaceAsset(key, bytes)
    } catch (error) {
      this.port.postMessage({ type: 'error', phase: 'asset', fatal: false, message: String(error?.message ?? error) })
    }
  }

  /** As applyAsset, for a module that has a file already. The module's memory is a fixed size, and one that runs out of it traps, which
   * leaves what it was building where it was. So a fresh instance is tried, with room the old file took, and if the new file
   * is too big for that as well, another one with the files that were there. */
  replaceAsset (key, bytes) {
    const kept = { ...this.currentAssets }
    try {
      this.applyAsset(key, bytes)
    } catch (error) {
      if (!(error instanceof WebAssembly.RuntimeError)) throw error
      try {
        this.instantiate({ ...kept, [key]: bytes })
      } catch (again) {
        this.instantiate(kept)
        if (!(again instanceof WebAssembly.RuntimeError)) throw again
        throw new Error(`${ASSETS[key].label} needs more memory than this plugin has`)
      }
    }
  }

  /** messaging.md 1.3: the state this plugin's whole contribution to a
   * saved session is, the currently loaded bytes for each asset. Posted
   * without transferring: transferring would detach this processor's own
   * retained copy, and the next stateRequest needs it too. A structured
   * clone copies instead, which is what "the host now has its own copy to
   * write into jig:nodeState" actually requires. */
  onStateRequest ({ token }) {
    this.port.postMessage({ type: 'state', token, state: { ...this.currentAssets } })
  }

  /** Applied once per asset key at init from a saved session's state,
   * exactly the same call applyAsset makes for a live loadAsset message:
   * one path for "this plugin now has different bytes for this asset",
   * whichever of the two asked for it. A key the state does not mention
   * keeps whatever init's own assets already loaded.
   *
   * A key that fails to restore (a save from an incompatible version, a
   * corrupted value) is reported and skipped rather than thrown: this runs
   * before ready, and a bad saved value must not be a
   * worse outcome than the save never having existed, which is what the
   * shipped default it falls back to already is. */
  restoreState (state) {
    for (const key of Object.keys(ASSETS)) {
      if (!(state[key] instanceof ArrayBuffer)) continue
      try {
        this.replaceAsset(key, state[key])
      } catch (error) {
        this.port.postMessage({
          type: 'error', phase: 'asset', fatal: false,
          message: `restoring the saved ${ASSETS[key].label}: ${error.message}`
        })
      }
    }
  }

  /** Copy `bytes` into the module's buffer for `key`, refusing rather than
   * truncating if it does not fit, call the module's own loader, and keep a
   * reference for the next stateRequest. Every one of the three ways this
   * plugin's assets change (the shipped default, a loadAsset message, a
   * restored state) goes through here, so the module and this.currentAssets
   * cannot disagree about what is actually loaded. */
  applyAsset (key, bytes) {
    const shape = ASSETS[key]
    if (!shape) throw new Error(`no such asset: ${key}`)
    if (!bytes) throw new Error(`no bytes given for ${shape.label}`)
    const exports = this.exports
    const maxLen = exports[shape.maxLen]()
    if (bytes.byteLength > maxLen) {
      throw new Error(`${shape.label} is ${bytes.byteLength} bytes, larger than this module's ${maxLen} byte buffer`)
    }
    new Uint8Array(exports.memory.buffer, exports[shape.ptr](), bytes.byteLength).set(new Uint8Array(bytes))
    const status = exports[shape.load](bytes.byteLength)
    if (status < 0) throw new Error(`${shape.label} ${shape.failures[status] ?? `did not load (code ${status})`}`)
    this.currentAssets[key] = bytes
    if (status > 0) {
      // Not fatal: the model or the impulse response is real and loaded, it
      // is just timed for a different sample rate than this session is
      // running at.
      this.port.postMessage({
        type: 'error', phase: 'asset', fatal: false,
        message: `${shape.label}'s own sample rate does not match this session's`
      })
    }
  }

  /** A fresh module with these files loaded. The settings go to it again at the next block. */
  instantiate (assets) {
    const exports = new WebAssembly.Instance(this.module, {}).exports

    for (const name of [
      'jig_init', 'jig_process', 'jig_input_ptr', 'jig_output_ptr', 'jig_set_param',
      'jig_nam_ptr', 'jig_nam_max_len', 'jig_load_nam',
      'jig_ir_ptr', 'jig_ir_max_len', 'jig_load_ir',
      'jig_max_frames', 'memory'
    ]) {
      if (!(name in exports)) throw new Error(`the module does not export ${name}`)
    }

    this.exports = exports
    this.lastValues.fill(NaN)

    // The host's rate first: applyAsset's loaders compare a file's own
    // declared rate against it, and can only do that once it is known.
    exports.jig_init(this.rate)

    this.applyAsset('nam', assets.nam)
    this.applyAsset('ir', assets.ir)
    this.takeViews()
  }

  /** Once for each instance: nothing in the module grows its memory (src/arena.rs), so these stay good. */
  takeViews () {
    const exports = this.exports
    this.maxFrames = exports.jig_max_frames()
    const buffer = exports.memory.buffer
    this.inputViews = []
    this.outputViews = []
    for (let channel = 0; channel < 2; channel++) {
      this.inputViews.push(new Float32Array(buffer, exports.jig_input_ptr(channel), this.maxFrames))
      this.outputViews.push(new Float32Array(buffer, exports.jig_output_ptr(channel), this.maxFrames))
    }
  }

  process (inputs, outputs, parameters) {
    const output = outputs[0]
    if (!output || output.length === 0) return true

    if (!this.ready) {
      // Contract section 3.1: a processor that is not ready outputs
      // silence, does not throw, and is not audible.
      for (const channel of output) channel.fill(0)
      return true
    }

    const frames = Math.min(output[0].length, this.maxFrames)
    const input = inputs[0]

    for (let channel = 0; channel < 2; channel++) {
      const source = input && input.length > 0 ? input[Math.min(channel, input.length - 1)] : null
      const view = this.inputViews[channel]
      if (source) {
        // A disconnected input arrives as an empty array, which is silence
        // and not an error. Contract section 4.2.
        view.set(source.subarray(0, frames))
      } else {
        view.fill(0, 0, frames)
      }
    }

    for (let paramSlot = 0; paramSlot < PARAM_NAMES.length; paramSlot++) {
      const name = PARAM_NAMES[paramSlot]
      const index = PARAM_INDICES[paramSlot]
      const values = parameters[name]
      if (!values) continue
      // Length 1 when the value is constant across the quantum, 128 when it
      // is not. Both must be handled. Contract section 5.2.
      const value = values.length === 1 ? values[0] : values[values.length - 1]
      if (value !== this.lastValues[index]) {
        this.exports.jig_set_param(index, value)
        this.lastValues[index] = value
      }
    }

    this.exports.jig_process(frames)

    for (let channel = 0; channel < output.length; channel++) {
      const view = this.outputViews[Math.min(channel, 1)]
      output[channel].set(view.subarray(0, frames))
      if (frames < output[channel].length) output[channel].fill(0, frames)
    }

    return true
  }
}

registerProcessor('ferrite', FerriteProcessor)
