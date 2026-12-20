// tests/ui/Mixer.test.js
//
// One strip per track, and none for a track nothing can be heard from. The
// mixer used to be drawn inside web/app.js, where the only way to test it was
// to read its source text; here it is driven.
import { describe, it, expect, beforeEach } from 'vitest'
import { parseHTML } from 'linkedom'
import { createMixer, mixable } from '../../src/ui/Mixer.js'

let document
beforeEach(() => { document = parseHTML('<!doctype html><html><body></body></html>').document })

const channel = (over = {}) => ({ gain: 1, pan: 0, muted: false, soloed: false, ...over })
const track = (id, label, over = {}) => ({ id, label, channel: channel(over), midiInput: null, audioInput: null })

const outputs = { synth: 1, verb: 2, gen: 0 }
const audioOutputsOf = id => outputs[id]

function drawn ({ tracks, nodes, audibility = [], onChange = () => {}, onAddPlugin = () => {}, onRemovePlugin = () => {} }) {
  const mixer = createMixer(document, { onChange, onAddPlugin, onRemovePlugin })
  document.body.append(mixer.element)
  const draw = (t = tracks, a = audibility) => mixer.draw({
    tracks: t, nodes, audibility: a, audioOutputsOf, labelFor: x => x.label,
    pluginsOf: id => nodes.filter(n => n.track === id).map(n => ({ id: n.id, label: n.id.toUpperCase() }))
  })
  draw()
  return { mixer, draw }
}

const headings = element => [...element.querySelectorAll('.mixer-channel h3')].map(h => h.textContent)

describe('which tracks get a strip', () => {
  const nodes = [
    { id: 'gen', track: 'lines' },
    { id: 'synth', track: 'lead' },
    { id: 'verb', track: 'lead' },
    { id: 'loading', track: 'pending' }
  ]

  it('draws one strip per track, however many plugins are on it', () => {
    const { mixer } = drawn({ tracks: [track('lead', 'Lead')], nodes })
    expect(headings(mixer.element)).toEqual(['Lead'])
    expect(mixer.element.querySelectorAll('.strip')).toHaveLength(1)
  })

  it('gives each strip its whole name as hover text, since a long one is cut to one line so the faders line up', () => {
    const { mixer } = drawn({ tracks: [track('lead', 'Bells and lead')], nodes })
    const heading = mixer.element.querySelector('.mixer-channel h3')
    expect(heading.title).toBe('Bells and lead')
    expect(heading.textContent).toBe('Bells and lead')
  })

  it('leaves out a track whose every plugin has no audio output', () => {
    const { mixer } = drawn({ tracks: [track('lines', 'Lines'), track('lead', 'Lead')], nodes })
    expect(headings(mixer.element)).toEqual(['Lead'])
  })

  it('keeps a track with no plugins, whose audio clips go straight to its fader', () => {
    expect(mixable(track('clips', 'Clips'), nodes, audioOutputsOf)).toBe(true)
  })

  it('counts a plugin not yet loaded as audio, rather than hiding a strip it may need', () => {
    expect(mixable(track('pending', 'Pending'), nodes, audioOutputsOf)).toBe(true)
  })

  it('says why it is empty', () => {
    expect(drawn({ tracks: [], nodes: [] }).mixer.element.textContent).toMatch(/No tracks yet/)
    expect(drawn({ tracks: [track('lines', 'Lines')], nodes }).mixer.element.textContent)
      .toMatch(/has an audio output to mix/)
  })
})

