// tests/web/ClipDrawing.test.js
//
// A clip's notes and waveform are drawn on the clip's own beats, so they fill its width. A strip once kept clear for the resize
// handle squeezed them to the left, up to 12px early at the end, and a repeated clip's repeats drifted off their lines (seen in
// Chrome, 2026-12-21). There is no layout here to measure, so this holds the stylesheet to it.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8')

describe('what is drawn in a clip', () => {
  it.each(['clip-wave', 'clip-notes'])('.%s fills the clip', name => {
    const rules = [...css.matchAll(new RegExp(`\\.${name} \\{([^}]*)\\}`, 'g'))].map(m => m[1])
    expect(rules).toHaveLength(1)
    expect(rules[0]).toMatch(/inset:0;/)
    expect(rules[0]).toMatch(/width:100%;/)
  })
})
