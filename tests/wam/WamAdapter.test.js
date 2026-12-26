// tests/wam/WamAdapter.test.js
//
// The engine asks a node for a parameter map, a port, and the AudioNode
// methods. A WamNode answers none of those the way a Jig processor does, and
// this is the translation. What it can translate is asserted here; what it
// cannot is asserted too, because a lossy conversion that nobody wrote down
// becomes a bug report about timing three months later.
//
// A stub WamNode rather than a real one: tests/wam/WamModule.test.js already
// runs a real plugin, and web/foreign/probe.html runs a real Web Audio Module
// in a browser. What is under test here is the translation, and a stub is the
// only way to assert that a specific WAM call was made.
import { describe, it, expect, beforeEach } from 'vitest'
import { adoptWamNode, foreignProfile } from '../../src/wam/WamAdapter.js'
import { decodeOutgoing, encodeOutgoing } from '../../src/engine/OutgoingEvents.js'
import { Transport } from '../../src/engine/Transport.js'

const INFO = {
  time: { label: 'Time', type: 'float', defaultValue: 375, minValue: 10, maxValue: 2000, choices: [] },
  mode: { label: 'Mode', type: 'choice', defaultValue: 0, minValue: 0, maxValue: 2, choices: ['Plate', 'Hall', 'Bloom'] },
  bypass: { label: 'Bypass', type: 'boolean', defaultValue: 0, minValue: 0, maxValue: 1, choices: [] }
}

/** An AudioNode as far as the adapter goes, with what it was joined to. */
const audioNode = () => {
  const to = []
  return { to, gain: { value: 1 }, connect (next) { to.push(next) }, disconnect () { to.length = 0 } }
}

/** Only what the adapter touches, and a record of every call it made. Its port and parameters cannot be replaced, as an AudioWorkletNode's cannot. */
function stubWam (over = {}) {
  const calls = { setParameterValues: [], scheduleEvents: [], destroy: 0, getState: 0, setState: [], connectEvents: [] }
  const listeners = new Map()
  const made = []
  const context = { currentTime: 1.5, sampleRate: 48000, destination: audioNode(), createGain () { const g = audioNode(); made.push(g); return g } }
  const own = { port: {}, parameters: new Map() }
  const node = {
    ...audioNode(),
    get port () { return own.port },
    get parameters () { return own.parameters },
    context,
    groupId: 'group',
    numberOfInputs: 1,
    numberOfOutputs: 1,
    async getParameterInfo () { return INFO },
    async getParameterValues () { return { time: { value: 400 }, mode: { value: 0 }, bypass: { value: 0 } } },
    async setParameterValues (values) { calls.setParameterValues.push(values) },
    async getState () { calls.getState++; return { preset: 'a' } },
    async setState (state) { calls.setState.push(state) },
    destroy () { calls.destroy++ },
    scheduleEvents (...events) { calls.scheduleEvents.push(...events) },
    connectEvents (id) { calls.connectEvents.push(id) },
    addEventListener (type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    }
  }
  const wam = {
    audioNode: node,
    descriptor: { name: 'Ping Pong Delay', vendor: 'example', description: 'A delay.', hasAudioInput: true, hasAudioOutput: true },
    ...over
  }
  // The host's own processor in the WAM's group (web/foreign/wam-events.js), which says when it is there.
  const heard = []
  const place = {
    AudioWorkletNode: class {
      constructor (_context, name, { processorOptions }) {
        this.port = { sent: [], postMessage (message) { this.sent.push(message) } }
        heard.push({ name, options: processorOptions, port: this.port })
      }
    }
  }
  return {
    wam, node, calls, context, place, heard, made,
    adopt: state => adoptWamNode(wam, { place, state }),
    emit: (type, detail) => { for (const fn of listeners.get(type) ?? []) fn({ detail }) }
  }
}