describe('what a strip does', () => {
  const nodes = [{ id: 'synth', track: 'a' }, { id: 'verb', track: 'b' }]

  it('reports a change against its track', () => {
    const seen = []
    const { mixer } = drawn({
      tracks: [track('a', 'A'), track('b', 'B')], nodes, onChange: (id, change) => seen.push([id, change])
    })
    const mute = [...mixer.element.querySelectorAll('.mixer-channel')][1]
      .querySelector('button[aria-pressed]')
    mute.dispatchEvent(new document.defaultView.Event('click'))
    expect(seen).toEqual([['b', { muted: true }]])
  })

  it('shows a track silenced by another track\'s solo, without calling it muted', () => {
    const { mixer } = drawn({
      tracks: [track('a', 'A', { soloed: true }), track('b', 'B')],
      nodes,
      audibility: [{ trackId: 'a', silent: false }, { trackId: 'b', silent: true }]
    })
    const [a, b] = mixer.element.querySelectorAll('.strip')
    expect(a.classList.contains('silent')).toBe(false)
    expect(b.classList.contains('silent')).toBe(true)
    expect(b.querySelector('button[aria-pressed]').getAttribute('aria-pressed')).toBe('false')
  })

  it('keeps the same strip element across redraws, so focus on it survives an edit', () => {
    const { mixer, draw } = drawn({ tracks: [track('a', 'A')], nodes })
    const before = mixer.element.querySelector('.strip')
    draw([track('a', 'A', { gain: 0.5 })])
    expect(mixer.element.querySelector('.strip')).toBe(before)
  })

  it('takes nothing out of the document when no track was added or removed', () => {
    // Taking a focused element out of the document blurs it. A mixer that
    // rebuilt itself on every edit lost the focus from the button just pressed.
    const { mixer, draw } = drawn({ tracks: [track('a', 'A'), track('b', 'B')], nodes })
    let replaced = 0
    const real = mixer.element.replaceChildren.bind(mixer.element)
    mixer.element.replaceChildren = (...children) => { replaced += 1; return real(...children) }
    draw([track('a', 'A', { muted: true }), track('b', 'B')])
    expect(replaced).toBe(0)
    expect(mixer.element.querySelector('button[aria-pressed]').getAttribute('aria-pressed')).toBe('true')
    draw([track('b', 'B')])
    expect(replaced).toBe(1)
  })

  it('renames a channel in place', () => {
    const { mixer, draw } = drawn({ tracks: [track('a', 'A')], nodes })
    draw([track('a', 'Drums')])
    expect(headings(mixer.element)).toEqual(['Drums'])
    expect(mixer.element.querySelector('.strip').getAttribute('aria-label')).toBe('Drums channel')
  })

  it('drops the strip of a track that has gone', () => {
    const { mixer, draw } = drawn({ tracks: [track('a', 'A')], nodes })
    const before = mixer.element.querySelector('.strip')
    draw([])
    draw([track('a', 'A')])
    expect(mixer.element.querySelector('.strip')).not.toBe(before)
  })

  it('needs somewhere to send a change', () => {
    expect(() => createMixer(document, {})).toThrow(/onChange/)
    expect(() => createMixer(document, { onChange: () => {} })).toThrow(/onAddPlugin/)
    expect(() => createMixer(document, { onChange: () => {}, onAddPlugin: () => {} })).toThrow(/onRemovePlugin/)
  })
})

