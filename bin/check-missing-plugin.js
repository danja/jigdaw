// bin/check-missing-plugin.js
//
// A plugin that is out of the signal must not take the sound with it, and one that could not be loaded must not be lost. In a real
// Chrome, with a second server standing in for somebody else's plugin host:
//
//   1. a bypassed first plugin on a bus and on the master passes on what arrives there, and what the track's clips play
//   2. a session opened while its plugin host is down keeps the plugin, plays round it, and saves it
//   3. a quiet host is waited for once in an opening, not once a plugin
//   4. when the host is back, one press of Load again puts the plugin back in the signal with its settings
//
//   npm run check:missing-plugin   exit 0 all of that holds, 1 it does not or the page failed, 3 Chrome is not available
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { withChrome, waitFor } from './chrome-session.js'

const root = resolve(import.meta.dirname, '..')

// In the page: a click as a WAV, a throw on any refusal, and the peak of the page's own render of the mix.
const HELPERS = `
  const j = window.__jigdaw, d = j.dispatcher
  const must = r => { if (!r.ok) throw new Error(r.message ?? r.error); return r }
  const wav = level => {
    const n = 480, bytes = new Uint8Array(44 + n * 2), v = new DataView(bytes.buffer)
    const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true)
    v.setUint16(22, 1, true); v.setUint32(24, 48000, true); v.setUint32(28, 96000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true)
    w(36, 'data'); v.setUint32(40, n * 2, true); v.setInt16(44, Math.round(level * 32767), true)
    return 'data:audio/wav;base64,' + btoa(String.fromCharCode(...bytes))
  }
  const clip = (track, level) => ({ op: 'addClip', track, kind: 'audio', startBeat: 1, lengthBeats: 1, source: wav(level), offsetSeconds: 0 })
  const mixed = async () => {
    const { buffer, errors } = await j.bounce.render({ announce: false })
    let peak = 0, at = -1
    buffer.getChannelData(0).forEach((x, i) => { if (Math.abs(x) > peak) { peak = Math.abs(x); at = i } })
    return { peak: Math.round(peak * 1000) / 1000, at, errors }
  }
`
const inPage = body => `(async () => { ${HELPERS} ${body} })()`

const open = async ({ base, send, session, evaluate }) => {
  await send('Page.navigate', { url: `${base}/?blank&studio` }, session)
  await waitFor('studio', () => evaluate('!!window.jigdaw?.mcp'))
}

async function bypassed (page) {
  await open(page)
  const heard = await page.evaluate(inPage(`
    must(d.apply(['source', 'bus'].map(id => ({ op: 'addTrack', id, label: id }))))
    const first = must(await d.addPlugin(location.origin + '/plugins/lookahead/', { track: 'bus' })).nodeId
    const master = must(await d.addPlugin(location.origin + '/plugins/lookahead/', { track: 'master', appendMaster: true })).nodeId
    must(d.apply([{ op: 'setTrack', id: 'bus', audioInput: first }, { op: 'setTrack', id: 'source', output: 'bus' }, clip('source', 0.5)]))
    const bypass = (id, bypassed) => must(d.apply([{ op: 'setNode', id, bypassed }]))
    const out = { neither: await mixed() }
    bypass(first, true); out.bus = await mixed(); bypass(first, false)
    bypass(master, true); out.master = await mixed(); bypass(master, false)
    bypass(first, true)
    must(d.apply([clip('bus', 0.25), { op: 'setTrackChannel', track: 'source', muted: true }]))
    out.clip = await mixed()
    return out`))
  const { peak } = heard.neither
  assert.ok(peak > 0.1, `the click is heard with nothing bypassed: ${peak}`)
  assert.equal(heard.bus.peak, peak, 'a bypassed first plugin on a bus passes on what is sent to the bus')
  assert.equal(heard.master.peak, peak, 'a bypassed first plugin on the master passes on the mix')
  assert.ok(heard.clip.peak > 0.1, 'a clip on a track whose first plugin is bypassed is heard')
  console.log('A bypassed first plugin passes on what arrives at a bus, at the master, and from its own clips')
}

