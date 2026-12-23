// tests/ui/ChatComposer.test.js
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { sendOnEnter } from '../../src/ui/ChatComposer.js'

function press (init, options) {
  const { document, window } = parseHTML('<!doctype html><body><textarea></textarea></body>')
  const field = document.querySelector('textarea')
  let sent = 0
  sendOnEnter(field, () => sent++, options)
  const event = Object.assign(new window.Event('keydown', { cancelable: true, bubbles: true }), init)
  field.dispatchEvent(event)
  return [sent, event.defaultPrevented]
}
const touch = { touch: () => true }

describe('Enter in the message box', () => {
  it('sends, and does not also start a line', () => { expect(press({ key: 'Enter' })).toEqual([1, true]) })
  it('starts a line with Shift', () => { expect(press({ key: 'Enter', shiftKey: true })).toEqual([0, false]) })
  it('is left to an input method that is composing', () => { expect(press({ key: 'Enter', isComposing: true })).toEqual([0, false]) })
  it('starts a line on a touch screen, where Ctrl or Cmd with it sends', () => {
    expect(press({ key: 'Enter' }, touch)).toEqual([0, false])
    expect(press({ key: 'Enter', ctrlKey: true }, touch)).toEqual([1, true])
    expect(press({ key: 'Enter', metaKey: true }, touch)).toEqual([1, true])
  })
  it('is the only key it reads', () => { expect(press({ key: 'a' })).toEqual([0, false]) })
})
