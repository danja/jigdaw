// tests/web/Palette.test.js
//
// What Find an action lists, gathered from the real page: everything in the bars, and nothing that cannot act. And the shortcuts it shows, each
// of which must be the one that does the same.
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { CONTROL_KEYS, KEY_ACTIONS, TAB_KEYS, createPaletteOpener } from '../../web/app/Palette.js'
import { shortcutActions } from '../../web/app/ShortcutActions.js'
import { shortcutFor } from '../../web/app/Shortcuts.js'
import { attachMenu } from '../../src/ui/ContextMenu.js'
import { FROM } from '../../src/ui/Show.js'
import { KEY_ROWS } from '../../src/ui/KeyTable.js'

const html = readFileSync(resolve(import.meta.dirname, '../../web/index.html'), 'utf8')
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

function studio ({ step = 'advanced', plugins = async () => ({ results: [] }), tracks = [], markers = [], chains = { list: async () => [] } } = {}) {
  const { document, window } = parseHTML(html)
  window.HTMLElement.prototype.showModal = function () { this.open = true }
  window.HTMLElement.prototype.close = function () { this.open = false }
  let active = document.body
  Object.defineProperty(document, 'activeElement', { get: () => active })
  window.HTMLElement.prototype.focus = function () { active = this }
  // web/app.js builds the tabs, so the page as it is written has none.
  for (const selector of Object.keys(FROM).filter(name => name.startsWith('#tab-'))) {
    const tab = document.createElement('button')
    tab.id = selector.slice(1)
    tab.setAttribute('role', 'tab')
    tab.textContent = selector.slice(5)
    document.getElementById('tabs-mount').append(tab)
  }
  for (const [selector, from] of Object.entries(FROM)) for (const element of document.querySelectorAll(selector)) element.dataset.from = from
  const did = []
  const asked = []
  const ctx = {
    document,
    $: id => document.getElementById(id),
    log: (message, kind) => did.push([kind, message]),
    show: { step },
    tabs: { select: id => did.push(['tab', id]) },
    layout: { showBrowser: () => did.push(['browser']) },
    transport: { seek: beat => did.push(['seek', beat]) },
    loading: { loadPlugin: async iri => did.push(['load', iri]) },
    browser: { catalogue: () => ({ search: args => { asked.push(args); return plugins() } }) },
    rack: { trackLabel: track => track.label },
    chains,
    dispatcher: { project: { tracks, markers } }
  }
  const opener = createPaletteOpener(ctx, { actions: Object.fromEntries(KEY_ACTIONS.map(({ name }) => [name, () => did.push(['key', name])])) })
  opener.mount()
  const rows = () => [...document.querySelectorAll('[role="option"]')]
  const find = text => {
    const field = document.getElementById('palette-find')
    field.value = text
    field.dispatchEvent(new window.Event('input'))
    return rows().map(row => row.querySelector('.palette-name').textContent)
  }
  const focus = element => { active = element; element.dispatchEvent(new window.Event('focusin', { bubbles: true })) }
  return { ctx, document, window, opener, did, asked, rows, find, focus, run: text => { find(text); rows()[0].click() } }
}

describe('kept chains in Find an action', () => {
  it('are each added to a new track, which is then the selected one, and say why when one is not', async () => {
    const asked = []
    let answer = { ok: true, trackId: 't9' }
    const chains = { list: async () => [{ name: 'Dusty keys', plugins: ['Pulse', 'Mop'] }], use: async (d, name) => { asked.push([d, name]); return answer } }
    const { ctx, opener, rows, did } = studio({ chains })
    ctx.runtime = { ensureRunning: async () => 'the dispatcher' }
    ctx.selection = { set: (...args) => did.push(['select', ...args]) }
    for (const expected of [['select', 'track', ['t9']], ['error', 'Dusty keys was not added: Mop: answered 404']]) {
      opener.open()
      await tick()
      const row = rows().find(r => r.textContent.includes('Add Dusty keys'))
      expect(row.textContent).toContain('kept chain, new track')
      row.click()
      await tick()
      expect(did).toContainEqual(expected)
      answer = { ok: false, message: 'Mop: answered 404' }
    }
    expect(asked[0]).toEqual(['the dispatcher', 'Dusty keys'])
  })
})

