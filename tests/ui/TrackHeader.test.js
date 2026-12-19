// tests/ui/TrackHeader.test.js
import { describe, it, expect, beforeEach } from 'vitest'
import { parseHTML } from 'linkedom'
import { createTrackHeader } from '../../src/ui/TrackHeader.js'

let document
let window
beforeEach(() => { ({ document, window } = parseHTML('<!doctype html><body></body>')) })
const event = (type, props = {}) => {
  const e = new window.Event(type, { bubbles: true, cancelable: true })
  for (const [k, v] of Object.entries(props)) Object.defineProperty(e, k, { value: v })
  return e
}

function build ({ withFx = false } = {}) {
  const calls = []
  const rec = name => (...args) => calls.push([name, ...args])
  const header = createTrackHeader(document, { id: 't1', onSelect: rec('select'), onAdd: rec('add'), onAddAudio: rec('addAudio'), onChannel: rec('channel'), onMove: rec('move'), onArm: rec('arm'), ...(withFx ? { onFx: rec('fx') } : {}) })
  document.body.append(header.element)
  const state = { label: 'Bass', channel: { gain: 1, pan: 0, muted: false, soloed: false }, mixable: true, silent: false, at: 8, where: 'bar 3 beat 1' }
  header.update(state)
  return { header, calls, state, $: id => document.getElementById(id) }
}