describe('a WAM adopted as an engine node', () => {
  let stub
  let node
  let time
  // What was sent, as [value, time], times to a tenth of a millisecond.
  const sent = () => stub.calls.scheduleEvents.map(e => [Math.round(e.data.value * 100) / 100, Math.round(e.time * 1e4) / 1e4])
  beforeEach(async () => { stub = stubWam(); node = await stub.adopt(); time = node.parameters.get('time') })

  it('answers parameters.get, which is how the engine sets a value', () => {
    expect(node.parameters.get('nonesuch')).toBeUndefined()
    expect([...node.parameters.keys()].sort()).toEqual(['bypass', 'mode', 'time'])
  })

  it('leaves the WAM its own port and parameters, and goes between it and the engine', () => {
    expect(node).not.toBe(stub.node)
    expect(node.port).not.toBe(stub.node.port)
    expect(node.to).toEqual([stub.node])
    const speaker = {}
    node.connect(speaker)
    expect(stub.node.to, 'the WAM keeps the one connection it has').toHaveLength(1)
    expect(stub.node.to[0].to).toEqual([speaker])
    node.disconnect()
    expect(stub.node.to[0].to).toEqual([])
    expect(stub.node.to).toHaveLength(1)
  })

  it('gives the WAM two channels whatever arrives, since one may not run on fewer', () => {
    expect([node.channelCount, node.channelCountMode]).toEqual([2, 'explicit'])
  })

  it('gives back what the plugin was holding, and only when there is something', async () => {
    expect(stub.calls.setState).toEqual([])
    const other = stubWam()
    await other.adopt({ preset: 'b' })
    expect(other.calls.setState).toEqual([{ preset: 'b' }])
  })

  it('carries the range the engine clamps against, and the value the plugin has', () => {
    expect([time.minValue, time.maxValue, time.defaultValue, time.value]).toEqual([10, 2000, 375, 400])
  })

  it('writes a value for now', () => {
    time.setValueAtTime(500, 1.5)
    expect(stub.calls.setParameterValues).toEqual([{ time: { id: 'time', value: 500, normalized: false } }])
    expect(stub.calls.scheduleEvents).toEqual([])
    expect(time.value).toBe(500)
  })

  it('sends a value for later at its time, after the old one, so that no line is drawn to it', () => {
    time.setValueAtTime(900, 2)
    time.sendUntil(2)
    expect(stub.calls.setParameterValues).toEqual([])
    expect(sent()).toEqual([[400, 2], [900, 2]])
    const [before, at] = stub.calls.scheduleEvents
    expect(at.time - before.time).toBeCloseTo(1 / 48000, 9)
    expect(at).toEqual({ type: 'wam-automation', time: 2, data: { id: 'time', value: 900, normalized: false } })
  })

  it('sends a ramp as points along it, no further than the scheduler has reached', () => {
    time.setValueAtTime(400, 2)
    time.linearRampToValueAtTime(500, 2.1)
    time.sendUntil(1.9)
    expect(sent()).toEqual([])
    time.sendUntil(2.055)
    expect(sent().slice(2)).toEqual([[410, 2.01], [420, 2.02], [430, 2.03], [440, 2.04], [450, 2.05]])
    time.sendUntil(3)
    expect(sent()).toHaveLength(12)
    expect(sent().at(-1)).toEqual([500, 2.1])
  })

  it('sends a curve through each of its values', () => {
    time.setValueCurveAtTime(new Float32Array([100, 200, 150]), 2, 0.02)
    time.sendUntil(3)
    expect(sent().slice(-3)).toEqual([[100, 2], [200, 2.01], [150, 2.02]])
  })

  it('forgets what it has not sent when it is cancelled, and outlasts what it has', () => {
    time.setValueAtTime(400, 2)
    time.linearRampToValueAtTime(500, 12)
    time.sendUntil(2.1)
    const already = sent().length
    time.cancelScheduledValues(1.5)
    time.setValueAtTime(375, 1.5)
    time.sendUntil(20)
    expect(stub.calls.setParameterValues.at(-1).time.value).toBe(375)
    expect(sent().slice(already)).toEqual([[375, 2.1]])
  })

  it('says a value once when nothing sent is still to come', () => {
    time.cancelScheduledValues(1.5)
    time.setValueAtTime(375, 1.5)
    expect(stub.calls.scheduleEvents).toEqual([])
  })
})

