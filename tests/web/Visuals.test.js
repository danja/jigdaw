// tests/web/Visuals.test.js
//
// Export in the Visuals window, with a stand-in for the server that makes the video. The pictures, a real folder and a real video are
// bin/check-visuals.js.
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { createVisuals } from '../../web/app/Visuals.js'

const until = async (what, test) => {
  for (let i = 0; i < 300; i++) { if (test()) return; await new Promise(resolve => setTimeout(resolve, 1)) }
  throw new Error(`waited for ${what}`)
}

async function visuals ({ makesVideo = true, title = 'My tune', lines = ['{"seconds":0}', '{"id":"v1"}'], pick, reply, holdVideo } = {}) {
  const { document, window } = parseHTML('<!doctype html><body><button id="visuals-open"></button></body>')
  Object.defineProperty(document, 'baseURI', { value: 'http://127.0.0.1:1/' })
  let focused = null
  Object.defineProperty(document, 'activeElement', { get: () => focused, configurable: true })
  window.HTMLElement.prototype.focus = function () { focused = this }
  window.HTMLCanvasElement.prototype.getContext = () => ({ createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }), putImageData () {} })
  // linkedom's select has no value to set.
  Object.defineProperty(window.HTMLSelectElement.prototype, 'value', { get () { return this.chosen }, set (name) { this.chosen = name }, configurable: true })
  const order = []
  const view = {
    requestAnimationFrame () {}, matchMedia: () => ({ matches: false }), setTimeout: () => 0, clearTimeout () {}, performance,
    showDirectoryPicker: pick ?? (async () => { order.push('explorer'); return folder })
  }
  Object.defineProperty(document, 'defaultView', { value: view })
  const files = new Map()
  const folder = {
    name: 'Mixes',
    async getFileHandle (name, { create = false } = {}) {
      if (!files.has(name) && !create) throw Object.assign(new Error('none'), { name: 'NotFoundError' })
      return { createWritable: async () => new WritableStream({ write (chunk) { files.set(name, (files.get(name) ?? 0) + chunk.byteLength) } }) }
    },
    async removeEntry (name) { files.delete(name) }
  }
  const sent = []
  const fetch = async (url, options = {}) => {
    const { pathname, searchParams } = new URL(url)
    if (options.method === 'POST') {
      sent.push({ query: Object.fromEntries(searchParams), bytes: options.body.size })
      if (reply) return reply()
      if (holdVideo) await new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason)))
      return new Response(lines.map(line => `${line}\n`).join(''))
    }
    if (pathname === '/_jiggy/video') return makesVideo ? Response.json({ makesVideo }) : new Response('', { status: 404 })
    return new Response('a video')
  }
  const ctx = {
    document, $: id => document.getElementById(id), log () {}, analyser: null,
    dispatcher: { project: { label: title } },
    bounce: { render: async () => { order.push('render'); return { errors: [], buffer: { length: 48, sampleRate: 48, numberOfChannels: 2, getChannelData: () => new Float32Array(48) } } } }
  }
  const made = createVisuals(ctx, { fetch, download () { throw new Error('there is a folder') } })
  made.mount()
  await made.open()
  const own = name => document.getElementById(`visuals-${name}`)
  return { made, own, files, sent, order, status: () => own('status').textContent, focused: () => focused, shown: name => !own(name).hidden }
}

describe('Export in the Visuals window', () => {
  it('is there where a video can be made, and says what it needs where one cannot', async () => {
    const here = await visuals()
    expect([here.shown('export'), here.shown('shape-choice'), here.shown('note')]).toEqual([true, true, false])
    const there = await visuals({ makesVideo: false })
    expect([there.shown('export'), there.shown('shape-choice'), there.shown('note')]).toEqual([false, false, true])
    expect(there.own('note').querySelector('a').getAttribute('href')).toMatch(/#jiggy-on-your-own-computer$/)
  })

  it('asks for the folder before anything slow, then saves the WAV and the video under one name', async () => {
    const { made, own, files, sent, order, status, shown } = await visuals()
    own('look').value = 'liquid'
    expect(await made.exportFiles()).toEqual(['My-tune-liquid.wav', 'My-tune-liquid.mp4'])
    expect(order).toEqual(['explorer', 'render'])
    expect([...files.keys()]).toEqual(['My-tune-liquid.wav', 'My-tune-liquid.mp4'])
    expect(files.get('My-tune-liquid.wav')).toBe(sent[0].bytes)
    expect(sent[0].query).toMatchObject({ look: 'liquid', shape: 'wide' })
    expect(status()).toBe('Saved My-tune-liquid.mp4 (0.0 MB) and My-tune-liquid.wav (0.0 MB) in Mixes.')
    expect([shown('export'), shown('cancel')]).toEqual([true, false])
    await made.exportFiles()
    expect([...files.keys()].slice(2)).toEqual(['My-tune-liquid 2.wav', 'My-tune-liquid 2.mp4'])
  })

  it('makes a name of any title', async () => {
    for (const [title, name] of [['Café: 1/2', 'Café-1-2'], [null, 'jiggy'], ['../..', 'jiggy']]) {
      const { made, own } = await visuals({ title })
      own('look').value = 'drift'
      own('shape').value = 'square'
      expect(await made.exportFiles(), title).toEqual([`${name}-drift-square.wav`, `${name}-drift-square.mp4`])
    }
  })

  it('does nothing when the file explorer is closed, and can be pressed again', async () => {
    const { made, order, status, shown } = await visuals({ pick: async () => { throw Object.assign(new Error('closed'), { name: 'AbortError' }) } })
    expect(await made.exportFiles()).toBe(null)
    expect(await made.exportFiles()).toBe(null)
    expect(order).toEqual([])
    expect(status()).toBe('')
    expect([shown('export'), shown('cancel')]).toEqual([true, false])
  })

  it('shows Cancel while it works, and says the WAV is there when the video is not', async () => {
    const { made, own, files, status, shown, focused, sent } = await visuals({ holdVideo: true })
    own('look').value = 'liquid'
    const working = made.exportFiles()
    await until('the drawing', () => sent.length === 1)
    expect([shown('export'), shown('cancel')]).toEqual([false, true])
    expect(focused()).toBe(own('cancel'))
    expect(await made.exportFiles()).toBe(null)
    own('cancel').click()
    expect(await working).toBe(null)
    expect(status()).toBe('Export cancelled. My-tune-liquid.wav is in Mixes.')
    expect([...files.keys()]).toEqual(['My-tune-liquid.wav'])
    expect(focused()).toBe(own('export'))
  })

  it('says why a video was not made', async () => {
    const busy = await visuals({ reply: () => new Response('A video is already being made', { status: 409 }) })
    busy.own('look').value = 'liquid'
    await busy.made.exportFiles()
    expect(busy.status()).toBe('The video was not made. A video is already being made. My-tune-liquid.wav is in Mixes.')
    const cut = await visuals({ lines: ['{"seconds":0}'] })
    await cut.made.exportFiles()
    expect(cut.status()).toMatch(/^The video was not made\. Jiggy stopped before the video was finished\./)
  })
})
