// tests/web/ClipActionsSlot.test.js
//
// The clip buttons appear when the first clip is chosen. The slot around them keeps their height while they are hidden,
// so the lanes do not move under the pointer (found during a box drag, 2026-12-19). The slot's height is written beside
// the button sizes in two places, so this holds each to the button size it must match.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8')
const desktop = css.slice(css.indexOf('@media (pointer: fine) and (min-width: 761px)'))
const margin = Number(/\.clip-actions \{[^}]*margin-bottom:(\d+)px/.exec(css)[1])
const slot = text => /\.clip-actions-slot \{ min-height:calc\((\d+)px \+ (\d+)px\); \}/.exec(text).slice(1).map(Number)

describe('the slot for the clip buttons', () => {
  it('is wrapped around the row by the page', () => {
    const page = readFileSync(new URL('../../web/app/Arrangement.js', import.meta.url), 'utf8')
    expect(page).toMatch(/actionsSlot\.className = 'clip-actions-slot'/)
    expect(page).toMatch(/actionsSlot\.append\(clipActions\.element\)/)
  })

  it('is a touch-sized button and the row margin tall, outside the desktop block', () => {
    const touch = Number(/\.clip-actions button \{ min-height:(\d+)px/.exec(css)[1])
    expect(slot(css.slice(0, css.indexOf('@media (pointer: fine) and (min-width: 761px)')))).toEqual([touch, margin])
  })

  it('is a desktop icon button and the row margin tall inside it', () => {
    const icon = Number(/button\[data-icon\]:not\(#compact\)[^{]*\{ min-width:\d+px; min-height:(\d+)px/.exec(desktop)[1])
    expect(slot(desktop)).toEqual([icon, margin])
  })
})