describe('the port the engine posts to', () => {
  let stub
  let node
  beforeEach(async () => { stub = stubWam(); node = await stub.adopt() })

  it('turns an events message into MIDI at its time', () => {
    node.port.postMessage({ type: 'events', events: [{ frame: 96000, bytes: Uint8Array.from([0x90, 60, 100]) }] })
    expect(stub.calls.scheduleEvents).toEqual([{ type: 'wam-midi', time: 2, data: { bytes: [0x90, 60, 100] } }])
  })

  it('turns the transport message the engine sends into a WAM transport event', () => {
    // Made by the real Transport: a message made up here had a signature of another shape, and every real one threw.
    const transport = Transport.fromProject({ transport: { tempoPoints: [{ atBeat: 0, bpm: 60 }], beatsPerBar: 3, beatUnit: 4, signaturePoints: [] } }, 48000)
    node.port.postMessage(transport.messageAt(7 * 48000, { frame: 10 * 48000, playing: true }))
    expect(stub.calls.scheduleEvents).toEqual([{
      type: 'wam-transport',
      time: 10,
      data: { currentBar: 2, currentBarStarted: 9, tempo: 60, timeSigNumerator: 3, timeSigDenominator: 4, playing: true }
    }])
  })

  it('answers a stateRequest with the token it was given', async () => {
    const seen = []
    node.port.onmessage = event => seen.push(event.data)
    node.port.postMessage({ type: 'stateRequest', token: 7 })
    await new Promise(r => setTimeout(r, 0))
    expect(stub.calls.getState).toBe(1)
    expect(seen).toEqual([{ type: 'state', token: 7, state: { preset: 'a' } }])
  })

  it('turns dispose into destroy', () => {
    node.port.postMessage({ type: 'dispose' })
    expect(stub.calls.destroy).toBe(1)
  })

  it('refuses init rather than ignoring it', async () => {
    // A foreign plugin is already instantiated by the time the adapter exists.
    // A caller that sends init has misunderstood something, and silence would
    // let it keep believing.
    const seen = []
    node.port.onmessage = event => seen.push(event.data)
    node.port.postMessage({ type: 'init', module: new ArrayBuffer(8) })
    expect(seen[0]).toMatchObject({ type: 'error', phase: 'instantiate', fatal: true })
  })

  it('hears the notes the plugin plays from a listener in its group, joined once that is there', () => {
    const seen = []
    node.port.onmessage = event => seen.push(event.data)
    const [listener] = stub.heard
    expect(listener.options.groupId).toBe('group')
    expect(stub.calls.connectEvents).toEqual([])
    listener.port.onmessage({ data: { type: 'ready' } })
    expect(stub.calls.connectEvents).toEqual([listener.options.instanceId])
    const message = encodeOutgoing([{ frame: 5, bytes: [0x90, 64, 90] }])
    listener.port.onmessage({ data: message })
    expect(seen).toEqual([message])
    // What the plugin's own node says is what it was sent, and is not its output.
    stub.emit('wam-midi', { type: 'wam-midi', data: { bytes: [0x90, 1, 1] } })
    expect(seen).toHaveLength(1)
    node.port.postMessage({ type: 'dispose' })
    expect(listener.port.sent).toHaveLength(1)
  })

  it('hears one that will not be joined from its node', () => {
    const seen = []
    node.port.onmessage = event => seen.push(event.data)
    stub.node.connectEvents = () => { throw new Error('no audio-thread event connections') }
    stub.heard[0].port.onmessage({ data: { type: 'ready' } })
    stub.emit('wam-midi', { type: 'wam-midi', time: 2, data: { bytes: [0x90, 64, 90] } })
    const [{ frame, bytes }] = decodeOutgoing(seen[0]).events
    expect([frame, ...bytes]).toEqual([96000, 0x90, 64, 90])
  })
})

describe('the profile the panel is drawn from', () => {
  it('comes from the plugin, not from what the profile claimed', async () => {
    // The declared ports in a foreign profile are a description by whoever
    // catalogued it. These are the plugin's own answer, and they are what the
    // host must draw, because the plugin is the authority on its parameters.
    const stub = stubWam()
    const declared = { iri: 'https://example.org/wam/p/', label: 'Stale Name', ports: [] }
    const profile = await foreignProfile(declared, stub.wam)

    expect(profile.kind).toBe('foreign')
    expect(profile.label).toBe('Ping Pong Delay')
    expect(profile.ports.map(p => p.symbol).sort()).toEqual(['bypass', 'mode', 'time'])
  })

  it('chooses a widget by the same rule a native plugin gets', async () => {
    // Contract section 5.3: the shape of the declaration decides, never a name.
    // A foreign panel and a native one come out of one set of decisions.
    const profile = await foreignProfile({ iri: 'https://example.org/wam/p/' }, stubWam().wam)
    const widget = symbol => profile.ports.find(p => p.symbol === symbol).widget
    expect(widget('bypass')).toBe('switch')
    expect(widget('mode')).toBe('selector')
    expect(widget('time')).toBe('dial')
  })

  it('names the choices a selector offers', async () => {
    const profile = await foreignProfile({ iri: 'https://example.org/wam/p/' }, stubWam().wam)
    expect(profile.ports.find(p => p.symbol === 'mode').scalePoints)
      .toEqual([{ label: 'Plate', value: 0 }, { label: 'Hall', value: 1 }, { label: 'Bloom', value: 2 }])
  })

  it('runs a plugin that says it has no audio, silently', async () => {
    // Web Audio runs only what leads to the destination. The engine feeds a node
    // marked as needing it, and the plugin's own output has to lead somewhere.
    const silent = stubWam({ descriptor: { name: 'Gen', hasAudioInput: false, hasAudioOutput: false } })
    const node = await silent.adopt()
    expect(node.jigdawNeedsDriving).toBe(true)
    expect(node.numberOfOutputs).toBe(0)
    const [out] = silent.node.to
    expect([out.gain.value, out.to]).toEqual([0, [silent.context.destination]])

    const sounding = stubWam()
    expect((await sounding.adopt()).jigdawNeedsDriving).toBe(false)
    expect(sounding.node.to[0].gain.value).toBe(1)
  })

  it('has the audio ports the plugin says it has, where its node has them too', async () => {
    const stub = stubWam()
    stub.node.numberOfInputs = 0
    const profile = await foreignProfile({ iri: 'https://example.org/wam/p/' }, stub.wam)
    expect([profile.audioInputs, profile.audioOutputs]).toEqual([0, 1])
  })
})
