// tests/web/Chains.test.js
//
// The Kept chains part of the FX window: what it offers for what is on the track, and what it says. The chains are the real library over the
// store's stand-in, with a dispatcher that has no engine, so `use` is a stand-in that records what it was asked; tests/ops/TrackChain.test.js is
// where a chain is really used.
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { createChainShelf } from '../../web/app/Chains.js'
import { createChains } from '../../src/host/Chains.js'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'
import { fakeIndexedDB } from '../host/fakeIndexedDB.js'

const settle = () => new Promise(resolve => setTimeout(resolve, 60))
const EFFECT = { audioInputs: 1, audioOutputs: 1, label: 'Tremolo' }
const SYNTH = { audioInputs: 0, audioOutputs: 1, label: 'Pulse' }

function shelf ({ trackId = 't', plugins = [SYNTH, EFFECT], used = { ok: true, notes: [] } } = {}) {
  const { document, window } = parseHTML('<!doctype html><body></body>')
  const dispatcher = new OpDispatcher()
  dispatcher.apply([{ op: 'addTrack', id: 't' }, ...plugins.map((p, i) => ({ op: 'addNode', id: `n${i}`, track: trackId, pluginIri: `https://x.test/${p.label}/`, label: p.label }))])
  if (trackId === 't' && plugins[0] === SYNTH) dispatcher.apply([{ op: 'setTrack', id: 't', midiInput: 'n0' }])
  const profiles = new Map(plugins.map((p, i) => [`n${i}`, p]))
  dispatcher.engineNode = id => (profiles.has(id) ? { profile: profiles.get(id) } : null)
  const chains = createChains({ iri: 'https://x.test/chains/', indexedDB: fakeIndexedDB() })
  const asked = []
  chains.use = async (d, name, { onLoading, ...options }) => { asked.push([name, options]); onLoading('x', 1, 2); return used }
  const said = []
  const say = text => said.push(text)
  const made = createChainShelf({ document, chains, dispatcher, log: say }, { trackId, run: async (words, work) => { say(words); say(await work(say)) } })
  document.body.append(made.element)
  made.draw(dispatcher.project.nodes)
  const $ = id => document.getElementById(id)
  const keep = async (name, only = false) => {
    $('chain-name').value = name
    $('chain-effects-only').checked = only
    document.querySelector('.fx-keep').dispatchEvent(new window.Event('submit', { cancelable: true }))
    await settle()
  }
  return { $, made, chains, asked, said, keep, dispatcher, document, choices: () => [...$('chain-pick').options].map(o => o.textContent) }
}
const offered = ($, id) => !$(id).hidden && !$(id).closest('[hidden]')

describe('the Kept chains part of the FX window', () => {
  it('offers nothing to use until there is a chain, and then all that can be done with it', async () => {
    const { $, keep, choices, said } = shelf()
    await settle()
    expect(offered($, 'chain-after')).toBe(false)
    await keep('Wobble')
    expect(said.at(-1)).toBe('Kept Wobble: Pulse, Tremolo.')
    expect($('chain-name').value).toBe('')
    expect(choices()).toEqual(['Wobble: Pulse, Tremolo'])
    expect(['chain-after', 'chain-instead', 'chain-forget'].map(id => $(id).getAttribute('aria-label'))).toEqual(['Add after: Wobble', 'Use instead: Wobble', 'Delete: Wobble'])
  })

  it('keeps only the effects where that is asked for, and offers the choice only where it is one', async () => {
    const { $, keep, choices, made, dispatcher } = shelf()
    expect(offered($, 'chain-effects-only')).toBe(true)
    await keep('Just the wobble', true)
    expect(choices()).toEqual(['Just the wobble: Tremolo'])
    dispatcher.apply([{ op: 'removeNode', id: 'n0' }])
    made.draw(dispatcher.project.nodes)
    expect(offered($, 'chain-effects-only')).toBe(false)
    expect($('chain-effects-only').checked).toBe(false)
  })

  it('says why one was not kept, and leaves the name to be mended', async () => {
    const { $, keep, said } = shelf()
    await keep('Wobble')
    await keep('Wobble')
    expect(said.at(-1)).toBe('Not kept: there is already a chain called Wobble.')
    expect($('chain-name').value).toBe('Wobble')
  })

  it('puts one after what is there or in its place, and says what a person should know', async () => {
    const { $, keep, asked, said } = shelf({ used: { ok: true, notes: ['nothing on the track takes its notes now'] } })
    await keep('Wobble')
    $('chain-after').click()
    await settle()
    expect(said.slice(-3)).toEqual(['Loading Wobble…', 'Loading Wobble, 1 of 2…', 'Wobble is on the track. Undo takes it off. Nothing on the track takes its notes now.'])
    $('chain-instead').click()
    await settle()
    expect(asked).toEqual([['Wobble', { trackId: 't', replace: false }], ['Wobble', { trackId: 't', replace: true }]])
  })

  it('says that nothing has changed where one could not be used', async () => {
    const { $, keep, said } = shelf({ used: { ok: false, message: 'Boost: answered 404' } })
    await keep('Wobble')
    $('chain-after').click()
    await settle()
    expect(said.at(-1)).toBe('Wobble was not used, and nothing is changed: Boost: answered 404.')
  })

  it('on an empty track has nothing to keep and nothing to replace', async () => {
    const { $, chains, made } = shelf({ plugins: [] })
    const other = shelf()
    await chains.keep(other.dispatcher, 't', { name: 'Wobble', by: 'bass' })
    await settle()
    made.draw([])
    expect(['chain-keep', 'chain-instead', 'chain-after'].map(id => offered($, id))).toEqual([false, false, true])
    expect($('chain-after').textContent).toBe('Add')
  })

  it('does not offer the master a chain that notes go into', async () => {
    const { chains, choices } = shelf({ trackId: 'master', plugins: [EFFECT] })
    const other = shelf()
    await chains.keep(other.dispatcher, 't', { name: 'Whole' })
    await chains.keep(other.dispatcher, 't', { name: 'Effects', effectsOnly: true })
    await settle()
    expect(choices()).toEqual(['Effects: Tremolo'])
  })

  it('deletes one, says that tracks keep theirs, and stops listening when the window shuts', async () => {
    const { $, keep, said, made, chains, choices, dispatcher } = shelf()
    await keep('Wobble')
    $('chain-forget').click()
    await settle()
    expect(said.at(-1)).toBe('Deleted the kept chain Wobble. Tracks it is on are not touched.')
    expect(offered($, 'chain-after')).toBe(false)
    made.close()
    await chains.keep(dispatcher, 't', { name: 'Later' })
    await settle()
    expect(choices()).toEqual([])
  })
})