describe('what is listed', () => {
  it('is every button in the bars that can act, by its name', () => {
    const { document, opener, find } = studio()
    const could = [...document.querySelectorAll('.transport button')].filter(b => !b.disabled && !b.hidden && !['palette-open', 'position'].includes(b.id))
    expect(could.length).toBeGreaterThan(15)
    opener.open()
    for (const button of could) expect(find(button.textContent.trim()), button.id).toContain(button.textContent.trim())
    expect(find('go position')).toEqual(['Go to a position'])
  })
  it('is not one that cannot act, nor its own button', () => {
    const { opener, find } = studio()
    opener.open()
    expect(find('undo')).toEqual([])
    expect(find('install app')).toEqual([])
    expect(find('find an action')).toEqual([])
  })
  it('says where a button is that the step leaves out, and still presses it', () => {
    const { document, opener, find, run, did } = studio({ step: 'simple' })
    document.getElementById('export-stems').addEventListener('click', () => did.push(['stems']))
    opener.open()
    expect(find('stems')).toEqual(['Stems · drawn in Advanced'.replace('· ', '')])
    expect(find('export midi')).toEqual(['Export MIDI drawn in Standard'])
    run('stems')
    expect(did).toEqual([['stems']])
  })
  it('goes to a field, putting what holds it on the screen first', async () => {
    const { document, opener, run, did } = studio()
    opener.open()
    run('theme')
    expect(did).toEqual([['tab', 'settings']])
    expect(document.activeElement.id).toBe('theme-choice')
    opener.open()
    run('bridge token')
    expect(document.getElementById('bridge').open).toBeTruthy()
  })
  it('leaves out a field the step does not draw, which could not take the focus', () => {
    const { opener, find } = studio({ step: 'simple' })
    opener.open()
    expect(find('time signature')).toEqual([])
    expect(find('tempo beats')).toHaveLength(1)
  })
  it('leaves out a field on a tab the step does not draw, and lists it where it does', () => {
    for (const [step, listed] of [['simple', []], ['standard', ['Theme Settings']]]) {
      const { opener, find } = studio({ step })
      opener.open()
      expect(find('theme settings')).toEqual(listed)
    }
  })
})

describe('opening it twice', () => {
  it('keeps the one that is open', () => {
    const { document, opener } = studio()
    opener.open()
    const first = document.querySelector('.palette')
    opener.open()
    expect([...document.querySelectorAll('.palette')]).toEqual([first])
  })
  it('opens again after Escape, though the browser has shut the first and not yet said so', () => {
    const { document, opener } = studio()
    opener.open()
    const first = document.querySelector('.palette')
    // Chrome closes the dialog at once and fires `close` in a later task.
    first.open = false
    opener.open()
    const all = [...document.querySelectorAll('.palette')]
    expect(all).toHaveLength(1)
    expect(all[0]).not.toBe(first)
    expect(all[0].open).toBe(true)
  })
})

describe('the panels', () => {
  function withPanels (step) {
    const s = studio({ step })
    const put = (id, markup) => { const holder = s.document.createElement('div'); holder.innerHTML = markup; s.document.getElementById(id).append(holder); return holder }
    put('mixer-panel', '<div role="group" aria-label="Bass channel"><label>Pan <input type="range"></label></div><button class="fx-toggle" aria-label="Edit FX chain for Bass">FX</button>')
    put('launcher-panel', '<button class="launcher-scene" aria-label="Launch scene 2">2</button><button class="launcher-cell">Bass, scene 1</button>')
    s.roll = put('arrangement-panel', '<section class="piano-roll"><div class="piano-roll-tools"><button id="roll-quantize">Quantize</button><button id="roll-legato" disabled>Legato</button></div></section>').firstChild
    for (const b of s.document.querySelectorAll('.fx-toggle, .launcher-scene, #roll-quantize')) b.addEventListener('click', () => s.did.push([b.textContent]))
    return s
  }
  it('list their own buttons, show the panel and press them, whichever tab is open', () => {
    const { opener, find, run, did } = withPanels('advanced')
    opener.open()
    expect(find('fx bass')).toEqual(['Edit FX chain for Bass mixer'])
    run('fx bass')
    opener.open()
    run('launch 2')
    expect(did).toEqual([['tab', 'mixer'], ['FX'], ['tab', 'launcher'], ['2']])
  })
  it('say which channel a field is in, and leave out what repeats for every cell', () => {
    const { opener, find } = withPanels('advanced')
    opener.open()
    expect(find('pan bass')).toEqual(['Pan Bass channel'])
    expect(find('scene 1')).toEqual([])
  })
  it('list the piano roll only while it is open, with its own key', () => {
    const { opener, find, rows, roll, document } = withPanels('advanced')
    opener.open()
    expect(find('quantize')).toEqual(['Quantize piano roll'])
    expect(rows()[0].querySelector('kbd').textContent).toBe('Q')
    expect(KEY_ROWS.some(row => row.scope === 'roll' && /Quantize/.test(row.does) && row.press[0].key === 'q')).toBe(true)
    expect(find('legato')).toEqual([])
    document.querySelector('.palette button').click()
    roll.hidden = true
    opener.open()
    expect(find('quantize')).toEqual([])
  })
  it('press a button of a tab the step leaves out without going to the tab', () => {
    const { opener, find, run, did } = withPanels('simple')
    opener.open()
    expect(find('launch 2')).toEqual(['Launch scene 2 launcher, drawn in Standard'])
    run('launch 2')
    expect(did).toEqual([['2']])
  })
})

