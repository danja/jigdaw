// tests/host/PluginPresets.test.js
import { describe, it, expect } from 'vitest'
import { createPluginPresets } from '../../src/host/PluginPresets.js'
import { createKeptStore } from '../../src/host/KeptStore.js'
import { fakeIndexedDB } from './fakeIndexedDB.js'

/** Two instances of one plugin and one of another, each with what it is set to. */
function setup () {
  const held = {
    one: { plugin: 'https://x.test/trem/', settings: { depth: 0.2 }, state: null },
    two: { plugin: 'https://x.test/trem/', settings: { depth: 0.9 }, state: 'words' },
    synth: { plugin: 'https://x.test/synth/', settings: { cutoff: 400 }, state: null }
  }
  const set = []
  const dispatcher = {
    project: { node: id => (held[id] ? { pluginIri: held[id].plugin } : null) },
    getPluginSettings: async id => (held[id] ? { ok: true, ...held[id] } : { ok: false, kind: 'change', message: `no such node: ${id}` }),
    setPluginSettings: async (...args) => { set.push(args); return { ok: true, changed: ['depth'] } }
  }
  const indexedDB = fakeIndexedDB()
  return { presets: createPluginPresets({ indexedDB }), dispatcher, set, indexedDB }
}

describe('plugin presets', () => {
  it('are kept for a plugin, so another may use the name, and listed with who kept them', async () => {
    const { presets, dispatcher } = setup()
    expect(await presets.keep(dispatcher, 'one', { name: ' Warm  one ' })).toMatchObject({ ok: true, name: 'Warm one' })
    expect(await presets.keep(dispatcher, 'synth', { name: 'Warm one', by: 'bass' })).toMatchObject({ ok: true })
    expect(await presets.list('https://x.test/trem/')).toEqual([{ name: 'Warm one', plugin: 'https://x.test/trem/', settings: { depth: 0.2 }, by: null }])
    expect((await presets.list()).map(p => [p.plugin, p.by])).toEqual([['https://x.test/trem/', null], ['https://x.test/synth/', 'bass']])
  })

  it('go on another instance, with what the plugin held', async () => {
    const { presets, dispatcher, set } = setup()
    await presets.keep(dispatcher, 'two', { name: 'Deep' })
    expect(await presets.use(dispatcher, 'one', 'Deep')).toMatchObject({ ok: true })
    expect(set).toEqual([['one', { settings: { depth: 0.9 }, state: 'words' }, { label: 'Use preset Deep' }]])
    expect(await presets.use(dispatcher, 'synth', 'Deep')).toMatchObject({ ok: false, message: 'this plugin has no preset called Deep' })
    expect(await presets.use(dispatcher, 'gone', 'Deep')).toMatchObject({ ok: false, message: 'no such node: gone' })
  })

  it('are not kept over one another, nor without a name', async () => {
    const { presets, dispatcher } = setup()
    await presets.keep(dispatcher, 'one', { name: 'Deep' })
    expect(await presets.keep(dispatcher, 'two', { name: 'Deep' })).toMatchObject({ ok: false, message: 'this plugin already has a preset called Deep' })
    expect((await presets.list())[0].settings).toEqual({ depth: 0.2 })
    expect(await presets.keep(dispatcher, 'one', { name: ' ' })).toMatchObject({ ok: false, message: 'a preset needs a name' })
    expect(await presets.keep(dispatcher, 'gone', { name: 'X' })).toMatchObject({ ok: false, message: 'no such node: gone' })
  })

  it('are deleted for the one plugin, and whoever shows them is told', async () => {
    const { presets, dispatcher } = setup()
    let told = 0
    const stop = presets.subscribe(() => told++)
    await presets.keep(dispatcher, 'one', { name: 'Warm' })
    await presets.keep(dispatcher, 'synth', { name: 'Warm' })
    await presets.remove('https://x.test/trem/', 'Warm')
    expect((await presets.list()).map(p => p.plugin)).toEqual(['https://x.test/synth/'])
    expect(await presets.use(dispatcher, 'synth', 'Warm')).toMatchObject({ ok: true })
    stop()
    await presets.remove('https://x.test/synth/', 'Warm')
    expect(told).toBe(3)
  })
})

describe('what is kept for something', () => {
  it('is apart from the same name kept for nothing', async () => {
    const store = createKeptStore({ database: 'd', store: 's', what: 'a thing', indexedDB: fakeIndexedDB() })
    await store.save('X', { is: 'plain' })
    await store.save('X', { is: 'for a' }, { of: 'a' })
    expect([(await store.get('X')).is, (await store.get('X', { of: 'a' })).is, await store.get('X', { of: 'b' })]).toEqual(['plain', 'for a', null])
    await store.remove('X')
    expect((await store.list()).map(e => e.of)).toEqual(['a'])
    expect((await store.get('X', { of: 'a' })).is).toBe('for a')
  })
})