/** Somebody else's plugin host: this repository's plugins on another origin. `mode` is 'up', 'down' or 'quiet'. */
async function pluginHost () {
  const types = { '.ttl': 'text/turtle', '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' }
  const host = { mode: 'up', asked: 0 }
  const server = createServer(async (request, response) => {
    host.asked += 1
    if (host.mode === 'quiet') return
    if (host.mode === 'down') { request.socket.destroy(); return }
    const path = new URL(request.url, 'http://x').pathname
    const file = resolve(root, `.${path.endsWith('/') ? `${path}profile.ttl` : path}`)
    if (!file.startsWith(resolve(root, 'plugins') + sep)) { response.writeHead(404).end(); return }
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'cross-origin-resource-policy': 'cross-origin', 'cache-control': 'no-store' }
    try {
      const bytes = await readFile(file)
      response.writeHead(200, { ...headers, 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(bytes)
    } catch { response.writeHead(404, headers).end() }
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  host.base = `http://localhost:${server.address().port}`
  host.close = () => { server.closeAllConnections(); server.close() }
  return host
}

async function kept (page, host) {
  const { send, session, evaluate, base } = page
  await open(page)
  // A clip into the visitor, the visitor into a plugin of our own, an envelope and a setting on the visitor.
  const { saved, whole } = await evaluate(inPage(`
    must(d.apply(['lead', 'other'].map(id => ({ op: 'addTrack', id, label: id }))))
    const visitor = must(await d.addPlugin('${host.base}/plugins/lookahead/', { track: 'lead', label: 'Visitor' })).nodeId
    const ours = must(await d.addPlugin(location.origin + '/plugins/lookahead/', { track: 'lead' })).nodeId
    must(d.setParameter(visitor, 'position', 256))
    must(d.apply([
      { op: 'addConnection', from: { node: visitor, portIndex: 0 }, to: { node: ours, portIndex: 0 }, signalKind: 'http://purl.org/stuff/transmissions/Audio' },
      { op: 'setTrack', id: 'lead', audioInput: visitor }, clip('lead', 0.5)]))
    for (const n of [1, 2, 3]) must(await d.addPlugin('${host.base}/plugins/lookahead/', { track: 'other', label: 'Guest ' + n }))
    const grab = URL.createObjectURL
    let blob
    URL.createObjectURL = b => { blob = b; return grab.call(URL, b) }
    const said = await window.jigdaw.mcp.call('project_save', { expectedRevision: d.revision })
    URL.createObjectURL = grab
    return { saved: await blob.text(), whole: await mixed() }`))
  assert.ok(whole.peak > 0.1, 'the piece is heard with every plugin there')

  const reopen = mode => {
    host.mode = mode
    host.asked = 0
    return evaluate(inPage(`
      const t0 = performance.now()
      const result = await window.jigdaw.mcp.call('project_open', { source: ${JSON.stringify(saved)}, expectedRevision: d.revision })
      const seconds = (performance.now() - t0) / 1000
      const visitor = d.project.nodes.find(n => n.label === 'Visitor')
      return { result, seconds, visitor: { id: visitor.id, settings: [...visitor.settings] }, connections: d.project.connections.length,
        input: d.project.track('lead').audioInput, loadedNodes: d.project.nodes.filter(n => d.engineNode(n.id)).length, sound: await mixed() }`))
  }

  await open(page)
  const down = await reopen('down')
  assert.equal(down.loadedNodes, 1, 'only our own plugin loaded')
  assert.deepEqual(down.visitor.settings, [['position', 256]], 'its setting is kept')
  assert.equal(down.connections, 1, 'its connection is kept')
  assert.equal(down.input, down.visitor.id, 'its place as the track input is kept')
  assert.ok(Math.abs(down.sound.peak - whole.peak) < 0.001, `the track is heard round it: ${down.sound.peak} against ${whole.peak}`)
  assert.equal(down.sound.at, whole.at - 256, 'and without the 256 samples it held the sound back')
  assert.match(down.sound.errors.join(' '), /Visitor is not loaded, so this is not the whole sound/)
  console.log('With the plugin host down the session opens, keeps the plugin, and plays round it')

  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false }, session)
  await evaluate(`(() => { const s = document.querySelector('#show-step'); s.value = 'advanced'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  const phone = await evaluate(`({ wide: document.documentElement.scrollWidth, view: innerWidth,
    bar: [...document.querySelectorAll('#load-progress button')].filter(b => b.getClientRects().length).map(b => [b.textContent, b.getBoundingClientRect().height]) })`)
  assert.ok(phone.wide <= phone.view, `no sideways scrolling on a phone: ${phone.wide} in ${phone.view}`)
  assert.deepEqual(phone.bar.map(([text]) => text), ['Load again', 'Dismiss'])
  assert.ok(phone.bar.every(([, height]) => height >= 44))
  if (process.env.SHOTS) await shot(page, 'missing-phone')
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, session)
  await evaluate(`[...document.querySelectorAll('[role=tab]')].find(t => t.textContent.trim() === 'Plugins').click()`)
  if (process.env.SHOTS) await shot(page, 'missing-wide')

  host.mode = 'up'
  await evaluate(`document.querySelector('#again-${down.visitor.id}').focus()`)
  await evaluate(`document.querySelector('#again-${down.visitor.id}').click()`, { gesture: true })
  await waitFor('the plugin to load again', () => evaluate(`!!window.__jigdaw.dispatcher.engineNode('${down.visitor.id}')`))
  await waitFor('the focus to land on the plugin', () => evaluate(`document.activeElement?.id === 'track-of-${down.visitor.id}'`))
  const again = await evaluate(inPage(`
    const rest = await window.jigdaw.mcp.call('node_load_again', {})
    return { rest, missing: d.missing().length, canUndo: d.canUndo(), sound: await mixed() }`))
  assert.equal(again.missing, 0)
  assert.equal(again.canUndo, false, 'loading again is not an edit')
  assert.deepEqual(again.sound, whole, 'the piece sounds exactly as it did')
  console.log('With the host back, Load again on the plugin and node_load_again for the rest bring back exactly the sound there was')

  await open(page)
  const quiet = await reopen('quiet')
  assert.equal(quiet.loadedNodes, 1)
  assert.ok(quiet.seconds < 25, `a quiet host is waited for once: ${quiet.seconds.toFixed(1)} seconds for four plugins`)
  assert.equal(host.asked, 1, 'and asked once, by the opening and by the render after it')
  console.log(`A quiet host with four plugins held the opening for ${quiet.seconds.toFixed(1)} seconds, once`)
}

async function shot ({ send, session }, name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png' }, session)
  await writeFile(resolve(process.env.SHOTS, `${name}.png`), Buffer.from(data, 'base64'))
}

const host = await pluginHost()
const result = await withChrome(async page => {
  await bypassed(page)
  await kept(page, host)
  return { code: 0, lines: [] }
}, { flags: ['--autoplay-policy=no-user-gesture-required'] })
host.close()
for (const line of result.lines) console.log(line)
process.exitCode = result.code