describe('the thing being worked on, the tracks and the markers', () => {
  function withTracks () {
    const s = studio({ tracks: [{ id: 't1', label: 'Bass' }, { id: 't2', label: 'Kit' }], markers: [{ id: 'm', atBeat: 16, label: 'Chorus' }] })
    for (const [id, name] of [['t1', 'Bass'], ['t2', 'Kit']]) {
      const holder = s.document.createElement('div')
      holder.setAttribute('aria-label', `${name} controls, Instrument track`)
      holder.innerHTML = `<button id="show-track-${id}">${name}</button>`
      attachMenu(holder, {}, () => [{ label: 'Mute', checked: false, run: () => s.did.push(['mute', name]) }, '-', { label: 'Duplicate track', hint: 'Ctrl+D', run: () => s.did.push(['copy', name]) }])
      s.document.body.append(holder)
    }
    return s
  }
  it('offers each track\'s menu under the track\'s name', () => {
    const { opener, find, run, did } = withTracks()
    opener.open()
    expect(find('mute')).toEqual(['Mute Bass', 'Mute Kit'])
    run('duplicate kit')
    expect(did).toEqual([['copy', 'Kit']])
  })
  it('puts the menu of what has the focus first, once, from the key or from the button', () => {
    for (const button of [false, true]) {
      const { document, opener, rows, focus, find } = withTracks()
      focus(document.getElementById('show-track-t2'))
      if (button) focus(document.getElementById('palette-open'))
      opener.open()
      expect(rows()[0].textContent).toBe('Mute Kit Off')
      expect(find('mute')).toEqual(['Mute Kit', 'Mute Bass'])
    }
  })
  it('goes to a marker', () => {
    const { opener, run, did } = withTracks()
    opener.open()
    run('chorus')
    expect(did).toEqual([['seek', 16]])
  })
})

describe('the plugins', () => {
  const results = [{ iri: 'x:crunch', label: 'Crunch', web: true, comment: 'Distortion' }, { iri: 'x:native', label: 'Native', web: false }]
  it('are asked for once, whole, so nothing typed is sent, and only those that run here are offered', async () => {
    const { opener, find, run, did, asked, document } = studio({ plugins: async () => ({ results }) })
    opener.open()
    await tick()
    expect(find('native')).toEqual([])
    run('add crunch')
    expect(did).toEqual([['load', 'x:crunch']])
    expect(document.querySelector('.palette')).toBeNull()
    opener.open()
    await tick()
    expect(find('distortion')).toEqual(['Add Crunch plugin'])
    expect(asked).toHaveLength(1)
    expect(asked[0]).not.toHaveProperty('text')
  })
  it('are asked for again after a failure, which is said and takes nothing else away', async () => {
    const { opener, find, did, asked, document } = studio({ plugins: async () => { throw new Error('no network') } })
    opener.open()
    await tick()
    expect(did).toEqual([['error', 'The plugins could not be listed: no network']])
    expect(find('save')).toContain('Save')
    document.querySelector('.palette button').click()
    opener.open()
    expect(asked).toHaveLength(2)
  })
})

describe('the shortcuts shown', () => {
  const pressOf = hint => {
    const parts = hint.split('+').filter((p, i, all) => p !== '' || all.length === 1)
    const key = hint === '+' ? '+' : parts.at(-1)
    return { key: key === 'Space' ? ' ' : key.length === 1 && !hint.includes('Shift') ? key.toLowerCase() : key, ctrlKey: hint.includes('Ctrl+'), altKey: hint.includes('Alt+'), shiftKey: hint.includes('Shift+') }
  }
  const { document } = parseHTML(html)
  // What each named action presses, from the page's own list of them.
  const pressed = name => {
    let id = null
    shortcutActions({ document, log () {}, $: found => ({ click () { id = found } }), transport: { playing: () => false } })[name]()
    return id
  }
  const BY_NAME = { marker: 'addMarker', region: 'addRegion', zoomIn: 'zoomIn', zoomOut: 'zoomOut', rewind: 'goStart', panic: 'panic' }

  it.each(Object.entries(CONTROL_KEYS))('%s is %s', (id, hint) => {
    const event = pressOf(hint)
    const found = shortcutFor(event)
    if (id in BY_NAME) expect(found).toEqual([BY_NAME[id]])
    else if (found) expect(pressed(found[0])).toBe(id)
    // Keys with a handler of their own: tests/ui/KeyTable.test.js fires each listed one at it.
    else expect(KEY_ROWS.some(row => row.scope === 'everywhere' && row.press.some(p => p.key.toLowerCase() === event.key.toLowerCase() && Boolean(p.ctrlKey) === event.ctrlKey))).toBe(true)
  })
  it.each(KEY_ACTIONS.map(a => [a.label, a]))('%s has its own key', (label, { name, key }) => {
    expect(shortcutFor(pressOf(key))).toEqual([name])
  })
  it('leaves no key whose action cannot be found by name', () => {
    expect(shortcutFor(pressOf(TAB_KEYS.mixer))).toEqual(['showMixer'])
    // The markers are listed by their names, and Find an action is this.
    const known = new Set([...KEY_ACTIONS.map(a => a.name), ...Object.values(BY_NAME), 'playStop', 'toggleLoop', 'record', 'save', 'open', 'showMixer', 'goToMarker', 'findAction'])
    expect(Object.keys(shortcutActions({ document, $: () => ({}) })).filter(name => !known.has(name))).toEqual([])
  })
})
