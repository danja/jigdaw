// tests/web/TransportLayout.test.js
//
// The shape of the transport, as Reaper has it: a bar at the top for the session as a whole (name, Show, input, edit, file), and a bar
// at the foot of the page for playing it (Rewind first, then Play, then where the piece is and its tempo), which stays on screen
// while the page scrolls. Play and Record are coloured by a token and not by a colour written into a rule.
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ICONS } from '../../src/ui/Icons.js'

const root = resolve(import.meta.dirname, '../..')
const html = readFileSync(resolve(root, 'web/index.html'), 'utf8')
const app = readFileSync(resolve(root, 'web/app.js'), 'utf8')
const { document } = parseHTML(html)
const rows = [...document.querySelectorAll('.transport > .transport-row')]
const labels = row => [...row.querySelectorAll('[role="group"]')].map(g => g.getAttribute('aria-label'))
const ruleFor = selector => html.match(new RegExp(`\\n\\s*${selector.replace(/[.#]/g, m => `\\${m}`)} \\{([^}]*)\\}`))?.[1] ?? ''

describe('the transport bars', () => {
  it('are a bar for the session at the top and a bar for playing it at the foot, one row each', () => {
    expect(rows.map(r => r.id)).toEqual(['transport-top', 'transport-bottom'])
    expect(labels(rows[0])).toEqual(['Sounds and help', 'Input', 'Edit', 'File', 'More', 'Output'])
    expect(labels(rows[1])).toEqual(['Play', 'Tempo and time'])
  })

  it('puts the playing bar last on the page, so it never rides up over what follows it, and the keyboard reaches it in the order it is seen', () => {
    const body = [...document.body.children].filter(el => el.tagName.toLowerCase() !== 'script')
    expect(body.indexOf(document.getElementById('transport-head'))).toBeLessThan(body.indexOf(document.querySelector('main')))
    expect(body.at(-1).id).toBe('transport-dock')
  })

  it('keeps the playing bar on screen at the foot of the page while it scrolls', () => {
    expect(ruleFor('.transport-dock')).toMatch(/(^|[;{\s])bottom:0/)
    expect(ruleFor('.transport-dock')).toMatch(/top:auto/)
    expect(ruleFor('.transport')).toMatch(/position:sticky/)
  })

  it('says where the piece is first, after Play, and the tempo and signature after it', () => {
    const time = [...document.getElementById('group-time').children].map(el => el.id)
    expect(time.slice(0, 2)).toEqual(['position', 'clock'])
    expect(time.indexOf('tempo-group')).toBeGreaterThan(1)
    expect(time.indexOf('signature-group')).toBeGreaterThan(1)
  })

  it('has the name of the studio and the Show control at the left of the top bar', () => {
    expect(rows[0].firstElementChild.classList.contains('brand')).toBe(true)
    expect(rows[0].querySelector('#show-step')).not.toBeNull()
    expect(rows[1].querySelector('.brand')).toBeNull()
  })

  it('has nothing in either bar outside its row, so no control can slip between them', () => {
    const outside = [...document.querySelectorAll('.transport > *')].filter(el => !el.classList.contains('transport-row'))
    expect(outside).toEqual([])
  })

  it('has Rewind first in the play group, before Play, with a name, a title and an icon that exists', () => {
    const group = document.getElementById('group-play')
    const buttons = [...group.querySelectorAll('button')].map(b => b.id)
    expect(buttons.slice(0, 4)).toEqual(['rewind', 'play', 'stop', 'record'])
    const rewind = document.getElementById('rewind')
    expect(rewind.getAttribute('data-icon')).toBe('rewind')
    expect(rewind.textContent.trim()).toBe('Rewind')
    expect(rewind.getAttribute('title')).toBe('Go back to the start')
    expect(ICONS.rewind.length).toBeGreaterThan(10)
  })

  it('sends Rewind to the start of the piece through the transport\'s own seek, and reports a failure rather than swallowing it', () => {
    expect(app).toMatch(/\$\('rewind'\)\.addEventListener\('click', \(\) => \{ try \{ transport\.seek\(0\) \} catch \(error\) \{ log\(error\.message, 'error'\) \} \}\)/)
  })

  it('colours the Play and Record icons from tokens, and fills the button when it is on so the icon is white on the fill and never green on blue', () => {
    expect(html).toMatch(/\.transport #play \.icon \{ color:var\(--play-ink\); \}/)
    expect(html).toMatch(/\.transport #record \.icon \{ color:var\(--rec-ink\); \}/)
    expect(html).toMatch(/\.transport #play\[aria-pressed=true\] \{ background:var\(--play-fill\)/)
    expect(html).toMatch(/\.transport #record\[aria-pressed=true\] \{ background:var\(--rec-fill\)/)
    expect(html).toMatch(/#play\[aria-pressed=true\] \.icon, \.transport #record\[aria-pressed=true\] \.icon \{ color:#fff; \}/)
  })
})
