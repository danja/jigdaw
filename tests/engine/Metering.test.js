// tests/engine/Metering.test.js
//
// The meter processor runs for real here, through the module that reads its reports, so the order of the fields in the two
// files is held to agree: a peak written where a sum is read gives a wrong figure below and not a passing test.
import { describe, it, expect } from 'vitest'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
import { Metering, HISTORY_SECONDS } from '../../src/engine/Metering.js'
import { measureStereo } from '../../src/engine/AudioAnalysis.js'
import { allocatingLines } from '../../src/validate/RealtimeScan.js'
import { OfflineContext, OfflineWorkletNode, QUANTUM } from '../../src/testing/OfflineHost.js'

const file = resolve(import.meta.dirname, '../../src/engine/meter-processor.js')
const processorUrl = pathToFileURL(file).href
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

async function setUp ({ mixer = true, ids = ['a', 'b'] } = {}) {
  const context = new OfflineContext({ sampleRate: 48000 })
  const strips = new Map(ids.map(id => [id, context.createGain()]))
  const engine = { master: context.createGain(), trackIds: () => [...strips.keys()], trackTap: id => strips.get(id), watchTracks: watcher => { engine.changed = watcher } }
  const nodes = []
  class Node extends OfflineWorkletNode { constructor (...args) { super(...args); nodes.push(this) } }
  const metering = new Metering({ context, engine, processorUrl, mixer, WorkletNode: Node })
  await metering.start()
  await settle()
  const nodeOn = tap => tap.connections.map(c => c.destination).filter(d => nodes.includes(d)).at(-1)
  /** Play `seconds` of a signal into a node, giving the main thread its turn as often as a browser would. */
  async function play (tap, sample, seconds) {
    const node = nodeOn(tap)
    const quanta = Math.round(seconds * 48000 / QUANTUM)
    for (let q = 0; q < quanta; q++) {
      const frames = [0, 1].map(side => Float32Array.from({ length: QUANTUM }, (_, i) => sample(q * QUANTUM + i)[side]))
      node.render(frames)
      if (q % 8 === 0) await settle()
    }
    await settle()
  }
  return { context, engine, strips, nodes, metering, nodeOn, play }
}

const sine = n => Math.sin(n * 2 * Math.PI / 48)

