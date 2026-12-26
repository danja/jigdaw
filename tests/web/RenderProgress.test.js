// tests/web/RenderProgress.test.js
//
// Whose render it is decides whether it may stand in front of the page. That the panel leaves the focus alone in a real browser is
// checked by bin/check-together.js.
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { chooseRenderRange, openRenderProgress } from '../../web/app/RenderProgress.js'
import { EXPORT_FORMAT } from '../../src/engine/ExportFormat.js'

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

describe('choosing what to export', () => {
  const format = { ...EXPORT_FORMAT, projectRate: 48000 }
  const field = (dialog, name) => dialog.querySelector(`[name=${name}]`)
  const shown = dialog => [...dialog.querySelectorAll('fieldset [name]')].filter(e => !e.closest('label').hidden).map(e => e.name ?? e.getAttribute('name'))
  function ask (options) {
    const page = setup()
    const create = page.document.createElement
    page.document.createElement = tag => {
      const el = create(tag)
      if (tag === 'dialog') el.close = () => el.dispatchEvent(new page.document.defaultView.Event('close'))
      return el
    }
    const answer = chooseRenderRange(page.document, options)
    const event = (el, type) => el.dispatchEvent(new page.document.defaultView.Event(type, { bubbles: true, cancelable: true }))
    return { answer, dialog: page.dialog(), event }
  }
  const region = { id: 'r', label: 'Bridge' }

  it('has no fields for the file unless it is given a format to begin at', async () => {
    const { answer, dialog, event } = ask({ canLoop: true, regions: [] })
    expect(dialog.querySelector('fieldset')).toBe(null)
    event(dialog.querySelector('form'), 'submit')
    expect(await answer).toEqual({ scope: 'project' })
  })

  it('asks only how to write the file when there is no range to choose, and names each field', () => {
    const { dialog } = ask({ canLoop: false, regions: [], format })
    expect(dialog.querySelectorAll('input[type=radio]').length).toBe(0)
    expect(shown(dialog)).toEqual(['fileType', 'bitDepth', 'dither', 'sampleRate', 'channels', 'normalize', 'tailSeconds'])
    for (const control of dialog.querySelectorAll('fieldset [name]')) expect(control.closest('label').textContent.trim()).not.toBe('')
  })

  it.each(['flac', 'aiff'])('offers %s, which has no float, and puts 24 bits in its place', async fileType => {
    const { answer, dialog, event } = ask({ canLoop: false, regions: [], format: { ...format, bitDepth: 32 } })
    const float = [...field(dialog, 'bitDepth').options].find(o => o.value === '32')
    expect(float.hidden).toBeFalsy()
    const [wav, ...others] = field(dialog, 'fileType').options
    wav.removeAttribute('selected')
    others.find(o => o.value === fileType).setAttribute('selected', '')
    event(field(dialog, 'fileType'), 'change')
    expect([float.hidden, float.disabled]).toEqual([true, true])
    event(dialog.querySelector('form'), 'submit')
    expect((await answer).format).toMatchObject({ fileType, bitDepth: 24, dither: false })
  })

  it('has a tail for the whole project and not for a region, which ends where it ends', () => {
    const { dialog, event } = ask({ canLoop: false, regions: [region], format })
    expect(shown(dialog)).toContain('tailSeconds')
    event(dialog.querySelector('.render-region select'), 'change')
    expect(shown(dialog)).not.toContain('tailSeconds')
    // A field out of sight must not hold up the form.
    expect(field(dialog, 'tailSeconds').disabled).toBe(true)
  })
})
