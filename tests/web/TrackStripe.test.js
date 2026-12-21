// tests/web/TrackStripe.test.js
//
// The ruler, the loop row, the master row and the playhead are placed from the header width alone (--head), so nothing on a
// track row may add width before its lane. A 4px border-left for the track colour did, and every clip sat 4px right of its
// beat on the ruler (measured in Chrome, 2026-12-19). There is no layout here to measure, so this holds the stylesheet to it.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8')
// Every rule whose selector ends at a track row, its body, or its header: the boxes in front of a lane.
const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
  .map(([, selector, body]) => ({ selector: selector.trim(), body }))
  .filter(({ selector }) => selector.split(',').some(s => /\.timeline-(row|body)(\[[^\]]*\])?\s*$/.test(s.trim())))

describe('what stands before a lane on a track row', () => {
  it('finds the row rules it checks', () => {
    expect(rules.length).toBeGreaterThan(0)
  })

  it('adds no border, margin or padding on the left, so the lane starts at --head', () => {
    for (const { selector, body } of rules) {
      expect(body, selector).not.toMatch(/(^|[;\s])(border-left|border(?!-)|margin-left|padding-left|padding|margin)\s*:/)
    }
  })

  it('draws the track colour as a shadow inside the header, not as a border', () => {
    expect(css).toMatch(/\.timeline-head \{ box-shadow:inset 4px 0 0 var\(--track-color, transparent\); \}/)
  })
})
