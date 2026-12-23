// tests/web/Together.test.js
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { entryText, agentsText, createTogether } from '../../web/app/Together.js'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'
import { SharedSession } from '../../src/mcp/SharedSession.js'

describe('the log in words', () => {
  it('says who did what, where and how often', () => {
    const edit = { kind: 'edit', action: 'edit', by: 'bass', what: 'Edit notes', tracks: [{ id: 't1', label: 'Bass' }, { id: 't2', label: null }] }
    expect(entryText(edit)).toBe('bass: Edit notes (Bass, t2)')
    expect(entryText({ ...edit, by: 'person', action: 'undo', tracks: [], times: 3 })).toBe('You: Undid: Edit notes, 3 times')
    expect(entryText({ kind: 'message', by: 'bass', text: 'done' })).toBe('bass said: done')
  })

  it('says who is here and what they are doing', () => {
    expect(agentsText([])).toMatch(/^No agent/)
    expect(agentsText([{ name: 'bass', doing: ['clip_add'] }, { name: 'drums' }])).toBe('Here: bass, running clip_add; drums.')
  })
})

describe('the section', () => {
  function page () {
    const { document } = parseHTML(`<details id="together" open><span id="together-count"></span><p id="together-agents"></p><ul id="together-claims" hidden></ul>
      <form id="together-form"><input id="together-text"></form><p id="together-status"></p><ol id="together-log"></ol></details>`)
    const $ = id => document.getElementById(id)
    $('together').open = true
    const d = new OpDispatcher()
    const shared = new SharedSession(d)
    const together = createTogether({ document, window: { setTimeout: fn => fn() }, $, runtime: { ensureRunning: async () => d } })
    together.mount()
    together.attach(shared)
    return { document, $, d, shared, lines: () => [...$('together-log').children].map(li => li.textContent) }
  }

  it('draws a message as text, never as markup, latest first', () => {
    const { $, d, shared, lines } = page()
    d.apply([{ op: 'addTrack', label: 'Bass' }], { by: 'bass' })
    shared.say('bass', '<img src=x onerror=alert(1)>')
    expect(lines()).toEqual(['bass said: <img src=x onerror=alert(1)>', 'bass: Add a track (Bass)'])
    expect($('together-log').querySelector('img')).toBeNull()
  })

  it('speaks an agent\'s message once, and not an edit', () => {
    const { $, d, shared } = page()
    shared.say('bass', 'ready')
    expect($('together-status').textContent).toBe('bass said: ready')
    $('together-status').textContent = ''
    d.apply([{ op: 'addTrack' }], { by: 'bass' })
    expect($('together-status').textContent).toBe('')
  })

  it('shows a claim only while there is one, says it is not for the person, and lets them end it', () => {
    const { document, $, d, shared } = page()
    d.apply([{ op: 'addTrack', id: 't1', label: 'Bass' }])
    expect($('together-claims').hidden).toBe(true)
    shared.claim('bass', ['t1'])
    expect($('together-claims').hidden).toBe(false)
    expect($('together-claims').querySelector('span').textContent).toBe('bass has claimed Bass. Other agents cannot edit it. You can.')
    const button = $('together-claims').querySelector('button')
    expect(button.getAttribute('aria-label')).toBe('Release Bass from bass')
    button.dispatchEvent(new document.defaultView.Event('click'))
    expect(shared.claims()).toEqual([])
    expect($('together-claims').hidden).toBe(true)
    expect($('together-log').firstElementChild.textContent).toBe('You released Bass')
  })

  it('sends what the person writes, as the person', async () => {
    const { document, $, shared } = page()
    $('together-text').value = 'more space in the chorus'
    $('together-form').dispatchEvent(new document.defaultView.Event('submit', { cancelable: true }))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(shared.entries()).toMatchObject([{ kind: 'message', by: 'person', text: 'more space in the chorus' }])
    expect($('together-text').value).toBe('')
  })
})
