// tests/web/View.test.js
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'
import { parseText } from '../../src/rdf/parse.js'
import { readProject } from '../../src/rdf/ProjectReader.js'

const page = name => readFileSync(resolve(import.meta.dirname, `../../web/${name}`), 'utf8')
function view (search) {
  const document = { documentElement: { dataset: {} } }
  vm.runInNewContext(page('view.js'), { document, location: { search }, URLSearchParams })
  return document.documentElement.dataset
}
const opening = search => view(search).opening

describe('the studio opening song', () => {
  it('opens the same studio at any width and leaves shared collections and blank projects alone', () => {
    expect(page('index.html')).toContain('<script src="view.js"></script>')
    expect(page('simple.html')).not.toContain('src="view.js"')
    expect(opening('?blank')).toBeUndefined()
    expect(opening('?collection=example')).toBeUndefined()
    expect(opening('?studio')).toBe(opening(''))
  })

  it('opens a song by its name from web/songs, and an empty project still wins', () => {
    expect(view('?song=drummer-boy')).toMatchObject({ opening: 'drummer-boy', openingFrom: 'songs' })
    expect(view('')).toMatchObject({ opening: 'night-shift', openingFrom: 'presets' })
    expect(opening('?song=drummer-boy&blank')).toBeUndefined()
  })

  it('opens a looping techno arrangement with three editable MIDI parts', async () => {
    const file = opening('') + '.ttl'
    const read = readProject(await parseText(page('presets/' + file), 'https://site.test/presets/' + file))
    expect(read.changes.filter(c => c.op === 'addTrack').map(t => t.label)).toEqual(['Drums', 'Bass', 'Keys'])
    expect(read.changes.find(c => c.op === 'setTransport')).toMatchObject({ loopEnabled: true, loopEnd: 64 })
    const clips = read.changes.filter(c => c.op === 'addClip')
    expect(clips).toHaveLength(12)
    expect(clips.every(c => c.kind === 'midi' && c.notes.length)).toBe(true)
  })

  it('every link from the simple page to the studio asks for it, and the studio\'s link to the simple page does not', () => {
    const simple = page('simple.html')
    const toStudio = [...simple.matchAll(/<a[^>]*href="(\.\/[^"]*)"/g)].map(m => m[1])
    expect(toStudio.length).toBeGreaterThanOrEqual(2)
    expect(toStudio.every(href => href === './?studio')).toBe(true)
    expect(page('index.html')).toContain('href="simple.html"')
  })
})
