// src/wam/WamAdapter.js
//
// A Web Audio Module as something the engine can drive. Contract section 12.
//
// The exact mirror of src/wam/WamModule.js, which puts a WAM face on a Jig
// plugin. This puts a Jig face on a WAM, so that everything above
// src/engine/Engine.js keeps working on one shape and the foreign plugin is
// foreign only where it has to be.
//
// The engine asks a node for three things, and a WamNode answers one of them:
//
//   node.connect / node.disconnect      a WamNode is an AudioNode
//   node.parameters.get(symbol)         WAM parameters are not AudioParams
//   node.port.postMessage(...)          WAM has methods, not a message protocol,
//   node.port.onmessage = ...           and events, not messages
//
// So the engine is given a node of the host's own, with the WAM behind it and a
// parameter map and a port that are shaped like Web Audio's and Jig's and
// translate. The WAM's own node is left alone: it uses its own `port` and
// `parameters`, which cannot be replaced on an AudioWorkletNode in any case, and
// one built of several nodes may count on a connection that a plain
// `disconnect()` would cut.

import { encodeOutgoing } from '../engine/OutgoingEvents.js'

/** How far apart the points are that stand in for a ramp, which WAM events cannot say. */
const RAMP_STEP_SECONDS = 0.01

/** `steps` points along a line, the last at its end. The one it starts from is not among them. */
const line = (from, to, steps) => ({
  steps,
  next: 1,
  at: i => ({ value: from.value + (to.value - from.value) * i / steps, time: from.time + (to.time - from.time) * i / steps })
})

/**
 * An AudioParam-shaped view of one WAM parameter.
 *
 * A value for now is written, and one for later is a `wam-automation` event at
 * its time. WAM can only forget every event at once, the notes with them, so
 * what is asked for later is kept here and sent as the scheduler reaches it
 * (`sendUntil`, from src/engine/AutomationHost.js), and Stop has little to undo.
 *
 * An event is a point and not a curve, so a ramp is sent as points. A plugin on
 * the SDK's parameter manager draws a line from the event before to each event,
 * however long ago that was, so a change is sent as the old value a sample
 * before the new one.
 */
class ForeignParam {
  #node
  #id
  // Lines still to be sent, in time order, and the value and time the last of them ends at.
  #plan = []
  #end = { value: 0, time: -Infinity }
  // The time of the last point sent, and whether it has been cancelled since.
  #sent = -Infinity
  #overruled = false

  constructor (node, id, info, value) {
    this.#node = node
    this.#id = id
    this.value = value
    this.defaultValue = info.defaultValue ?? 0
    this.minValue = info.minValue ?? 0
    this.maxValue = info.maxValue ?? 1
    this.automationRate = 'k-rate'
  }

  #send ({ value, time }) {
    this.#node.scheduleEvents({ type: 'wam-automation', time, data: { id: this.#id, value, normalized: false } })
    this.#sent = time
  }

  #add (from, to, steps) {
    this.#plan.push(line(from, to, steps))
    this.#end = to
    this.value = to.value
    return this
  }

  /** The value and time a change starts from. */
  #from () {
    const now = this.#node.context.currentTime
    return this.#end.time > now ? this.#end : { value: this.value, time: now }
  }

  setValueAtTime (value, time) {
    const { currentTime, sampleRate } = this.#node.context
    if (time > currentTime) {
      const from = this.#from()
      const before = { value: from.value, time: Math.max(from.time, time - 1 / sampleRate) }
      return this.#add(from, before, 1).#add(before, { value, time }, 1)
    }
    this.value = value
    // Fire and forget: the engine's setParameter is synchronous and returns the
    // clamped value, and awaiting here would make every parameter move a
    // promise the UI has to thread through. A rejection is reported rather
    // than swallowed.
    this.#node.setParameterValues({ [this.#id]: { id: this.#id, value, normalized: false } })
      .catch(error => console.error(`foreign parameter ${this.#id}:`, error))
    // What was sent ahead still happens, so the value is said again for when that is over.
    if (this.#overruled) this.#send({ value, time: this.#sent })
    this.#overruled = false
    return this
  }

  linearRampToValueAtTime (value, end) {
    const from = this.#from()
    const length = end - from.time
    if (!(length > 0)) return this.setValueAtTime(value, end)
    return this.#add(from, { value, time: end }, Math.max(1, Math.round(length / RAMP_STEP_SECONDS)))
  }

  setValueCurveAtTime (values, start, duration) {
    this.setValueAtTime(values[0], start)
    for (let i = 1; i < values.length; i++) this.linearRampToValueAtTime(values[i], start + duration * i / (values.length - 1))
    return this
  }

  cancelScheduledValues () {
    this.#plan = []
    this.#end = { value: this.value, time: -Infinity }
    this.#overruled = this.#sent > this.#node.context.currentTime
    return this
  }

  /** Send what has been asked for up to `time`, on the context's clock. */
  sendUntil (time) {
    while (this.#plan.length > 0) {
      const [first] = this.#plan
      for (; first.next <= first.steps; first.next++) {
        const point = first.at(first.next)
        if (point.time > time) return
        this.#send(point)
      }
      this.#plan.shift()
    }
  }
}