describe('control ids', () => {
  it('come from the track, so two tracks with one name do not share them', () => {
    const { mixer } = drawn({ tracks: [track('a', 'Pulse'), track('b', 'Pulse')], nodes: [] })
    const ids = [...mixer.element.querySelectorAll('[id]')].map(e => e.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toContain('strip-a-muted')
    expect(ids).toContain('strip-b-level')
  })
})

describe('a level meter on each strip', () => {
  const nodes = [{ id: 'synth', track: 'lead' }, { id: 'verb', track: 'keys' }]
  const tracks = [track('lead', 'Lead'), track('keys', 'Keys')]

  it('gives every strip its own meter, named for its track, and hands them to the page by track id', () => {
    const { mixer } = drawn({ tracks, nodes })
    const meters = mixer.meters()
    expect([...meters.keys()]).toEqual(['lead', 'keys'])
    expect(meters.get('lead').element.getAttribute('aria-label')).toBe('Level of Lead')
    expect(mixer.element.querySelectorAll('.meter-group')).toHaveLength(2)
    // The page drives them: nothing on its own.
    expect(meters.get('lead').element.querySelector('.meter-readout').textContent).toBe('-inf dB')
  })

  it('keeps a track\'s meter across a redraw, and renames it with the track', () => {
    const { mixer, draw } = drawn({ tracks, nodes })
    const before = mixer.meters().get('lead')
    draw([track('lead', 'Renamed'), track('keys', 'Keys')])
    expect(mixer.meters().get('lead')).toBe(before)
    expect(before.element.getAttribute('aria-label')).toBe('Level of Renamed')
  })

  it('lets a track\'s meter go with the track', () => {
    const { mixer, draw } = drawn({ tracks, nodes })
    draw([track('lead', 'Lead')])
    expect([...mixer.meters().keys()]).toEqual(['lead'])
  })

  it('has no meter for a track with no strip, which has nothing to measure', () => {
    const { mixer } = drawn({ tracks: [track('lines', 'Lines')], nodes: [{ id: 'gen', track: 'lines' }] })
    expect(mixer.meters().size).toBe(0)
  })
})

describe('the FX list under each channel', () => {
  const nodes = [{ id: 'synth', track: 'a' }, { id: 'verb', track: 'a' }, { id: 'fuzz', track: 'b' }]
  const click = element => element.dispatchEvent(new document.defaultView.Event('click'))

  it('starts closed and opens on the FX button, which says so', () => {
    const { mixer } = drawn({ tracks: [track('a', 'A')], nodes })
    const toggle = mixer.element.querySelector('#strip-a-fx')
    const list = mixer.element.querySelector('#strip-a-fx-list')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.getAttribute('aria-controls')).toBe('strip-a-fx-list')
    expect(list.hidden).toBe(true)
    click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(list.hidden).toBe(false)
  })

  it('lists the track\'s own plugins, each with a Remove named for it', () => {
    const { mixer } = drawn({ tracks: [track('a', 'A'), track('b', 'B')], nodes })
    const names = id => [...mixer.element.querySelectorAll(`#strip-${id}-fx-list .fx-name`)].map(e => e.textContent)
    expect(names('a')).toEqual(['SYNTH', 'VERB'])
    expect(names('b')).toEqual(['FUZZ'])
    expect(mixer.element.querySelector('#strip-a-fx-remove-verb').getAttribute('aria-label')).toBe('Remove VERB from A')
    expect(mixer.element.querySelector('#strip-a-fx').textContent).toBe('FX 2')
  })

  it('removes the plugin asked for, and puts the focus on the FX button', () => {
    const removed = []
    const { mixer } = drawn({ tracks: [track('a', 'A')], nodes, onRemovePlugin: id => removed.push(id) })
    const toggle = mixer.element.querySelector('#strip-a-fx')
    let focused = 0
    toggle.focus = () => { focused += 1 }
    click(mixer.element.querySelector('#strip-a-fx-remove-verb'))
    expect(removed).toEqual(['verb'])
    expect(focused).toBe(1)
  })

  it('adds against its own track', () => {
    const added = []
    const { mixer } = drawn({ tracks: [track('a', 'A'), track('b', 'B')], nodes, onAddPlugin: id => added.push(id) })
    click(mixer.element.querySelector('#strip-b-fx-add'))
    expect(added).toEqual(['b'])
  })

  it('stays open and keeps its element across a redraw, and follows a plugin gone', () => {
    const state = { list: nodes }
    const mixer = createMixer(document, { onChange: () => {}, onAddPlugin: () => {}, onRemovePlugin: () => {} })
    document.body.append(mixer.element)
    const draw = () => mixer.draw({
      tracks: [track('a', 'A')], nodes: state.list, audibility: [], audioOutputsOf, labelFor: x => x.label,
      pluginsOf: id => state.list.filter(n => n.track === id).map(n => ({ id: n.id, label: n.id }))
    })
    draw()
    click(mixer.element.querySelector('#strip-a-fx'))
    const before = mixer.element.querySelector('#strip-a-fx')
    state.list = nodes.filter(n => n.id !== 'verb')
    draw()
    expect(mixer.element.querySelector('#strip-a-fx')).toBe(before)
    expect(before.getAttribute('aria-expanded')).toBe('true')
    expect(mixer.element.querySelector('#strip-a-fx-remove-verb')).toBeNull()
    expect(before.textContent).toBe('FX 1')
  })

  it('has an Add and no list rows on a track with no plugins', () => {
    const { mixer } = drawn({ tracks: [track('c', 'C')], nodes })
    expect(mixer.element.querySelectorAll('.fx-remove')).toHaveLength(0)
    expect(mixer.element.querySelector('#strip-c-fx-add')).not.toBeNull()
    expect(mixer.element.querySelector('#strip-c-fx').textContent).toBe('FX')
  })
})
