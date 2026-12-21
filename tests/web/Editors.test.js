// tests/web/Editors.test.js
//
// When a plugin's own editor opens by itself: once, for a plugin a person added, and never for the plugins of a session
// being opened, which a DAW opens with its plugin windows shut.
import { describe, it, expect } from 'vitest'
import { createEditors } from '../../web/app/Editors.js'

const editors = () => createEditors({ document: {}, window: {}, $: () => null, log: () => {} })

describe('the editor offered by default', () => {
  it('is offered once for a plugin a person adds', () => {
    const e = editors()
    expect(e.firstOffer('node-1')).toBe(true)
    expect(e.firstOffer('node-1')).toBe(false)
  })

  it('is not offered for the plugins of a session while it opens, nor after', () => {
    const e = editors()
    e.beginOpening()
    expect(e.firstOffer('node-1')).toBe(false)
    e.endOpening(['node-1', 'node-2'])
    // node-2 was not drawn while the session opened; it is the session's all the same.
    expect(e.firstOffer('node-2')).toBe(false)
    expect(e.firstOffer('node-1')).toBe(false)
  })

  it('is offered again for a plugin added once the session has opened', () => {
    const e = editors()
    e.beginOpening()
    e.endOpening(['node-1'])
    expect(e.firstOffer('node-3')).toBe(true)
  })

  it('forgets what was offered when the session is cleared, since ids are reused', () => {
    const e = editors()
    expect(e.firstOffer('node-1')).toBe(true)
    e.closeAll()
    expect(e.firstOffer('node-1')).toBe(true)
  })
})
