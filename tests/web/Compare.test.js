// tests/web/Compare.test.js
import { describe, expect, it } from 'vitest'
import { parseHTML } from 'linkedom'
import { createCompare } from '../../web/app/Compare.js'
import { createVersions } from '../../web/app/Versions.js'
import { versionTools } from '../../src/mcp/tools/versionTools.js'
import { createMedia } from '../../web/app/Media.js'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'
import { packSession } from '../../src/host/SessionArchive.js'
import { writeProject } from '../../src/rdf/ProjectWriter.js'

const encode = text => new TextEncoder().encode(text)
const PLUGIN = 'https://p.test/plugins/filter/'
const ports = [{ symbol: 'cutoff', name: 'Cutoff', unit: 'http://lv2plug.in/ns/extensions/units#hz', minimum: 20, maximum: 20000, defaultValue: 1000 }, { symbol: 'shape', name: 'Shape', minimum: 0, maximum: 1, defaultValue: 0, scalePoints: [{ value: 0, label: 'Low pass' }, { value: 1, label: 'High pass' }] }]

function setUp ({ held = null } = {}) {
  const { document } = parseHTML('<!doctype html><body><button id="versions-compare"></button><input id="comparefile"><p id="versions-status"></p><form id="versions-form"><input id="versions-name"></form><span id="versions-count"></span><ul id="versions-list"></ul></body>')
  document.defaultView.HTMLElement.prototype.showModal = function () { this.open = true }
  Object.defineProperty(document, 'baseURI', { value: 'https://page.test/' })
  const d = new OpDispatcher()
  d.apply([{ op: 'addTrack', id: 't', label: 'Bass' }, { op: 'addNode', id: 'f', track: 't', pluginIri: PLUGIN }])
  const file = iri => encode(writeProject(d.project, { iri, created: '2026-01-01T00:00:00Z', states: held === null ? new Map() : new Map([['f', '{"b":1,"a":[2]}']]) }))
  d.getNodeState = async () => held
  d.engineNode = () => ({ profile: { ports } })
  const media = createMedia(document)
  media.rebase('https://s.test/one/')
  const logs = []
  const ctx = { document, $: id => document.getElementById(id), log: m => logs.push(m), dispatcher: d, media, runtime: { ensureRunning: async () => d } }
  const made = ctx.compare = createCompare(ctx)
  made.mount()
  /** Choose a file as a person does, and wait for what comes of it. */
  const choose = async (name, bytes) => {
    const input = document.getElementById('comparefile')
    Object.defineProperty(input, 'files', { value: [{ name, arrayBuffer: async () => bytes }], configurable: true })
    input.dispatchEvent(new document.defaultView.Event('change'))
    await new Promise(resolve => setTimeout(resolve, 20))
    return document.querySelector('#compare-dialog')
  }
  return { d, ctx, made, file, choose, document, logs }
}

describe('comparing with a saved file', () => {
  it('finds nothing in the file as saved, plain or in a zip, with what plugins hold written in any order', async () => {
    const { made, file } = setUp({ held: { a: [2], b: 1 } })
    const turtle = file('https://s.test/one/')
    expect(await made.compare(turtle)).toEqual({ groups: [], stranger: false })
    expect(await made.compare(packSession({ turtle: new TextDecoder().decode(turtle), media: [{ name: 'media/a.wav', bytes: new Uint8Array(1) }] }).bytes)).toEqual({ groups: [], stranger: false })
  })

  it('names parameters and values as the plugin does, and leaves the project as it was', async () => {
    const { d, file, choose } = setUp()
    const saved = file('https://s.test/one/')
    d.apply([{ op: 'setSetting', node: 'f', symbol: 'cutoff', value: 440 }, { op: 'setSetting', node: 'f', symbol: 'shape', value: 1 }])
    const { revision } = d
    const dialog = await choose('old.ttl', saved)
    expect([...dialog.querySelectorAll('h2, h3, li')].map(e => e.textContent)).toEqual(['Compared with old.ttl', 'Bass', 'filter: Cutoff 440 Hz, was 1000 Hz', 'filter: Shape High pass, was Low pass'])
    expect(dialog.textContent).toContain('2 differences.')
    expect(dialog.textContent).not.toContain('another project')
    expect(d.revision).toBe(revision)
  })

  it('says when the file is from another project', async () => {
    const { file, choose } = setUp()
    expect((await choose('other.ttl', file('https://s.test/two/'))).textContent).toContain('The file is from another project')
  })

  it('says why a file cannot be compared', async () => {
    const { choose, document, logs } = setUp()
    expect(await choose('notes.txt', encode('not a session'))).toBeNull()
    expect(document.getElementById('versions-status').textContent).toMatch(/^notes\.txt cannot be compared: ./)
    expect(logs).toHaveLength(1)
  })
})

