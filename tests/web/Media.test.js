// tests/web/Media.test.js
import { describe, expect, it } from 'vitest'
import { parseText } from '../../src/rdf/parse.js'
import { createMedia } from '../../web/app/Media.js'
import { importAudioClip } from '../../web/app/AudioImport.js'

const bytes = n => new Uint8Array([n])
function setUp () {
  const media = createMedia({ baseURI: 'https://page.test/' })
  media.rebase('https://s.test/one/session.ttl')
  media.put('https://s.test/one/media/a.wav', bytes(1))
  media.put('https://s.test/one/media/a.wav.freesound-7.ttl', bytes(2))
  media.put('https://s.test/one/media/b.wav', bytes(3))
  return media
}

describe('the audio files a page holds', () => {
  it('are saved whether or not anything plays them, and only with their own session', () => {
    const media = setUp()
    expect(media.ofSession()).toHaveLength(3)
    media.rebase('https://s.test/two/')
    expect(media.ofSession()).toEqual([])
  })

  it('come into another session with their credits when a clip is pasted there', () => {
    const media = setUp()
    media.rebase('https://s.test/two/')
    expect(media.adopt('https://s.test/one/media/a.wav')).toBe('https://s.test/two/media/a.wav')
    expect(media.ofSession()).toEqual(['https://s.test/two/media/a.wav', 'https://s.test/two/media/a.wav.freesound-7.ttl'])
    expect(media.get('https://s.test/two/media/a.wav').bytes).toEqual(bytes(1))
    for (const same of ['https://s.test/two/media/a.wav', 'https://elsewhere.test/loop.wav']) expect(media.adopt(same)).toBe(same)
  })

  it('keep what they are called, in a document that reads right wherever it is unpacked', async () => {
    const media = setUp()
    media.describe('https://s.test/one/media/b.wav', 'Voice "two"', new Date('2026-12-26T10:00:00Z'))
    media.describe('https://s.test/one/media/b.wav', 'Again')
    media.rebase('https://s.test/two/')
    const about = `${media.adopt('https://s.test/one/media/b.wav')}.about.ttl`
    const said = [...await parseText(new TextDecoder().decode(media.get(about).bytes), about)].map(q => [q.subject.value, q.object.value])
    expect(said).toEqual([['https://s.test/two/media/b.wav', 'Voice "two"'], ['https://s.test/two/media/b.wav', '2026-12-26T10:00:00.000Z']])
  })

  it('go when the session does, but for those still wanted and their credits', () => {
    const media = setUp()
    media.keepOnly(['https://s.test/one/media/a.wav'])
    expect(media.ofSession()).toEqual(['https://s.test/one/media/a.wav', 'https://s.test/one/media/a.wav.freesound-7.ttl'])
  })

  it('do not include one that could not be read, but keep one that was there before', async () => {
    const media = setUp()
    const project = { revision: 0, track: () => ({}) }
    const ctx = { media, dispatcher: { project }, clipPlayer: { load: async () => null, failure: () => new Error('not audio') } }
    const add = () => importAudioClip(ctx, { bytes: bytes(9), type: '', extension: 'wav', trackId: 't', startBeat: 0 })
    await expect(add()).rejects.toThrow('not audio')
    expect(media.ofSession()).toHaveLength(3)
    const hex = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(9)))].map(b => b.toString(16).padStart(2, '0')).join('')
    media.put(media.iriFor(hex, 'wav'), bytes(9))
    await expect(add()).rejects.toThrow('not audio')
    expect(media.ofSession()).toHaveLength(4)
  })
})
