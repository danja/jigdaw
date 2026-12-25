// tests/engine/RenderPace.test.js
//
// A browser with no OfflineAudioContext.suspend (Firefox) has its render held back by a processor. Both halves are run here: the
// real processor, in a stand-in for the worklet's globals, answered by the real page side. How it sounds is checked in a browser.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'
import { bounce } from '../../src/engine/Bounce.js'
import { canSuspend, paceByBraking } from '../../src/engine/RenderPace.js'
import { Project } from '../../src/model/Project.js'
import { OfflineContext, OfflineWorkletNode } from '../../src/testing/OfflineHost.js'

const source = readFileSync(resolve(import.meta.dirname, '../../src/engine/render-brake-processor.js'), 'utf8')

/** A context that runs the brake for `frames`, delivering messages between quanta, with a clock that moves only when waited on. */
function setUp ({ answers = true, tempoMoves = false } = {}) {
  const world = { currentFrame: 0, ms: 0 }
  const toPage = []
  const toBrake = []
  let Brake
  const globals = {
    get currentFrame () { return world.currentFrame },
    Date: { now: () => world.ms++ },
    AudioWorkletProcessor: class { port = { postMessage: data => toPage.push(data) } },
    registerProcessor: (_, processor) => { Brake = processor }
  }
  vm.runInNewContext(source, globals)
  let brake
  const node = { port: { postMessage: data => toBrake.push(data) }, connect () {} }
  const context = { sampleRate: 48000, destination: {}, audioWorklet: { addModule: async () => {} } }
  const ticks = []
  const errors = []
  let furthest = 0
  const started = paceByBraking(context, {
    tickSeconds: 0.025, lookaheadSeconds: 1, tempoMoves, moduleUrl: 'brake.js',
    AudioWorkletNode: function (_, name, options) { brake = new Brake(options); return node },
    onTick: time => ticks.push(time), onError: error => errors.push(error)
  })
  return {
    started, ticks, errors, world,
    furthest: () => furthest,
    run (frames) {
      while (world.currentFrame < frames) {
        const from = world.ms
        if (!brake.process()) break
        world.waited = Math.max(world.waited ?? 0, world.ms - from)
        furthest = Math.max(furthest, world.currentFrame - brake.answered)
        world.currentFrame += 128
        if (!answers) toPage.splice(0, toPage.length, ...toPage.filter(m => m === 'lost'))
        while (toPage.length) node.port.onmessage({ data: toPage.shift() })
        while (toBrake.length) brake.port.onmessage({ data: toBrake.shift() })
      }
    }
  }
}

/** The place a render runs in, saying when it is closed. */
const frameWith = OfflineContext => async () => ({ OfflineContext, AudioWorkletNode: OfflineWorkletNode, close () { frameWith.closed++ } })
frameWith.closed = 0

describe('a render held back rather than stopped', () => {
  it('ticks the page as it goes and does not wait for a page that keeps up', async () => {
    const pace = setUp()
    await pace.started
    pace.run(48000)
    expect(pace.ticks.length).toBeGreaterThan(30)
    expect(pace.ticks.every((t, i) => i === 0 || t > pace.ticks[i - 1])).toBe(true)
    expect(pace.world.waited).toBe(0)
    expect(pace.errors).toEqual([])
  })

  it('waits longer the further the page is behind, and says so once if notes would be lost', async () => {
    const pace = setUp({ answers: false })
    await pace.started
    pace.run(48000 * 3)
    // Seconds of grace for a busy page before anything is lost.
    expect(pace.world.ms).toBeGreaterThan(5000)
    expect(pace.errors).toHaveLength(1)
    expect(pace.errors[0].message).toMatch(/too busy to keep up/)
    expect(pace.furthest()).toBeLessThanOrEqual(48000 + 128)
  })

  it('is what a bounce uses when the context cannot suspend, and needs its module', async () => {
    class NoSuspend extends OfflineContext {
      constructor ({ length, sampleRate }) { super({ sampleRate }); this.length = length }
    }
    expect(canSuspend(new NoSuspend({ length: 1, sampleRate: 48000 }))).toBe(false)
    const project = new Project()
    project.apply([{ op: 'addTrack', id: 'a' }])
    await expect(bounce({
      snapshot: project.snapshot(), makeLoader: () => ({}), fetchBytes: async () => new ArrayBuffer(0), seconds: 1,
      hostConfig: { schedulerLookaheadMs: 120, schedulerTickMs: 25, maxTrackDelayMs: 100 },
      openFrame: frameWith(NoSuspend)
    })).rejects.toThrow(/cannot pause a render/)
  })
})
