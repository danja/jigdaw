// tests/engine/RenderFrame.test.js
//
// That a frame's classes are its own and that it goes. Whether Chrome then gives back what was made in it is bin/check-renders.js.
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { openRenderFrame } from '../../src/engine/RenderFrame.js'

function page () {
  const { document, window } = parseHTML('<!doctype html><body></body>')
  const early = { OfflineAudioContext: 'the empty document\'s' }
  const own = { OfflineAudioContext: class {}, AudioWorkletNode: class {} }
  const create = document.createElement.bind(document)
  let made
  document.createElement = tag => {
    // linkedom makes elements of its own through this too.
    if (tag !== 'iframe') return create(tag)
    made = create(tag)
    let current = early
    Object.defineProperty(made, 'contentWindow', { get: () => (made.parentNode ? current : null) })
    // A browser loads the frame's document after it is put in the page, and the classes of the one before are no use then.
    setTimeout(() => { current = own; made.dispatchEvent(new window.Event('load')) })
    return made
  }
  return { document, own, frame: () => made }
}

describe('a render frame', () => {
  it('gives the classes of its own loaded document, hidden from everybody, and leaves nothing when closed', async () => {
    const { document, own, frame } = page()
    const { OfflineContext, AudioWorkletNode, close } = await openRenderFrame(document)
    expect(OfflineContext).toBe(own.OfflineAudioContext)
    expect(AudioWorkletNode).toBe(own.AudioWorkletNode)
    expect(frame().hidden).toBe(true)
    expect(document.querySelectorAll('iframe')).toHaveLength(1)
    close()
    expect(document.querySelectorAll('iframe')).toHaveLength(0)
  })
})
