// tests/web/SmallLaneHead.test.js
//
// A small lane's header is one row, and the name was the one thing in it allowed to shrink, so Mute, Solo, FX, two
// knobs and the record source took the width and every name was drawn a letter a line. There is no layout without a
// renderer, so these bind the rules that prevent it; the widths were measured in Chrome on 2026-12-19.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const html = readFileSync(resolve(import.meta.dirname, '../../web/index.html'), 'utf8')
const rule = selector => {
  const at = html.indexOf(`${selector} {`)
  expect(at, `no rule for ${selector}`).toBeGreaterThan(-1)
  return html.slice(at, html.indexOf('}', at))
}

describe('the header of a small lane', () => {
  it('keeps room for the name, on one line, ending in an ellipsis', () => {
    expect(rule('.timeline-head[data-size="small"] .head-title')).toMatch(/min-width:\s*6rem/)
    const name = rule('.timeline-head[data-size="small"] .show-track')
    expect(name).toMatch(/white-space:\s*nowrap/)
    expect(name).toMatch(/text-overflow:\s*ellipsis/)
    expect(name).toMatch(/overflow:\s*hidden/)
  })

  it('leaves out what Arm records, since it leaves out Arm', () => {
    expect(rule('.timeline-head[data-size="small"] > button:not(.show-track)')).toMatch(/display:\s*none/)
    expect(rule('.timeline-head[data-size="small"] .head-arm-source-row')).toMatch(/display:\s*none/)
  })
})

describe('a mixer strip\'s name', () => {
  it('is one line, so a long name does not push its fader below the others', () => {
    const name = rule('.mixer-channel h3')
    expect(name).toMatch(/white-space:\s*nowrap/)
    expect(name).toMatch(/text-overflow:\s*ellipsis/)
    expect(name).not.toMatch(/overflow-wrap:\s*anywhere/)
  })
})