describe('a track header', () => {
  it('leads the name\'s tooltip with the whole name, which a small lane may cut short', () => {
    const { $ } = build()
    expect($('show-track-t1').title).toMatch(/^Bass\. Alt with Up or Down moves this track/)
  })

  it('says the kind of track in words, and leaves it out when the ports say nothing', () => {
    const { header, state, $ } = build()
    const shown = () => $('show-track-t1').closest('.timeline-head').querySelector('.head-kind')
    expect(shown().hidden).toBe(true)
    header.update({ ...state, kind: 'instrument' })
    expect(shown().hidden).toBe(false)
    expect(shown().textContent).toBe('Instrument')
    expect(header.element.getAttribute('aria-label')).toBe('Bass controls, Instrument track')
    header.update({ ...state, kind: null })
    expect(shown().hidden).toBe(true)
    expect(header.element.getAttribute('aria-label')).toBe('Bass controls')
  })


  it('names each control for the track it belongs to, and says its value as text', () => {
    const { $ } = build()
    expect($('head-t1-muted').getAttribute('aria-label')).toBe('Mute Bass')
    expect($('head-t1-gain').getAttribute('aria-label')).toBe('Level, Bass')
    expect($('head-t1-gain').getAttribute('aria-valuetext')).toBe('0.0 decibels')
    expect($('head-t1-pan').getAttribute('aria-valuetext')).toBe('centre')
    expect($('add-clip-t1').getAttribute('aria-label')).toBe('Add a MIDI clip to Bass at bar 3 beat 1')
  })

  it('draws level and pan as small knobs in the one row with mute and solo', () => {
    const { $ } = build()
    const row = $('head-t1-muted').parentElement
    expect(row.className).toBe('head-mix')
    for (const id of ['head-t1-soloed', 'head-t1-gain', 'head-t1-pan']) expect(row.contains($(id)), id).toBe(true)
    // A knob is still a range input underneath, so the keys and the screen reader's value come with it.
    expect($('head-t1-gain').type).toBe('range')
    expect($('head-t1-gain').closest('.dial')).not.toBeNull()
    expect($('head-t1-pan').closest('.dial').classList.contains('head-dial')).toBe(true)
    // And a hover says what the knob is set to.
    expect($('head-t1-pan').closest('.dial').title).toBe('Pan centre')
  })

  it('puts an FX button after Solo that is there only for a track with plugins, and says what it will do', () => {
    const { header, state, $, calls } = build({ withFx: true })
    const row = $('head-t1-soloed').parentElement
    expect([...row.children].indexOf($('head-t1-fx'))).toBe([...row.children].indexOf($('head-t1-soloed')) + 1)
    expect($('head-t1-fx').hidden).toBe(true)
    header.update({ ...state, fxCount: 2 })
    expect($('head-t1-fx').hidden).toBe(false)
    expect($('head-t1-fx').getAttribute('aria-label')).toBe('Show the plugins of Bass')
    expect($('head-t1-fx').getAttribute('aria-pressed')).toBe('false')
    $('head-t1-fx').dispatchEvent(event('click'))
    expect(calls).toContainEqual(['fx', 't1'])
    header.update({ ...state, fxCount: 2, fx: true })
    expect($('head-t1-fx').getAttribute('aria-pressed')).toBe('true')
    expect($('head-t1-fx').getAttribute('aria-label')).toBe('Hide the plugins of Bass')
  })

  it('has no FX button where the page cannot show plugins', () => {
    const { $ } = build()
    expect($('head-t1-fx')).toBeNull()
  })

  it('sends only the part that changed, once per movement', () => {
    const { $, calls } = build()
    $('head-t1-muted').dispatchEvent(event('click'))
    $('head-t1-soloed').dispatchEvent(event('click'))
    $('head-t1-muted').dispatchEvent(event('click'))
    const level = $('head-t1-gain'); level.value = '0.5'; level.dispatchEvent(event('input'))
    const pan = $('head-t1-pan'); pan.value = '-0.25'; pan.dispatchEvent(event('input'))
    expect(calls).toEqual([
      ['channel', 't1', { muted: true }], ['channel', 't1', { soloed: true }], ['channel', 't1', { muted: false }],
      ['channel', 't1', { gain: 0.5 }], ['channel', 't1', { pan: -0.25 }]
    ])
    expect($('head-t1-pan').getAttribute('aria-valuetext')).toBe('25% left')
  })

  it('shows the pressed state as aria-pressed, from the model, and not by colour alone', () => {
    const { header, state, $ } = build()
    header.update({ ...state, channel: { ...state.channel, muted: true } })
    expect($('head-t1-muted').getAttribute('aria-pressed')).toBe('true')
    expect($('head-t1-soloed').getAttribute('aria-pressed')).toBe('false')
  })

  it('leaves the mix controls out for a track with nothing to hear, rather than disabling them', () => {
    const { header, state } = build()
    header.update({ ...state, mixable: false })
    expect(header.element.querySelector('.head-mix').hidden).toBe(true)
    expect(header.element.querySelectorAll('[disabled]')).toHaveLength(0)
  })

  it('says when solo has silenced it, in words', () => {
    const { header, state } = build()
    header.update({ ...state, silent: true })
    expect(header.element.getAttribute('aria-label')).toBe('Bass controls, silent')
    expect(header.element.querySelector('.head-silent').hidden).toBe(false)
  })

  it('does not move a slider that has the focus, since the person is holding it', () => {
    const { header, state, $ } = build()
    const level = $('head-t1-gain')
    // linkedom's focus() does not move activeElement, which a browser's does.
    Object.defineProperty(document, 'activeElement', { value: level, configurable: true })
    level.value = '0.7'
    header.update({ ...state, channel: { ...state.channel, gain: 1 } })
    expect(level.value).toBe('0.7')
  })

  it('selects the track from its name, and adds a clip where the timeline last said', () => {
    const { header, state, calls, $ } = build()
    $('show-track-t1').dispatchEvent(event('click'))
    $('add-clip-t1').dispatchEvent(event('click'))
    header.update({ ...state, at: 12 })
    $('add-audio-t1').dispatchEvent(event('click'))
    expect(calls).toEqual([['select', 't1', { toggle: false }], ['add', 't1', 8], ['addAudio', 't1', 12]])
  })

  it('says a selected track is selected, in text and not only style', () => {
    const { header, state, $ } = build()
    header.update({ ...state, selected: true })
    expect($('show-track-t1').getAttribute('aria-pressed')).toBe('true')
    expect($('show-track-t1').getAttribute('aria-label')).toBe('Select Bass')
    expect(header.element.classList.contains('selected')).toBe(true)
  })

  it('moves the track with Alt and the arrow keys, and ignores the arrows alone', () => {
    const { calls, $ } = build()
    $('show-track-t1').dispatchEvent(event('keydown', { key: 'ArrowUp', altKey: true }))
    $('show-track-t1').dispatchEvent(event('keydown', { key: 'ArrowDown', altKey: true }))
    $('show-track-t1').dispatchEvent(event('keydown', { key: 'ArrowDown' }))
    $('show-track-t1').dispatchEvent(event('keydown', { key: 'a', altKey: true }))
    expect(calls).toEqual([['move', 't1', -1], ['move', 't1', 1]])
  })

  it('carries its colour and size for the timeline to style, and drops them when cleared', () => {
    const { header, state } = build()
    header.update({ ...state, color: '#3e8ef7', size: 'small' })
    expect(header.element.style.getPropertyValue('--track-color')).toBe('#3e8ef7')
    expect(header.element.dataset.size).toBe('small')
    header.update({ ...state, color: null })
    expect(header.element.style.getPropertyValue('--track-color')).toBe('')
  })

  it('says how late the track is when it is late, and says nothing when it is not', () => {
    const { header, state } = build()
    const shown = () => { const p = header.element.querySelector('.head-latency'); return p.hidden ? null : p.textContent }
    expect(shown()).toBeNull()
    header.update({ ...state, latency: { frames: 2047, alignFrames: 0, rate: 48000 } })
    expect(shown()).toBe('Latency 2047 frames, 42.6 ms')
    header.update({ ...state, latency: { frames: 512, alignFrames: 0, rate: null } })
    expect(shown()).toBe('Latency 512 frames')
    header.update({ ...state, latency: { frames: 0, alignFrames: 0, rate: 48000 } })
    expect(shown()).toBeNull()
  })

  it('says how much a track is delayed to line up, including a track with no latency of its own', () => {
    const { header, state } = build()
    const shown = () => header.element.querySelector('.head-latency').textContent
    header.update({ ...state, latency: { frames: 512, alignFrames: 1535, rate: 48000 } })
    expect(shown()).toBe('Latency 512 frames, 10.7 ms; delayed 1535 frames, 32.0 ms to line up with the tracks it arrives with')
    header.update({ ...state, latency: { frames: 0, alignFrames: 2047, rate: 48000 } })
    expect(shown()).toBe('No latency; delayed 2047 frames, 42.6 ms to line up with the tracks it arrives with')
  })

  it('offers Arm only where there is a MIDI input to play into, and says whether it is on', () => {
    const { header, state, calls, $ } = build()
    expect($('head-t1-arm').hidden).toBe(true)
    header.update({ ...state, canArm: true, armed: false })
    expect($('head-t1-arm').hidden).toBe(false)
    expect($('head-t1-arm').getAttribute('aria-label')).toBe('Arm Bass for MIDI input')
    $('head-t1-arm').dispatchEvent(event('click'))
    header.update({ ...state, canArm: true, armed: true })
    expect($('head-t1-arm').getAttribute('aria-pressed')).toBe('true')
    $('head-t1-arm').dispatchEvent(event('click'))
    expect(calls.filter(c => c[0] === 'arm')).toEqual([['arm', 't1', true], ['arm', 't1', false]])
  })

  it('refuses to be built without its handlers', () => {
    expect(() => createTrackHeader(document, { id: 't', onSelect () {}, onAdd () {}, onAddAudio () {}, onMove () {}, onArm () {} })).toThrow(/onChannel/)
  })
})

