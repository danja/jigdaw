// tests/ui/Palette.test.js
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { createPalette, matching, MOST } from '../../src/ui/Palette.js'

const named = (...labels) => labels.map(label => ({ label, run () {} }))
const labels = found => found.map(action => action.label)

describe('matching a name', () => {
  const actions = [
    { label: 'Export', about: 'Render the project mix to a WAV file' },
    { label: 'Export MIDI', about: 'Save the notes of every MIDI clip' },
    { label: 'Mute', detail: 'Bass' }, { label: 'Mute', detail: 'Kit' },
    { label: 'Mixer' }, { label: 'Show Mixer' }
  ]
  it('gives everything for nothing typed, in the order given', () => {
    expect(matching(actions, '  ')).toEqual(actions)
  })
  it('wants every word, each as the start of a word, in any order', () => {
    expect(matching(actions, 'bass mu')).toEqual([actions[2]])
    expect(matching(actions, 'mute bass kit')).toEqual([])
    expect(matching(actions, 'xport')).toEqual([])
  })
  it('puts a name before a description, and a name that starts with what was typed before one that has it later', () => {
    expect(labels(matching(actions, 'midi'))).toEqual(['Export MIDI'])
    expect(labels(matching(actions, 'mix'))).toEqual(['Mixer', 'Show Mixer', 'Export'])
    expect(labels(matching(actions, 'EXPORT'))).toEqual(['Export', 'Export MIDI'])
  })
})

describe('the dialog', () => {
  function build (actions) {
    const { document, window } = parseHTML('<!doctype html><html><body></body></html>')
    const ran = []
    let closed = 0
    const palette = createPalette(document, { actions, onRun: action => ran.push([action.label, palette.element.isConnected]), onClose: () => closed++ })
    document.body.append(palette.element)
    const type = text => { palette.field.value = text; palette.field.dispatchEvent(new window.Event('input')) }
    const key = (name, more = {}) => {
      const event = Object.assign(new window.Event('keydown', { bubbles: true, cancelable: true }), { key: name, ...more })
      palette.field.dispatchEvent(event)
      return event
    }
    const rows = () => [...palette.element.querySelectorAll('[role="option"]')]
    const marked = () => rows().filter(row => row.getAttribute('aria-selected') === 'true').map(row => row.querySelector('.palette-name').textContent)
    return { palette, ran, type, key, rows, marked, closed: () => closed, status: () => palette.element.querySelector('[role="status"]').textContent }
  }

  it('names the field, the list and the marked row for a screen reader', () => {
    const { palette, rows, key } = build(named('One', 'Two'))
    expect(palette.element.querySelector('label').getAttribute('for')).toBe(palette.field.id)
    expect(palette.element.querySelector('ul').id).toBe(palette.field.getAttribute('aria-controls'))
    key('ArrowDown')
    expect(palette.field.getAttribute('aria-activedescendant')).toBe(rows()[1].id)
  })
  it('moves round the list with the arrows and runs the marked one after it has gone', () => {
    const { key, marked, ran, closed } = build(named('One', 'Two', 'Three'))
    expect(marked()).toEqual(['One'])
    key('ArrowUp')
    expect(marked()).toEqual(['Three'])
    key('ArrowDown'); key('ArrowDown')
    expect(marked()).toEqual(['Two'])
    expect(key('Enter').defaultPrevented).toBe(true)
    expect(ran).toEqual([['Two', false]])
    expect(closed()).toBe(1)
  })
  it('marks the best answer again after each letter, and says when there is none', () => {
    const { type, key, marked, ran, status, palette } = build(named('One', 'Two', 'Three'))
    key('ArrowDown')
    type('thr')
    expect(marked()).toEqual(['Three'])
    expect(status()).toBe('1 action')
    type('nine')
    expect(status()).toBe('No action has the words "nine".')
    expect(palette.field.getAttribute('aria-activedescendant')).toBeNull()
    key('ArrowDown'); key('Enter')
    expect(ran).toEqual([])
  })
  it('does not act on an Enter that ends a word being composed', () => {
    const { key, ran } = build(named('One'))
    key('Enter', { isComposing: true })
    expect(ran).toEqual([])
  })
  it('says how many it left out of a long list', () => {
    const { rows, status } = build(named(...Array.from({ length: MOST + 5 }, (_, i) => `Action ${i}`)))
    expect(rows()).toHaveLength(MOST)
    expect(status()).toBe(`${MOST} of ${MOST + 5} actions. Type more to narrow them.`)
  })
  it('takes in actions found later without moving what is marked, and none once it has gone', () => {
    const { palette, type, key, marked, rows } = build(named('Add track', 'Add marker'))
    type('add')
    key('ArrowDown')
    const chosen = marked()
    palette.add(named('Add Crunch'))
    expect(rows()).toHaveLength(3)
    expect(marked()).toEqual(chosen)
    palette.close()
    expect(() => palette.add(named('Add Late'))).not.toThrow()
    expect(rows()).toHaveLength(3)
  })
  it('says in words whether a thing is on', () => {
    const { rows } = build([{ label: 'Loop', on: true, key: 'R' }, { label: 'Click', on: false }, { label: 'Play' }])
    expect(rows().map(row => row.textContent)).toEqual(['Loop On R', 'Click Off', 'Play'])
  })
})
