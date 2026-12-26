// tests/host/pluginStart.test.js
//
// A plugin starts at its settings and does not glide to them from its defaults (host-plugin-contract.md section 5.7). Each control is
// moved off its default before the first block, and the same signal is played at once and after the plugin has had time to settle.
import { describe, it, expect } from 'vitest'
import { resolve } from 'node:path'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { OfflineContext, OfflineWorkletNode } from '../../src/testing/OfflineHost.js'

const folder = resolve(import.meta.dirname, '../../plugins')
const QUANTUM = 128
// A whole number of Quefrency's analysis frames, so that they fall in the same places.
const SETTLED = 512
const HEARD = 24
// The same note does not sound the same twice in these, so there is nothing to compare. None has a smoother in its source (read 2026-12-25).
const CHANGES_WITH_TIME = {
  '8b8': 'its chip runs on between notes',
  mop: 'its chip runs on between notes',
  keyframe: 'what it plays depends on all it has been given',
  tremolo: 'its oscillator is somewhere else by then',
  drumkit: 'Bit Crush leaves a constant that its DC blocker takes a while to remove'
}

const plugins = readdirSync(folder).filter(name => existsSync(resolve(folder, name, 'profile.json')))
  .map(name => ({ name, directory: resolve(folder, name), profile: JSON.parse(readFileSync(resolve(folder, name, 'profile.json'), 'utf8')) }))
  .filter(({ profile }) => profile.shape.audioOutputs !== 0 && profile.ports?.length > 0)

const delivered = () => new Promise(resolve => setTimeout(resolve, 0))
const peak = samples => samples.reduce((top, value) => Math.max(top, Math.abs(value)), 0)

async function play ({ directory, profile }, settings, wait) {
  const context = new OfflineContext({ sampleRate: 48000 })
  await context.audioWorklet.addModule(pathToFileURL(resolve(directory, profile.resources.processor)).href)
  const node = new OfflineWorkletNode(context, profile.registeredName)
  const replies = []
  node.port.onmessage = event => replies.push(event.data)
  const bytes = file => new Uint8Array(readFileSync(resolve(directory, file))).buffer
  node.port.postMessage({
    type: 'init', module: profile.resources.module ? bytes(profile.resources.module) : undefined,
    assets: Object.fromEntries((profile.assets ?? []).map(a => [a.key, bytes(a.file)])), capabilities: [], sampleRate: 48000, quantum: QUANTUM
  })
  await delivered()
  await delivered()
  if (!replies.some(m => m.type === 'ready')) throw new Error(`not ready: ${JSON.stringify(replies)}`)
  for (const [symbol, value] of Object.entries(settings)) node.parameters.get(symbol).setValueAtTime(value, 0)
  for (let block = 0; block < wait; block++) node.render()
  node.port.postMessage({ type: 'events', events: [{ frame: wait * QUANTUM, bytes: new Uint8Array([0x90, 60, 90]) }] })
  await delivered()
  let seed = 7
  const heard = []
  for (let block = 0; block < HEARD; block++) {
    const input = Float32Array.from({ length: QUANTUM }, () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return ((seed / 0x3fffffff) - 1) * 0.2
    })
    heard.push(...(node.render([input, input])[0] ?? []))
  }
  return heard
}

describe('a plugin starts at its settings', () => {
  it('and only plugins that are there are left out', () => {
    expect(Object.keys(CHANGES_WITH_TIME).filter(name => !plugins.some(p => p.name === name))).toEqual([])
  })

  it.each(plugins.filter(p => !(p.name in CHANGES_WITH_TIME)).map(p => [p.name, p]))('%s', async (_name, plugin) => {
    const late = []
    let loudest = 0
    for (const port of plugin.profile.ports.filter(p => !p.trigger)) {
      const value = port.default === port.maximum ? port.minimum : port.maximum
      const atOnce = await play(plugin, { [port.symbol]: value }, 0)
      const settled = await play(plugin, { [port.symbol]: value }, SETTLED)
      loudest = Math.max(loudest, peak(settled))
      const difference = peak(atOnce.map((sample, i) => sample - settled[i]))
      if (difference > Math.max(0.01 * peak(settled), 1e-5)) late.push(`${port.symbol} at ${value}: off by ${difference.toFixed(4)} of ${peak(settled).toFixed(4)}`)
    }
    expect(late).toEqual([])
    expect(loudest, 'nothing was heard, so nothing was compared').toBeGreaterThan(0.001)
  }, 60000)
})