describe('a track header, Duplicate', () => {
  const withHandler = onDuplicateTrack => {
    const header = createTrackHeader(document, { id: 't1', onSelect () {}, onAdd () {}, onAddAudio () {}, onChannel () {}, onMove () {}, onArm () {}, onDuplicateTrack })
    document.body.append(header.element)
    header.update({ label: 'Bass', channel: { gain: 1, pan: 0, muted: false, soloed: false }, mixable: true, silent: false, at: 0, where: 'bar 1 beat 1' })
    return document.getElementById('head-t1-duplicate')
  }

  it('is left out where the page cannot copy a track, rather than drawn and doing nothing', () => {
    expect(withHandler(undefined)).toBeNull()
  })

  it('is also on the D key of the track name, since a small lane shows only the name', () => {
    const seen = []
    withHandler(id => seen.push(id))
    const name = document.getElementById('show-track-t1')
    name.dispatchEvent(event('keydown', { key: 'd', altKey: false, ctrlKey: false, metaKey: false }))
    name.dispatchEvent(event('keydown', { key: 'D', altKey: false, ctrlKey: false, metaKey: false }))
    name.dispatchEvent(event('keydown', { key: 'd', ctrlKey: true, altKey: false, metaKey: false }))
    expect(seen).toEqual(['t1', 't1'])
  })

  it('is named for its track, and asks to copy that track', () => {
    const seen = []
    const button = withHandler(id => seen.push(id))
    expect(button.getAttribute('aria-label')).toBe('Duplicate Bass with its plugins')
    button.dispatchEvent(event('click'))
    expect(seen).toEqual(['t1'])
  })
})