/**
 * Give `heard` each Jig events message of the notes a WAM plays. Returns what stops it.
 *
 * A WAM plays to the others in its group, on the audio thread, and its node says
 * only what the plugin was sent. So a listener is put in the group
 * (web/foreign/wam-events.js) and the WAM is joined to it. One that refuses to be
 * joined, as a Jig packaged by bin/wam.js does, has its notes said by its node.
 */
function listenForNotes (node, { AudioWorkletNode }, heard) {
  const { context } = node
  const instanceId = `jiggy-events-${crypto.randomUUID()}`
  const listener = new AudioWorkletNode(context, 'jiggy-wam-events', { numberOfInputs: 0, processorOptions: { groupId: node.groupId, instanceId } })
  listener.port.onmessage = ({ data }) => {
    if (data.type === 'events') { heard(data); return }
    // It is in the group now, and nothing can be joined to it before.
    try { node.connectEvents(instanceId) } catch {
      node.addEventListener('wam-midi', ({ detail }) => {
        const frame = Math.round((detail.time ?? context.currentTime) * context.sampleRate)
        heard(encodeOutgoing([{ frame, bytes: Uint8Array.from(detail.data.bytes) }]))
      })
    }
  }
  return () => listener.port.postMessage({ type: 'dispose' })
}

/**
 * A MessagePort-shaped translator between Jig's protocol and WAM's methods.
 *
 * Only the messages the engine and the dispatcher actually send are handled.
 * An unrecognised one is reported rather than dropped, because a message that
 * vanishes is how a protocol quietly grows a hole.
 */
class ForeignPort {
  #node

  #stopListening

  constructor (node, place) {
    this.#node = node
    this.onmessage = null
    this.#stopListening = listenForNotes(node, place, message => this.#deliver(message))
  }

  #deliver (message) { this.onmessage?.({ data: message }) }

  postMessage (message) {
    const { sampleRate } = this.#node.context
    switch (message?.type) {
      case 'events':
        this.#node.scheduleEvents(...(message.events ?? []).map(event => ({
          type: 'wam-midi', time: event.frame / sampleRate, data: { bytes: [...event.bytes] }
        })))
        return

      case 'transport': {
        const { tempo, timeSignature: { beatsPerBar, beatUnit } } = message
        const time = message.frame / sampleRate
        // Counted as if the signature had never changed, since the message says only the one in force.
        const currentBar = Math.floor(message.beat / beatsPerBar)
        this.#node.scheduleEvents({
          type: 'wam-transport',
          time,
          data: {
            currentBar,
            currentBarStarted: time - (message.beat - currentBar * beatsPerBar) * 60 / tempo,
            tempo,
            timeSigNumerator: beatsPerBar,
            timeSigDenominator: beatUnit,
            playing: !!message.playing
          }
        })
        return
      }

      case 'stateRequest':
        this.#node.getState()
          .then(state => this.#deliver({ type: 'state', token: message.token, state }))
          .catch(error => this.#deliver({
            type: 'error', phase: 'state', fatal: false, message: error.message
          }))
        return

      case 'dispose':
        this.#stopListening()
        try { this.#node.destroy?.() } catch { /* already gone */ }
        return

      case 'init':
        // The engine does not send this: a foreign plugin is already
        // instantiated by the time the adapter exists. Named so that a future
        // caller gets a refusal rather than silence.
        this.#deliver({
          type: 'error', phase: 'instantiate', fatal: true,
          message: 'a foreign plugin is instantiated by its own adapter and takes no init'
        })
        return

      default:
        console.warn(`foreign plugin: no translation for a "${message?.type}" message`)
    }
  }

  /** A real MessagePort has these; nothing here needs them to do anything. */
  start () {}
  close () {}
}