describe('Metering', () => {
  it('measures each side by itself, where a mix to mono would read 6 dB low', async () => {
    const { metering, strips, play } = await setUp()
    await play(strips.get('a'), n => [0.8 * sine(n), 0], 1)
    const heard = metering.read('a', { seconds: 1 })
    expect(heard.peakDbFS).toBeCloseTo(20 * Math.log10(0.8), 3)
    expect(heard.left.peakDbFS).toBeCloseTo(20 * Math.log10(0.8), 3)
    expect(heard.left.rmsDbFS).toBeCloseTo(20 * Math.log10(0.8 / Math.SQRT2), 2)
    expect(heard.right).toEqual({ peakDbFS: null, rmsDbFS: null })
    expect(heard.correlation).toBeNull()
  })

  it('hears a signal with one side inverted, and says so', async () => {
    const { metering, strips, play } = await setUp()
    await play(strips.get('a'), n => [0.8 * sine(n), -0.8 * sine(n)], 0.5)
    const heard = metering.read('a', { seconds: 1 })
    expect(heard.peakDbFS).toBeCloseTo(20 * Math.log10(0.8), 3)
    expect(heard.correlation).toBeCloseTo(-1, 6)
  })

  it('agrees with the offline measurement of the same samples', async () => {
    const { metering, strips, play } = await setUp()
    const sample = n => [1.2 * sine(n), 0.3 * sine(n * 1.7)]
    await play(strips.get('a'), sample, 0.512)
    const heard = metering.read('a', { seconds: 1 })
    const length = Math.round(heard.seconds * 48000)
    expect(length).toBeGreaterThan(20000)
    const channels = [0, 1].map(side => Float32Array.from({ length }, (_, n) => sample(n)[side]))
    const offline = measureStereo({ length, getChannelData: c => channels[c] }, 0)
    expect(heard.peakDbFS).toBeCloseTo(offline.peakDbFS, 9)
    expect(heard.rmsDbFS).toBeCloseTo(offline.rmsDbFS, 9)
    expect(heard.fullScale).toBe(offline.fullScale)
    expect(heard.fullScale).toBeGreaterThan(0)
  })

  it('reads silence as null over the time it lasted, and nothing measured yet as no time', async () => {
    const { metering, strips, play } = await setUp()
    expect(metering.read('a', { seconds: 1 })).toMatchObject({ seconds: 0, peakDbFS: null })
    await play(strips.get('a'), () => [0, 0], 0.5)
    const heard = metering.read('a', { seconds: 1 })
    expect(heard.seconds).toBeGreaterThan(0.4)
    expect(heard).toMatchObject({ peakDbFS: null, rmsDbFS: null, fullScale: 0 })
  })

  it('gives no level for a signal that is not a number, and counts it', async () => {
    const { metering, strips, play } = await setUp()
    await play(strips.get('a'), n => [n === 100 ? NaN : 0.5, 0.5], 0.1)
    expect(metering.read('a', { seconds: 1 })).toMatchObject({ peakDbFS: null, rmsDbFS: null, correlation: null, nonFinite: 1 })
  })

  it('reads only the last seconds, and nothing from before the time given', async () => {
    const { metering, strips, play } = await setUp()
    await play(strips.get('a'), n => n < 48000 ? [0.9, 0.9] : [0.1, 0.1], 3)
    expect(metering.read('a', { seconds: 3 }).peakDbFS).toBeCloseTo(20 * Math.log10(0.9), 3)
    expect(metering.read('a', { seconds: 1.5 }).peakDbFS).toBeCloseTo(-20, 3)
    expect(metering.read('a', { seconds: 3, since: 1.1 }).peakDbFS).toBeCloseTo(-20, 3)
    for (const seconds of [0, -1, NaN, HISTORY_SECONDS + 1]) expect(() => metering.read('a', { seconds })).toThrow(/up to 30 seconds/)
  })

  it('loses no sample while the main thread is busy and lends no buffer', async () => {
    const { metering, strips, nodeOn } = await setUp()
    const node = nodeOn(strips.get('a'))
    // Two seconds without a turn for the main thread, with one loud sample near the end, long after the buffers ran out.
    const quanta = 750
    for (let q = 0; q < quanta; q++) node.render([0, 1].map(() => new Float32Array(QUANTUM).fill(0.1).fill(q === 700 ? 0.7 : 0.1, 5, 6)))
    await settle()
    for (let q = 0; q < 24; q++) { node.render([new Float32Array(QUANTUM), new Float32Array(QUANTUM)]); await settle() }
    const heard = metering.read('a', { seconds: 5 })
    expect(heard.peakDbFS).toBeCloseTo(20 * Math.log10(0.7), 3)
    expect(heard.seconds).toBeGreaterThan(quanta * QUANTUM / 48000)
  })

  it('gives each reader every reading, and null when there is nothing new', async () => {
    const { metering, engine, play } = await setUp()
    const one = metering.reader('master')
    const two = metering.reader('master')
    expect([one(), two()]).toEqual([null, null])
    await play(engine.master, n => [0.5 * sine(n), 0.25 * sine(n)], 0.2)
    const seen = one()
    expect(seen.left).toBeCloseTo(0.5, 5)
    expect(seen.right).toBeCloseTo(0.25, 5)
    expect(two()).toEqual(seen)
    expect(one()).toBeNull()
  })

  it('follows a track to a new strip under the same id, as when another project opens', async () => {
    const { context, engine, metering, strips, nodes, play, nodeOn } = await setUp()
    const old = strips.get('a')
    const before = nodeOn(old)
    const read = metering.reader('a')
    strips.set('a', context.createGain())
    strips.delete('b')
    engine.changed()
    expect(nodeOn(old)).toBeUndefined()
    await settle()
    expect(before.processor.process([[]])).toBe(false)
    read()
    await play(strips.get('a'), () => [0.5, 0.5], 0.2)
    expect(read()).toEqual({ left: 0.5, right: 0.5 })
    expect(metering.read('b', { seconds: 1 }).seconds).toBe(0)
    const made = nodes.length
    engine.changed()
    expect(nodes.length, 'a track that has not changed keeps its meter').toBe(made)
  })

  it('measures the master alone where the page has no mixer', async () => {
    const { metering, nodes, engine, nodeOn } = await setUp({ mixer: false })
    expect(nodes).toEqual([nodeOn(engine.master)])
    expect(nodes[0].processor.loudness).toBeNull()
    expect(() => metering.loudness()).toThrow(/only where there is a mixer/)
  })

  it('gives the master its loudness since the last reset, and no track any', async () => {
    const { metering, engine, strips, nodeOn, play } = await setUp()
    expect(metering.loudness()).toEqual({ seconds: 0, momentaryLufs: null, shortTermLufs: null, integratedLufs: null, truePeakDbTP: null })
    await play(engine.master, n => [0.1 * sine(n), 0.1 * sine(n)], 4)
    const heard = metering.loudness()
    for (const name of ['momentaryLufs', 'shortTermLufs', 'integratedLufs', 'truePeakDbTP']) expect(Math.abs(heard[name] + 20), name).toBeLessThan(0.1)
    expect(heard.seconds).toBeCloseTo(4, 1)
    // The levels of a window are not disturbed by the fields beside them.
    expect(metering.read('master', { seconds: 1 }).peakDbFS).toBeCloseTo(-20, 3)
    metering.resetLoudness()
    await settle()
    await play(engine.master, n => [0.01 * sine(n), 0.01 * sine(n)], 1)
    expect(Math.abs(metering.loudness().integratedLufs + 40)).toBeLessThan(0.1)
    expect(metering.loudness().seconds).toBeCloseTo(1, 1)
    expect(nodeOn(strips.get('a')).processor.loudness).toBeNull()
  })

  it('is never heard: every meter leads to a silent sink', async () => {
    const { nodes, context } = await setUp()
    const sinks = new Set(nodes.flatMap(n => n.connections.map(c => c.destination)))
    expect(sinks.size).toBe(1)
    const [sink] = sinks
    expect(sink.gain.value).toBe(0)
    expect(sink.connections.map(c => c.destination)).toEqual([context.destination])
  })

  it('allocates nothing on sight in the audio thread', () => {
    expect(allocatingLines(readFileSync(file, 'utf8'))).toEqual([])
  })
})