describe('comparing with a version kept', () => {
  const level = (d, gain) => d.setTrackChannel('t', { gain })

  it('is a button on each version, and leaves the piece and the version as they were', async () => {
    const { d, ctx, document } = setUp()
    createVersions(ctx).mount()
    await d.versions.keep({ name: 'Quiet' })
    createVersions(ctx).draw()
    level(d, 0.5)
    const { revision } = d
    const press = async () => {
      [...document.querySelectorAll('#versions-list button')].find(b => b.getAttribute('aria-label') === 'Compare with Quiet').click()
      await new Promise(resolve => setTimeout(resolve, 20))
      return document.querySelector('#compare-dialog')
    }
    const dialog = await press()
    expect([...dialog.querySelectorAll('h2, h3, li')].map(e => e.textContent)).toEqual(['Compared with Quiet', 'Bass', 'Level -6.0 dB, was 0.0 dB'])
    expect(dialog.textContent).toContain('what the version has after “was”. The layout and the title are not compared.')
    expect(document.getElementById('versions-status').textContent).toBe('')
    expect([d.revision, d.project.track('t').channel.gain]).toEqual([revision, 0.5])
  })

  it('sees what a plugin holds for itself, which no edit says', async () => {
    const { d, made } = setUp({ held: { step: 1 } })
    await d.versions.keep({ name: 'One' })
    expect((await made.compareVersion('version-1')).groups).toEqual([])
    d.getNodeState = async () => ({ step: 2 })
    expect((await made.compareVersion('version-1')).groups).toHaveLength(1)
  })

  it('is a tool for agents, with the piece as it is now or with a later version', async () => {
    const { d, made } = setUp()
    const call = input => versionTools({ dispatcher: d, by: 'Ada', compareVersion: made.compareVersion }).find(t => t.name === 'version_compare').handler(input)
    await d.versions.keep({ name: 'One' })
    level(d, 0.5)
    await d.versions.keep({ name: 'Two' })
    level(d, 1)
    expect(await call({ version: 'version-1' })).toMatchObject({ ok: true, was: 'One', revision: d.revision, differences: [] })
    expect(await call({ version: 'version-1', to: 'version-2' })).toEqual({ ok: true, was: 'One', now: 'Two', differences: [{ heading: 'Bass', lines: ['Level -6.0 dB, was 0.0 dB'] }] })
    expect(await call({ version: 'version-9' })).toMatchObject({ ok: false, error: 'no such version: version-9' })
    expect(await call({ version: 'version-1', to: 'version-9' })).toMatchObject({ ok: false, error: 'no such version: version-9' })
  })

  it('is handed a copy, so nothing done with it can change the version', async () => {
    const { d } = setUp()
    await d.versions.keep({ name: 'One' })
    d.versions.get('version-1').snapshot.tracks[0].label = 'Changed'
    expect(d.versions.get('version-1').snapshot.tracks[0].label).toBe('Bass')
    expect(d.versions.get('version-9')).toBeNull()
  })
})
