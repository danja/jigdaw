// tests/web/Versions.test.js
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createVersions, versionText } from '../../web/app/Versions.js'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'

const html = readFileSync(resolve(import.meta.dirname, '../../web/index.html'), 'utf8')
const settle = () => new Promise(resolve => setTimeout(resolve, 5))

function section () {
  const { document, window } = parseHTML(html)
  const dispatcher = new OpDispatcher()
  dispatcher.apply([{ op: 'addTrack', id: 't1', label: 'Bass' }])
  const ctx = { document, $: id => document.getElementById(id), dispatcher, runtime: { ensureRunning: async () => dispatcher } }
  const versions = createVersions(ctx)
  versions.mount()
  dispatcher.subscribe(event => { if (event.type === 'versions' || event.type === 'edited') versions.draw() })
  const keep = async name => {
    ctx.$('versions-name').value = name
    ctx.$('versions-form').dispatchEvent(new window.Event('submit', { cancelable: true }))
    await settle()
  }
  const press = async label => { [...document.querySelectorAll('#versions-list button')].find(b => b.getAttribute('aria-label') === label).click(); await settle() }
  const rows = () => [...document.querySelectorAll('#versions-list li span')].map(s => s.textContent.replace(/kept at .*?( by|\.)/, 'kept$1'))
  return { ctx, dispatcher, keep, press, rows, status: () => ctx.$('versions-status').textContent }
}

describe('the Versions section', () => {
  it('has no list until there is one', async () => {
    const { ctx, keep } = section()
    expect(ctx.$('versions-list').hidden).toBe(true)
    await keep('')
    expect(ctx.$('versions-list').hidden).toBe(false)
    expect(ctx.$('versions-count').textContent).toBe('1')
  })
  it('keeps one, goes to it and says where the piece is', async () => {
    const { ctx, dispatcher, keep, press, rows, status } = section()
    await keep('Quiet')
    expect(status()).toBe('Kept as Quiet.')
    expect(ctx.$('versions-name').value).toBe('')
    expect(rows()).toEqual(['Quiet, kept. The piece is as it was then.'])
    dispatcher.setTrackChannel('t1', { gain: 2 })
    expect(rows()).toEqual(['Quiet, kept.'])
    await press('Go to Quiet')
    expect(dispatcher.project.track('t1').channel.gain).toBe(1)
    expect(status()).toBe('The piece is Quiet. Undo goes back.')
    expect(rows()).toEqual(['Quiet, kept. The piece is as it was then.'])
  })
  it('says why one was not kept, and leaves the name to be mended', async () => {
    const { ctx, keep, status, rows } = section()
    await keep('Quiet')
    await keep('Quiet')
    expect(status()).toBe('Not kept: there is already a version called Quiet.')
    expect(ctx.$('versions-name').value).toBe('Quiet')
    expect(rows()).toHaveLength(1)
  })
  it('forgets one without touching the piece', async () => {
    const { ctx, dispatcher, keep, press, status } = section()
    await keep('Quiet')
    const { revision } = dispatcher.project
    await press('Forget Quiet')
    expect(ctx.$('versions-list').hidden).toBe(true)
    expect(ctx.$('versions-count').textContent).toBe('')
    expect(dispatcher.project.revision).toBe(revision)
    expect(status()).toMatch(/^Forgot Quiet/)
  })
  it('lists what an agent kept, by name', async () => {
    const { dispatcher, rows } = section()
    await dispatcher.versions.keep({ name: 'Sparse', by: 'bass' })
    expect(rows()).toEqual(['Sparse, kept by bass. The piece is as it was then.'])
    expect(versionText({ name: 'Sparse', by: 'bass', at: 0, here: false }, () => '14:32')).toBe('Sparse, kept at 14:32 by bass.')
  })
})
