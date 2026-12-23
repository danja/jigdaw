// tests/web/SavePlace.test.js
//
// The folder is a stand-in that refuses what the browser's refuses: a file that is not there, a folder where a file was asked for, and
// anything put in place before its stream was closed. bin/check-visuals.js saves to a real one.
import { describe, it, expect } from 'vitest'
import { choosePlace } from '../../web/app/SavePlace.js'

const named = name => Object.assign(new Error(name), { name })

function folderOf (entries = {}) {
  const files = new Map(Object.entries(entries))
  return {
    name: 'Mixes',
    files,
    async getFileHandle (name, { create = false } = {}) {
      if (files.get(name) === 'folder') throw named('TypeMismatchError')
      if (!files.has(name) && !create) throw named('NotFoundError')
      if (!files.has(name)) files.set(name, '')
      return {
        async createWritable () {
          let text = ''
          return new WritableStream({ write (chunk) { text += new TextDecoder().decode(chunk) }, close () { files.set(name, text) } })
        }
      }
    },
    async removeEntry (name) { if (!files.delete(name)) throw named('NotFoundError') }
  }
}
const chosen = folder => choosePlace({ showDirectoryPicker: async () => folder }, {})
const live = new AbortController().signal

describe('a folder the person chose', () => {
  it('is asked for where it can be written to, and nothing comes of closing the explorer', async () => {
    const asked = []
    const place = await choosePlace({ showDirectoryPicker: async options => { asked.push(options); return folderOf() } }, {})
    expect(asked).toEqual([{ id: 'jiggy-export', mode: 'readwrite', startIn: 'videos' }])
    expect(place.where).toBe('in Mixes')
    expect(await choosePlace({ showDirectoryPicker: async () => { throw named('AbortError') } }, {})).toBe(null)
    await expect(choosePlace({ showDirectoryPicker: async () => { throw named('SecurityError') } }, {})).rejects.toThrow('SecurityError')
  })

  it('gives a name that neither file has yet', async () => {
    expect(await (await chosen(folderOf())).free('tune', ['.wav', '.mp4'])).toBe('tune')
    expect(await (await chosen(folderOf({ 'tune.mp4': 'old', 'tune 2.wav': 'folder' }))).free('tune', ['.wav', '.mp4'])).toBe('tune 3')
  })

  it('does not take a folder it cannot read for one with room', async () => {
    const folder = { ...folderOf(), getFileHandle: async () => { throw named('NotAllowedError') } }
    await expect((await chosen(folder)).free('tune', ['.wav'])).rejects.toThrow('NotAllowedError')
  })

  it('saves a stream and says how large it was', async () => {
    const folder = folderOf()
    expect(await (await chosen(folder)).save('a.wav', new Blob(['the ', 'mix']).stream(), 'audio/wav', live)).toBe(7)
    expect([...folder.files]).toEqual([['a.wav', 'the mix']])
  })

  it('leaves no half of a file when it is cancelled or breaks off', async () => {
    const folder = folderOf({ 'kept.wav': 'x' })
    const place = await chosen(folder)
    const controller = new AbortController()
    const endless = new ReadableStream({ pull (out) { out.enqueue(new Uint8Array(1)); controller.abort() } })
    await expect(place.save('a.mp4', endless, '', controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    const broken = new ReadableStream({ start (out) { out.error(new Error('gone')) } })
    await expect(place.save('b.mp4', broken, '', live)).rejects.toThrow('gone')
    expect([...folder.files.keys()]).toEqual(['kept.wav'])
  })
})

describe('a browser with no way to choose a folder', () => {
  it('downloads each file whole', async () => {
    const got = []
    const place = await choosePlace({}, { download: (bytes, name, type) => got.push([new TextDecoder().decode(bytes), name, type]) })
    expect(place.where).toBe('in your downloads')
    expect(await place.free('tune', ['.wav'])).toBe('tune')
    expect(await place.save('tune.wav', new Blob(['mix']).stream(), 'audio/wav', live)).toBe(3)
    expect(got).toEqual([['mix', 'tune.wav', 'audio/wav']])
  })

  it('hands over nothing once it is cancelled', async () => {
    const got = []
    const place = await choosePlace({}, { download: (...file) => got.push(file) })
    await expect(place.save('tune.wav', new Blob(['mix']).stream(), 'audio/wav', AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
    expect(got).toEqual([])
  })
})