describe('a track header, the grip', () => {
  const make = onGrip => {
    const header = createTrackHeader(document, { id: 't1', onSelect () {}, onAdd () {}, onAddAudio () {}, onChannel () {}, onMove () {}, onArm () {}, onGrip })
    document.body.append(header.element)
    header.update({ label: 'Bass', channel: { gain: 1, pan: 0 }, mixable: true, silent: false, at: 0, where: 'bar 1 beat 1' })
    return header
  }
  it('is left out where the page cannot follow a drag', () => {
    make(null)
    expect(document.getElementById('head-t1-grip')).toBe(null)
  })
  it('starts a drag with the track id on a primary press only, and names itself for the track', () => {
    const seen = []
    make((id, e) => seen.push([id, e.button]))
    const grip = document.getElementById('head-t1-grip')
    expect(grip.getAttribute('aria-label')).toContain('Drag to move Bass')
    grip.dispatchEvent(event('pointerdown', { button: 2 }))
    grip.dispatchEvent(event('pointerdown', { button: 0 }))
    expect(seen).toEqual([['t1', 0]])
  })
})

describe('a track header, Expand', () => {
  const make = onExpand => {
    const header = createTrackHeader(document, { id: 't1', onSelect () {}, onAdd () {}, onAddAudio () {}, onChannel () {}, onMove () {}, onArm () {}, onExpand })
    document.body.append(header.element)
    const state = { label: 'Bass', channel: { gain: 1, pan: 0 }, mixable: true, silent: false, at: 0, where: 'bar 1 beat 1' }
    header.update({ ...state, size: 'collapsed' })
    return { header, state }
  }
  it('is shown on a collapsed lane only, named for the track, and asks to expand it', () => {
    const seen = []
    const { header, state } = make(id => seen.push(id))
    const button = document.getElementById('head-t1-expand')
    expect(button.hidden).toBe(false)
    expect(button.getAttribute('aria-label')).toBe('Expand Bass')
    button.dispatchEvent(event('click'))
    expect(seen).toEqual(['t1'])
    header.update({ ...state, size: 'small' })
    expect(button.hidden).toBe(true)
  })
  it('is left out where the page cannot expand a lane', () => {
    make(null)
    expect(document.getElementById('head-t1-expand')).toBe(null)
  })
})

describe('a track header, plus and minus', () => {
  const make = onSizeStep => {
    const header = createTrackHeader(document, { id: 't1', onSelect () {}, onAdd () {}, onAddAudio () {}, onChannel () {}, onMove () {}, onArm () {}, onSizeStep })
    document.body.append(header.element)
    header.update({ label: 'Bass', channel: { gain: 1, pan: 0 }, mixable: true, silent: false, at: 0, where: 'bar 1 beat 1' })
    return document.getElementById('show-track-t1')
  }
  const press = (target, key, props = {}) => {
    const e = event('keydown', { key, ...props })
    target.dispatchEvent(e)
    return e
  }
  it('step the lane size taller and shorter, and say so in the title', () => {
    const seen = []
    const name = make((id, by) => seen.push([id, by]))
    press(name, '+'); press(name, '='); press(name, '-'); press(name, '_')
    expect(seen).toEqual([['t1', 1], ['t1', 1], ['t1', -1], ['t1', -1]])
    expect(name.title).toContain('plus and minus')
  })
  it('leave alone a chord with Ctrl, Alt or Cmd, other keys, and a header the page cannot resize', () => {
    const seen = []
    const name = make((id, by) => seen.push(by))
    press(name, '-', { ctrlKey: true }); press(name, '+', { altKey: true }); press(name, 'x')
    expect(seen).toEqual([])
    document.body.replaceChildren()
    const bare = make(null)
    expect(press(bare, '+').defaultPrevented).toBe(false)
  })
})
