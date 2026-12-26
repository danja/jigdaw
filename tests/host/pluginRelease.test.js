// tests/host/pluginRelease.test.js
//
// A plugin taken out of a session lets its WebAssembly memory go (messaging.md section 1.2: `dispose` means release
// everything). Chrome gives a page about 125 memories of any size, so a session that swaps plugins runs out of them if a
// processor keeps its module. It walks every plugin folder with a module, new ones included.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { resolve } from 'node:path'
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { PluginLoader } from '../../src/host/PluginLoader.js'
import { detectCapabilities } from '../../src/host/Capabilities.js'
import { Engine } from '../../src/engine/Engine.js'
import { parseText } from '../../src/rdf/parse.js'
import { shapeValidatorFromFile } from '../../src/validate/files.js'
import { OfflineContext, OfflineWorkletNode, sitePlugins } from '../../src/testing/OfflineHost.js'

const root = resolve(import.meta.dirname, '../..')
const SITE = 'https://site.test/'
const plugins = readdirSync(resolve(root, 'plugins')).filter(name => {
  const profile = resolve(root, 'plugins', name, 'profile.json')
  return existsSync(profile) && JSON.parse(readFileSync(profile, 'utf8')).resources?.module
})

/** The paths under `value` that reach one of `memories`, by the exports, the memory or a view of its buffer. */
function holding (value, memories, path = 'processor', seen = new Set()) {
  if (value === null || typeof value !== 'object' || seen.has(value)) return []
  seen.add(value)
  const buffer = ArrayBuffer.isView(value) ? value.buffer : value
  if (memories.some(m => m === value || m.buffer === buffer)) return [path]
  if (ArrayBuffer.isView(value)) return []
  return Reflect.ownKeys(value).flatMap(key => holding(value[key], memories, `${path}.${String(key)}`, seen))
}

describe('a plugin that is removed', () => {
  const RealInstance = WebAssembly.Instance
  let memories = []
  let engine

  beforeAll(async () => {
    WebAssembly.Instance = function (module, imports) {
      const instance = new RealInstance(module, imports)
      memories.push(instance.exports.memory)
      return instance
    }
    const site = sitePlugins(SITE, resolve(root, 'plugins'))
    const loader = new PluginLoader({
      fetch: site.fetch, parse: parseText, validator: await shapeValidatorFromFile(resolve(root, 'vocabs/shapes.ttl')),
      capabilities: detectCapabilities({ WebAssembly }), processorUrl: site.processorUrl
    })
    engine = new Engine({ context: new OfflineContext({ sampleRate: 48000 }), loader, AudioWorkletNode: OfflineWorkletNode })
  })
  afterAll(() => { WebAssembly.Instance = RealInstance })

  it('is looked for among all of them', () => { expect(plugins.length).toBeGreaterThan(20) })

  it.each(plugins)('%s keeps nothing of its module, and is silent', async name => {
    memories = []
    const { id, node } = await engine.addPlugin(`${SITE}plugins/${name}/`)
    expect(memories).toHaveLength(1)
    expect(holding(node.processor, memories), 'it holds its module while it is loaded').not.toEqual([])
    engine.remove(id)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(holding(node.processor, memories)).toEqual([])
    const out = node.render()
    for (const channel of out) expect(channel.every(x => x === 0)).toBe(true)
  })
})
