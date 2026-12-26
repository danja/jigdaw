// tests/testing/OfflineHost.test.js
//
// The offline host's AudioParam and clock, held to what Chrome was measured doing on 2026-12-19. The fake used to apply
// every value at once whatever its time, with a clock that never moved, so a trigger's one-quantum press, a change
// scheduled ahead and a read-back before any quantum rendered all looked right offline however they were timed. Each
// test here is a way the old fake was more permissive than the browser.
import { describe, it, expect, vi } from 'vitest'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { OfflineContext, OfflineWorkletNode, QUANTUM } from '../../src/testing/OfflineHost.js'
import { Engine, RENDER_QUANTUM } from '../../src/engine/Engine.js'

const PROBE = pathToFileURL(resolve(import.meta.dirname, 'probe-processor.js')).href

async function probe (sampleRate = 48000) {
  const context = new OfflineContext({ sampleRate })
  await context.audioWorklet.addModule(PROBE)
  const node = new OfflineWorkletNode(context, 'probe')
  const seen = () => node.processor.seen
  return { context, node, param: node.parameters.get('reset'), seen }
}

/** The quanta, counted from the first, in which the probe read its parameter at 1. */
const pressedIn = seen => seen.filter(([, v]) => v === 1).map(([frame]) => frame / QUANTUM)

describe('the offline clock', () => {
  it('reads the start of the next quantum, advancing as quanta render, and a node made later starts on it', async () => {
    const { context, node } = await probe()
    expect(context.currentTime).toBe(0)
    for (let i = 0; i < 3; i++) node.render()
    expect(context.currentTime).toBe(3 * QUANTUM / 48000)
    const later = new OfflineWorkletNode(context, 'probe')
    later.render()
    expect(later.processor.seen[0][0]).toBe(3 * QUANTUM)
  })

  it('registers a processor in every context, also when two load it within one millisecond', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1)
    try {
      for (let i = 0; i < 3; i++) await expect(probe()).resolves.toBeDefined()
    } finally { clock.mockRestore() }
  })

  it('agrees with the engine about the length of a quantum', () => {
    expect(RENDER_QUANTUM).toBe(QUANTUM)
  })
})

describe('the offline AudioParam', () => {
  it('takes a value from the first quantum that starts at or after its time, not before', async () => {
    const { node, param, seen } = await probe()
    param.setValueAtTime(1, (10 * QUANTUM + 1) / 48000)
    for (let i = 0; i < 13; i++) node.render()
    expect(pressedIn(seen())).toEqual([11, 12])
  })

  it('holds a trigger press, scheduled as Engine.pulseParameter schedules it, for exactly one quantum wherever it falls', async () => {
    for (const sampleRate of [48000, 44100]) {
      for (const offset of [0, 1, 64, 127, 128, 1000, 2047]) {
        const { context, node, seen } = await probe(sampleRate)
        for (let i = 0; i < Math.floor(offset / QUANTUM); i++) node.render()
        const engine = new Engine({ context, loader: { loadProfile: async () => { throw new Error('not used') } }, AudioWorkletNode: OfflineWorkletNode })
        const entry = engine.adopt({ iri: 'urn:probe', node, profile: { label: 'Probe', ports: [{ symbol: 'reset', minimum: 0, maximum: 1, defaultValue: 0, trigger: true }] } })
        engine.pulseParameter(entry.id, 'reset')
        for (let i = 0; i < 4; i++) node.render()
        expect(pressedIn(seen()), `${sampleRate} Hz, from frame ${offset}`).toHaveLength(1)
      }
    }
  })

  it('never shows a press made of two values at the same time, as two messages would be', async () => {
    const { context, node, param, seen } = await probe()
    param.setValueAtTime(1, context.currentTime)
    param.setValueAtTime(0, context.currentTime)
    for (let i = 0; i < 3; i++) node.render()
    expect(pressedIn(seen())).toEqual([])
  })

  it('reads back the old value after setValueAtTime until a quantum renders, and the new one at once after the setter', async () => {
    const { node, param } = await probe()
    param.setValueAtTime(1, 0)
    expect(param.value).toBe(0)
    expect(param.valueAt(0)).toBe(1)
    node.render()
    expect(param.value).toBe(1)
    param.value = 0
    expect(param.value).toBe(0)
  })

  it('refuses a negative or unusable time and a value that is not a number, as the real one does', async () => {
    const { param } = await probe()
    expect(() => param.setValueAtTime(1, -0.1)).toThrow(RangeError)
    expect(() => param.setValueAtTime(1, Number.NaN)).toThrow(RangeError)
    expect(() => param.setValueAtTime(Number.NaN, 0)).toThrow(TypeError)
  })
})
