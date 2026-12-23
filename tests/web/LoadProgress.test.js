// tests/web/LoadProgress.test.js
//
// The bar shown while a session opens. It is a status region with words as well as a bar, it goes away on a clean
// open, and a failure stays in words until dismissed: a preset that opened with one plugin missing used to look
// exactly like one that had opened.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseHTML } from 'linkedom'
import { createLoadProgress, pluginName } from '../../web/app/LoadProgress.js'

function make () {
  const { document } = parseHTML('<!doctype html><body></body>')
  return { document, progress: createLoadProgress(document) }
}
const text = progress => progress.element.querySelector('span').textContent

describe('pluginName', () => {
  it('is the last part of the IRI', () => {
    expect(pluginName('https://strandz.it/jigdaw/plugins/monochord/')).toBe('monochord')
    expect(pluginName('http://localhost:8748/plugins/ferrite')).toBe('ferrite')
  })
  it('keeps something that is not an IRI as it is', () => {
    expect(pluginName('not an iri')).toBe('not an iri')
  })
})

describe('the loading bar', () => {
  it('is hidden until something loads, and is a status region', () => {
    const { progress } = make()
    expect(progress.element.hidden).toBe(true)
    expect(progress.element.getAttribute('role')).toBe('status')
  })

  it('says which plugin and how many, in words and on the bar', () => {
    const { progress } = make()
    progress.loading('https://strandz.it/jigdaw/plugins/monochord/', 2, 4)
    expect(progress.element.hidden).toBe(false)
    expect(text(progress)).toBe('Loading monochord, 2 of 4')
    const bar = progress.element.querySelector('progress')
    expect([bar.max, bar.value]).toEqual([4, 1])
    expect(bar.getAttribute('aria-label')).toBe('Loading monochord, 2 of 4')
  })

  it('goes away after a clean open', () => {
    const { progress } = make()
    progress.loading('https://x.test/plugins/a/', 1, 1)
    progress.finished({ loaded: new Set(['a']), total: 1, errors: [] })
    expect(progress.element.hidden).toBe(true)
  })

  it('stays after a failure, says how many loaded and why, and can be dismissed', () => {
    const { progress } = make()
    progress.loading('https://x.test/plugins/a/', 1, 4)
    progress.finished({ loaded: new Set(['a', 'b', 'c']), total: 4, errors: ['node-2: 404 for monochord'] })
    expect(progress.element.hidden).toBe(false)
    expect(text(progress)).toBe('Something went wrong: 3 of 4 plugins loaded. node-2: 404 for monochord')
    const dismiss = [...progress.element.querySelectorAll('button')].find(b => b.textContent === 'Dismiss')
    expect(dismiss.hidden).toBe(false)
    dismiss.click()
    expect(progress.element.hidden).toBe(true)
  })

  it('names what did not load and offers to load it again, which a new load takes away', () => {
    const { progress } = make()
    let tried = 0
    progress.finished({ loaded: new Set(['a']), total: 3, errors: ['b: a long reason', 'c: a long reason'], missing: ['Visitor', 'Guest'], retry: () => { tried += 1 } })
    expect(text(progress)).toBe('1 of 3 plugins loaded. Not loaded: Visitor, Guest. They keep their places and make no sound until loaded.')
    const again = [...progress.element.querySelectorAll('button')].find(b => b.textContent === 'Load again')
    expect(again.hidden).toBe(false)
    again.click()
    expect(tried).toBe(1)
    progress.loading('https://x.test/plugins/b/', 1, 2)
    expect(again.hidden).toBe(true)
    progress.finished({ loaded: new Set(), total: 1, errors: ['something else'] })
    expect(again.hidden).toBe(true)
  })

  it('says which audio is missing beside the plugins, keeps it while a plugin loads again, and forgets both when dismissed', () => {
    const { progress } = make()
    const button = name => [...progress.element.querySelectorAll('button')].find(b => b.textContent === name)
    const tried = []
    progress.finished({ loaded: new Set(), total: 1, errors: ['x'], missing: ['Visitor'], retry: () => tried.push('plugin') })
    expect(button('Find files').hidden).toBe(true)
    progress.audio({ names: ['a.wav on Kit'], retry: () => tried.push('audio'), find: () => tried.push('find') })
    expect(text(progress)).toMatch(/Not loaded: Visitor\..* An audio file was not found: a\.wav on Kit\. Its clips are silent until it is found\.$/)
    button('Load again').click()
    button('Find files').click()
    expect(tried).toEqual(['plugin', 'audio', 'find'])
    progress.loading('https://x.test/plugins/visitor/', 1, 1)
    expect([button('Find files').hidden, button('Load again').hidden]).toEqual([true, true])
    progress.finished({ loaded: new Set(['v']), total: 1, errors: [] })
    expect(text(progress)).toMatch(/^An audio file was not found/)
    progress.audio({ names: ['a', 'b', 'c', 'd', 'e'], retry () {}, find () {} })
    expect(text(progress)).toBe('5 audio files were not found: a, b, c and 2 more. Their clips are silent until they are found.')
    button('Dismiss').click()
    progress.finished({ loaded: new Set(), total: 0, errors: [] })
    expect(progress.element.hidden).toBe(true)
  })

  it('goes away when the last missing file is found', () => {
    const { progress } = make()
    progress.audio({ names: ['a'], retry () {}, find () {} })
    expect(progress.element.hidden).toBe(false)
    progress.audio(null)
    expect(progress.element.hidden).toBe(true)
  })

  it('shows no dismiss button, and a fresh bar, when the next open starts', () => {
    const { progress } = make()
    progress.finished({ loaded: new Set(), total: 1, errors: ['x'] })
    progress.loading('https://x.test/plugins/b/', 1, 2)
    expect(progress.element.querySelector('button').hidden).toBe(true)
    expect(progress.element.querySelector('progress').hidden).toBe(false)
  })
})

describe('the pages that open sessions', () => {
  it('Sessions.js builds the bar and tells it about each plugin and the outcome', () => {
    const source = readFileSync(resolve(import.meta.dirname, '../../web/app/Sessions.js'), 'utf8')
    expect(source).toContain('createLoadProgress(document)')
    expect(source).toContain('progress.loading(iri, index, total)')
    expect(source).toContain('progress.finished({ ...opened, ...stillMissing(opened.missing) })')
  })

  it('each define every colour the bar is drawn in, in both themes', () => {
    const read = path => readFileSync(resolve(import.meta.dirname, '../../web', path), 'utf8')
    const used = [...new Set([...read('app/LoadProgress.js').matchAll(/var\((--[\w-]+)\)/g)].map(m => m[1]))]
    expect(used).toContain('--err-ink')
    for (const page of ['index.html', 'simple.html', 'reel.html']) {
      for (const name of used) expect(read(page).split(`${name}:`).length - 1, `${name} in ${page}`).toBeGreaterThanOrEqual(2)
    }
  })

  it('the simple page does not call a tune with a missing plugin ready', () => {
    const source = readFileSync(resolve(import.meta.dirname, '../../web/simple.js'), 'utf8')
    expect(source).toMatch(/opened\.errors\.length > 0\) log\(`\$\{tune\.label\} opened with/)
  })
})
