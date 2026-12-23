// tests/web/PluginPresets.test.js
//
// The bar above a plugin's controls: what it offers for what is kept and what the plugin is set to. The library is the real one over the store's
// stand-in, and the dispatcher has no engine, so its settings go through the model alone; tests/ops/PluginSettings.test.js has real plugins.
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { createPresetBars } from '../../web/app/PluginPresets.js'
import { createPluginPresets } from '../../src/host/PluginPresets.js'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'
import { fakeIndexedDB } from '../host/fakeIndexedDB.js'

const settle = () => new Promise(resolve => setTimeout(resolve, 60))
const TREM = { label: 'Tremolo', ports: [{ symbol: 'depth', defaultValue: 0.5 }, { symbol: 'reset', defaultValue: 0, trigger: true }] }

function page () {
  const { document, window } = parseHTML('<!doctype html><body></body>')
  const dispatcher = new OpDispatcher()
  dispatcher.apply([{ op: 'addTrack', id: 't' }, ...['n0', 'n1'].map(id => ({ op: 'addNode', id, track: 't', pluginIri: 'https://x.test/trem/', label: 'Tremolo' }))])
  dispatcher.engineNode = () => ({ profile: TREM })
  const log = []
  const presets = createPluginPresets({ indexedDB: fakeIndexedDB() })
  const bars = createPresetBars({ document, dispatcher, presets, log: (...args) => log.push(args) })
  dispatcher.subscribe(event => { if (event.type === 'compare' || event.type === 'changed') bars.draw() })
  const add = (id, scope = id) => { const bar = bars.create(id, scope); document.body.append(bar.element); bars.show(bar); return bar }
  const $ = id => document.getElementById(id)
  const change = (id, value) => { const e = $(id); e.options[Number(value)].selected = true; e.dispatchEvent(new window.Event('change')) }
  const save = async (scope, name) => {
    $(`${scope}-preset-save`).click()
    $(`${scope}-preset-name`).value = name
    $(`${scope}-preset-name`).closest('form').dispatchEvent(new window.Event('submit', { cancelable: true }))
    await settle()
  }
  const chosen = scope => [...$(`${scope}-preset`).options].find(o => o.selected).textContent
  const says = scope => $(scope + '-preset').parentNode.querySelector('.preset-status').textContent
  return { $, dispatcher, presets, add, change, save, chosen, says, log, window, depth: id => dispatcher.project.node(id).settings.get('depth') }
}
const shown = e => !e.hidden && !e.closest('[hidden]')

describe('the presets of a plugin', () => {
  it('offers only to save where there is none', async () => {
    const { $, add } = page()
    add('n0')
    await settle()
    expect(['preset', 'preset-delete', 'preset-name', 'compare-copy'].filter(id => shown($(`n0-${id}`)))).toEqual([])
    expect(['preset-save', 'compare-A', 'compare-B'].every(id => shown($(`n0-${id}`)))).toBe(true)
  })

  it('saves one, names it while the plugin is set to it, and offers it on another of the same plugin', async () => {
    const { $, add, save, chosen, says, dispatcher, change, depth } = page()
    add('n0'); add('n1')
    dispatcher.setParameter('n0', 'depth', 0.9)
    await save('n0', 'Deep')
    expect(says('n0')).toBe('Saved Deep, for any Tremolo in this browser.')
    expect([shown($('n0-preset-name')), chosen('n0'), chosen('n1')]).toEqual([false, 'Deep', 'Presets'])
    expect([shown($('n0-preset-delete')), shown($('n1-preset-delete'))]).toEqual([true, false])
    expect($('n0-preset-delete').getAttribute('aria-label')).toBe('Delete the preset Deep')
    change('n1-preset', '1')
    await settle()
    expect([depth('n1'), chosen('n1')]).toEqual([0.9, 'Deep'])
    dispatcher.setParameter('n1', 'depth', 0.4)
    expect(chosen('n1')).toBe('Presets')
  })

  it('says why one was not saved and leaves the name to be mended, and Escape gives up without shutting what it is in', async () => {
    const { $, add, save, says, window } = page()
    add('n0')
    await save('n0', 'Deep')
    await save('n0', 'Deep')
    expect(says('n0')).toBe('Not saved: this plugin already has a preset called Deep.')
    expect([shown($('n0-preset-name')), $('n0-preset-name').value]).toEqual([true, 'Deep'])
    let reached = false
    $('n0-preset').closest('body').addEventListener('keydown', () => { reached = true })
    const escape = Object.assign(new window.Event('keydown', { bubbles: true, cancelable: true }), { key: 'Escape' })
    $('n0-preset-name').dispatchEvent(escape)
    expect([shown($('n0-preset-name')), $('n0-preset-name').value, reached]).toEqual([false, '', false])
  })

  it('deletes the one it is on, everywhere', async () => {
    const { $, add, save, says } = page()
    add('n0'); add('n0', 'dock')
    await save('n0', 'Deep')
    expect(shown($('dock-preset'))).toBe(true)
    $('n0-preset-delete').click()
    await settle()
    expect(says('n0')).toBe('Deleted the preset Deep. What the plugin is set to is not touched.')
    expect([shown($('n0-preset')), shown($('dock-preset'))]).toEqual([false, false])
  })
})

describe('A and B', () => {
  const pressed = ($, scope) => ['A', 'B'].filter(side => $(`${scope}-compare-${side}`).getAttribute('aria-pressed') === 'true')

  it('start at A, are the same wherever the plugin is shown, and offer to copy once there are two', async () => {
    const { $, add, dispatcher, depth, says } = page()
    add('n0'); add('n0', 'dock'); add('n1')
    expect([pressed($, 'n0'), pressed($, 'n1')]).toEqual([['A'], ['A']])
    $('n0-compare-B').click()
    await settle()
    expect([pressed($, 'n0'), pressed($, 'dock'), pressed($, 'n1')]).toEqual([['B'], ['B'], ['A']])
    expect([$('n0-compare-copy').textContent, shown($('n1-compare-copy'))]).toEqual(['Copy to A', false])
    dispatcher.setParameter('n0', 'depth', 0.9)
    $('dock-compare-A').click()
    await settle()
    expect([depth('n0'), pressed($, 'n0')]).toEqual([0.5, ['A']])
    $('n0-compare-copy').click()
    await settle()
    expect(says('n0')).toBe('A and B are the same now.')
    $('n0-compare-B').click()
    await settle()
    expect([depth('n0'), pressed($, 'n0')]).toEqual([0.5, ['B']])
  })
})
