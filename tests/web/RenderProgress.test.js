// tests/web/RenderProgress.test.js
//
// Whose render it is decides whether it may stand in front of the page. That the panel leaves the focus alone in a real browser is
// checked by bin/check-together.js.
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { openRenderProgress } from '../../web/app/RenderProgress.js'

function setup () {
  const { document } = parseHTML('<!doctype html><body></body>')
  const modal = []
  const create = document.createElement.bind(document)
  document.createElement = tag => {
    const el = create(tag)
    if (tag === 'dialog') el.showModal = () => modal.push(el)
    if (tag === 'canvas') el.getContext = () => ({ clearRect () {}, fillRect () {} })
    return el
  }
  document.defaultView.getComputedStyle = () => ({ color: 'red' })
  return { document, modal, dialog: () => document.querySelector('dialog') }
}
const button = (dialog, words) => [...dialog.querySelectorAll('button')].find(b => b.textContent === words)

describe('the progress of a render', () => {
  it('is in front of the page for the person who asked, and stays to say how it ended', () => {
    const { document, modal, dialog } = setup()
    const progress = openRenderProgress(document, 'Kit', 'Freeze track')
    expect(modal).toHaveLength(1)
    progress.finish('Freeze track complete for Kit.')
    expect(dialog().querySelector('[role=status]').textContent).toBe('Freeze track complete for Kit.')
    expect(button(dialog(), 'Done').hidden).toBe(false)
  })

  it('is beside the page for an agent, says whose it is, and goes when it ends', () => {
    const { document, modal, dialog } = setup()
    const progress = openRenderProgress(document, 'Kit', 'Freeze track', { by: 'drums' })
    expect(modal).toHaveLength(0)
    expect(dialog().open).toBeTruthy()
    expect(dialog().className).toContain('beside')
    expect(dialog().querySelector('h2').textContent).toBe('drums: Freeze track · Kit')
    progress.finish('Freeze track complete for Kit.')
    expect(dialog()).toBeNull()
  })

  it('can still be cancelled by the person', () => {
    const { document, dialog } = setup()
    let cancelled = 0
    openRenderProgress(document, 'Kit', 'Freeze track', { by: 'drums', cancel: () => cancelled++ })
    button(dialog(), 'Cancel render').onclick()
    expect(cancelled).toBe(1)
  })
})