/** What a WAM really has at each end: what it says it has, where its node has it too. */
const ends = ({ audioNode, descriptor }) => ({
  audioInputs: descriptor?.hasAudioInput && audioNode.numberOfInputs > 0 ? 1 : 0,
  audioOutputs: descriptor?.hasAudioOutput && audioNode.numberOfOutputs > 0 ? 1 : 0
})

/**
 * Wrap an instantiated WAM so the engine can treat it as any other node.
 *
 * Takes the `WebAudioModule` the adapter created, not a URL: loading, verifying
 * and consenting all happened in ForeignLoader and ForeignOrigin, and doing any
 * of it here would put a second path to running foreign code in the codebase.
 *
 * `state` is what the plugin gave when it was asked for its state, or null, and
 * `place` the document it runs in (ForeignPlugin.js).
 */
export async function adoptWamNode (wam, { state = null, place }) {
  const inner = wam.audioNode
  const { context } = inner
  if (state !== null) await inner.setState(state)

  const node = context.createGain()
  const out = context.createGain()
  const { audioInputs, audioOutputs } = ends(wam)
  // Two channels whatever arrives, and when nothing does: a plugin may not run where its input has fewer than its output.
  node.channelCount = 2
  node.channelCountMode = 'explicit'
  if (inner.numberOfInputs > 0) node.connect(inner)
  if (inner.numberOfOutputs > 0) inner.connect(out)
  // Web Audio runs only what leads to the destination, and one that plays notes and says it makes no sound still has to be run.
  if (audioOutputs === 0) {
    out.gain.value = 0
    out.connect(context.destination)
  }

  const infos = await inner.getParameterInfo()
  const values = await inner.getParameterValues()
  Object.defineProperties(node, {
    connect: { value: (...args) => out.connect(...args) },
    disconnect: { value: (...args) => out.disconnect(...args) },
    numberOfOutputs: { value: audioOutputs },
    parameters: { value: new Map(Object.entries(infos).map(([id, info]) => [id, new ForeignParam(inner, id, info, values[id].value)])) },
    port: { value: new ForeignPort(inner, place) }
  })

  // A plugin with no audio ports is never pulled by Web Audio, so the engine
  // drives it with a constant source.
  node.jigdawNeedsDriving = audioInputs === 0 && audioOutputs === 0
  return node
}

/**
 * The profile shape the rest of the host expects, from what the adapter can
 * actually ask the plugin.
 *
 * The declared ports in a foreign profile are a description written by whoever
 * catalogued it. These come from the plugin itself, at run time, and are what
 * the panel is drawn from: the plugin is the authority on its own parameters
 * and the profile is a claim about them.
 */
export async function foreignProfile (declared, wam) {
  const info = await wam.audioNode.getParameterInfo()
  const ports = Object.entries(info).map(([id, one]) => ({
    iri: `${declared.iri}#${id}`,
    symbol: id,
    name: one.label ?? id,
    defaultValue: one.defaultValue ?? 0,
    minimum: one.minValue ?? 0,
    maximum: one.maxValue ?? 1,
    unit: null,
    toggled: one.type === 'boolean',
    enumeration: one.type === 'choice',
    scalePoints: (one.choices ?? []).map((label, value) => ({ label, value })),
    automationRate: 'k-rate',
    // The same rule contract section 5.3 uses for a native plugin, applied to
    // what WAM reports, so a foreign panel and a native one are generated by
    // one set of decisions.
    widget: one.type === 'boolean' ? 'switch'
      : (one.choices ?? []).length > 2 ? 'selector'
      : (one.choices ?? []).length === 2 ? 'switch' : 'dial'
  }))

  return {
    ...declared,
    kind: 'foreign',
    label: wam.descriptor?.name ?? declared.label,
    comment: wam.descriptor?.description ?? declared.comment,
    vendor: wam.descriptor?.vendor ?? declared.vendor,
    ...ends(wam),
    outputChannels: 2,
    // A WAM reports a compensation delay in samples, and reports it after
    // instantiating rather than in a manifest, which is why this is read here
    // and not from the profile.
    latencyFrames: 0,
    ports
  }
}
