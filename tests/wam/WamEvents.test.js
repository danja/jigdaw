// tests/wam/WamEvents.test.js
//
// The host's listener in a WAM group (web/foreign/wam-events.js) against the real WamGroup of the pinned SDK, and its rows against
// the host's reader of them. In an AudioWorkletGlobalScope as bare as a worklet's, which has no document and no imports.
import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { resolve } from 'node:path'
import initializeWamEnv from '../../node_modules/@webaudiomodules/sdk/src/WamEnv.js'
import initializeWamGroup from '../../node_modules/@webaudiomodules/sdk/src/WamGroup.js'
import { decodeOutgoing } from '../../src/engine/OutgoingEvents.js'

const source = readFileSync(resolve(import.meta.dirname, '../../web/foreign/wam-events.js'), 'utf8')

describe('the listener in a WAM group', () => {
  let posted
  let group
  let listener
  beforeEach(() => {
    posted = []
    const scope = {
      sampleRate: 48000,
      currentFrame: 640,
      registerProcessor: (name, made) => { scope.made = { name, Processor: made } },
      AudioWorkletProcessor: class { port = { postMessage: message => posted.push(structuredClone(message)), close () {} } }
    }
    // The SDK's functions run in the worklet from their own text, as addFunctionModule sends them.
    runInNewContext(`(${initializeWamEnv})('2.0.0'); (${initializeWamGroup})('g', 'key')`, scope)
    runInNewContext(source, scope)
    expect(scope.made.name).toBe('jiggy-wam-events')
    group = scope.webAudioModules.getGroup('g', 'key')
    listener = new scope.made.Processor({ processorOptions: { groupId: 'g', instanceId: 'us' } })
  })

  const play = (...events) => {
    const wam = { groupId: 'g', instanceId: 'them' }
    group.addWam(wam)
    group.connectEvents('them', 'us', 0)
    group.emitEvents(wam, ...events)
    return posted.slice(1).flatMap(message => decodeOutgoing(message).events.map(e => [e.frame, ...e.bytes]))
  }
  const midi = (time, ...bytes) => ({ type: 'wam-midi', time, data: { bytes } })

  it('is in the group before it says it is ready', () => {
    expect(posted).toEqual([{ type: 'ready' }])
    expect(group.processors.get('us')).toBe(listener)
  })

  it('passes on the notes a WAM plays, at their time or now, and nothing else', () => {
    expect(play(midi(0.5, 0x90, 60, 100), { type: 'wam-automation', data: {} }, midi(undefined, 0x80, 60, 0), midi(1, 0xc0, 5)))
      .toEqual([[24000, 0x90, 60, 100], [640, 0x80, 60, 0], [48000, 0xc0, 5]])
  })

  it('loses none of more than fit in one message', () => {
    expect(play(...Array.from({ length: 150 }, (_, i) => midi(1, 0x90, i % 128, 1)))).toHaveLength(150)
  })

  it('leaves the group when it is told to', () => {
    listener.port.onmessage({ data: { type: 'dispose' } })
    expect(group.processors.has('us')).toBe(false)
  })
})
