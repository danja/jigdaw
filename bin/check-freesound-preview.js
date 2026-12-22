// bin/check-freesound-preview.js
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createBridge } from '../src/mcp/BridgeServer.js'
import { readHostConfig } from '../src/host/HostConfig.js'
import { encodeWav } from '../src/host/Wav.js'
import { readZip } from '../src/host/Zip.js'
import { parseText } from '../src/rdf/parse.js'
import { vocabulary } from '../src/rdf/Vocabulary.js'
import { serveFreesoundSidecar } from '../src/testing/FreesoundSidecar.js'
import { withChrome, waitFor } from './chrome-session.js'

const preview = 'https://cdn.freesound.org/previews/jiggy-test.wav'
const sound = {
  id: 19, name: 'Test tone', uploader: 'Jiggy test',
  license_url: 'https://creativecommons.org/publicdomain/zero/1.0/',
  preview_urls: { 'preview-hq-ogg': preview }
}
const wave = Float32Array.from({ length: 144000 }, (_, i) => 0.05 * Math.sin(i * Math.PI / 24))
const bytes = Buffer.from(encodeWav([wave], 48000))
const body = bytes.toString('base64')
const config = readHostConfig(JSON.parse(await readFile(new URL('../web/host.json', import.meta.url), 'utf8')))
const peer = await serveFreesoundSidecar(() => ({
  content: [{ type: 'text', text: JSON.stringify({ sounds: [sound] }) }]
}))
let downloadsFromService = 0
const bridge = createBridge({
  callTimeoutMs: config.bridgeCallTimeoutMs,
  freesoundEndpoint: peer.endpoint,
  fetchPreview: async (url, options) => {
    assert.equal(url, preview)
    assert.equal(options.redirect, 'error')
    downloadsFromService++
    return new Response(bytes, { headers: { 'content-type': 'audio/wav' } })
  }
})
const downloads = await mkdtemp(join(tmpdir(), 'jiggy-sample-import-'))
try {
  const port = await bridge.listen(config.bridgePort)
  const result = await withChrome(async ({ send, onEvent, session, evaluate, base, openTab }) => {
    let interception
    onEvent('Fetch.requestPaused', session, ({ requestId }) => {
      interception = send('Fetch.fulfillRequest', {
        requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'audio/wav' }], body
      }, session)
      interception.catch(() => {})
    })
    await send('Fetch.enable', { patterns: [{ urlPattern: preview }] }, session)
    await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads })
    await send('Page.navigate', { url: base + '/?blank&studio#pair=' + encodeURIComponent(bridge.token) }, session)
    await send('Page.bringToFront', {}, session)
    await waitFor('studio', () => evaluate('!!window.jigdaw?.mcp'))
    await waitFor('paired studio', () => bridge.connected)
    assert.equal(await evaluate('location.hash'), '')
    await evaluate('document.querySelector("#bridge").open = true', { gesture: true })
    const client = new Client({ name: 'freesound-preview-check', version: '1' })
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)))
      async function call (name, args, expectedError) {
        const reply = await client.callTool({ name, arguments: args })
        const output = JSON.parse(reply.content[0].text)
        if (expectedError) {
          assert.equal(reply.isError, true)
          assert.match(output.error, expectedError)
        } else assert.equal(output.ok, true, output.error)
        return output
      }
      const { revision } = await call('status', {})
      const { sounds } = await call('freesound_search', { query: 'tone' })
      assert.equal(sounds[0].preview, preview)
      await call('freesound_preview', { action: 'play', soundId: 20 }, /latest Freesound search/)
      await call('freesound_preview', { action: 'play', soundId: 19 })
      assert.ok(interception)
      await interception
      await waitFor('preview playback', () => evaluate('document.querySelector("#freesound-audio").currentTime > 0'))
      assert.match(await evaluate('document.querySelector("#freesound-title").textContent'), /Test tone by Jiggy test/)
      await call('freesound_preview', { action: 'stop' })
      assert.equal(await evaluate('document.querySelector("#freesound-preview").hidden && !document.querySelector("#freesound-audio").hasAttribute("src")'), true)
      assert.equal((await call('status', {})).revision, revision)
      await call('freesound_preview', { action: 'play', soundId: 19 })
      await evaluate('document.querySelector("#bridgebar").requestSubmit()', { gesture: true })
      await waitFor('preview cleared on disconnect', () => evaluate('document.querySelector("#freesound-preview").hidden'))

      await evaluate('document.querySelector("#bridgebar").requestSubmit()', { gesture: true })
      await waitFor('re-pairing', () => bridge.connected)
      const track = await call('track_add', {})
      const imported = await call('freesound_import', {
        soundId: 19, trackId: track.trackId, startBeat: 0, expectedRevision: track.revision
      })
      const range = { trackId: track.trackId, fromBeat: 0, toBeat: 1, gain: 0.5 }
      const reference = await call('audio_compare', range)
      assert.ok(Number.isFinite(reference.before.track.rmsDbFS))
      const saved = await call('project_save', { expectedRevision: imported.revision })
      assert.equal(saved.audioFiles, 1)
      const archive = await waitFor('saved Freesound session', () => readFile(join(downloads, saved.name)))
      const entries = await readZip(archive)
      const sample = [...entries.keys()].find(name => name.endsWith('.wav'))
      assert.deepEqual(Buffer.from(entries.get(sample)), bytes)
      const creditPath = `${sample}.freesound-19.ttl`
      const dataset = await parseText(new TextDecoder().decode(entries.get(creditPath)), imported.credits)
      const terms = [...dataset]
      assert.ok(terms.every(quad => quad.subject.value === imported.iri))
      assert.ok(terms.some(quad => quad.predicate.value === vocabulary.dcterms.license && quad.object.value === sound.license_url))
      assert.ok(terms.some(quad => quad.predicate.value === vocabulary.dcterms.creator && quad.object.value === sound.uploader))
      assert.ok(terms.some(quad => quad.predicate.value === vocabulary.prov.wasDerivedFrom && quad.object.value === 'https://freesound.org/s/19/'))
      assert.ok(terms.some(quad => quad.predicate.value === vocabulary.dcterms.identifier &&
        quad.object.value === `sha256:${sample.split('/').at(-1).replace(/\.wav$/, '')}`))

      const previous = await call('status', {})
      const fresh = await openTab()
      await send('Network.enable', {}, fresh.session)
      await send('Network.setBlockedURLs', { urls: ['https://*', `${base}/sessions/*`] }, fresh.session)
      await send('Page.navigate', { url: base.replace('127.0.0.1', 'localhost') + '/?blank&studio' }, fresh.session)
      await send('Page.bringToFront', {}, fresh.session)
      await waitFor('fresh studio', () => fresh.evaluate('!!window.jigdaw?.mcp'))
      await fresh.evaluate(`(() => {
        document.querySelector('#bridge-token').value = ${JSON.stringify(bridge.token)}
        document.querySelector('#bridgebar').requestSubmit()
      })()`, { gesture: true })
      const current = await waitFor('fresh studio pairing', async () => {
        const status = await call('status', {})
        return status.sessionId !== previous.sessionId && status
      })
      const reopened = await call('project_open', { source: archive.toString('base64'), format: 'zip-base64', expectedRevision: current.revision })
      assert.deepEqual((await call('audio_compare', range)).before, reference.before)
      await rm(join(downloads, saved.name))
      const resaved = await call('project_save', { expectedRevision: reopened.revision })
      const secondArchive = await waitFor('re-saved session', () => readFile(join(downloads, resaved.name)))
      assert.deepEqual((await readZip(secondArchive)).get(creditPath), entries.get(creditPath))
      assert.equal(downloadsFromService, 1)
    } finally { await client.close() }
    return { code: 0, lines: ['Freesound preview played, imported and reopened from the credited session ZIP in Chromium'] }
  })
  for (const line of result.lines) console.log(line)
  process.exitCode = result.code
} finally {
  await Promise.all([bridge.close(), peer.close(), rm(downloads, { recursive: true, force: true })])
}
