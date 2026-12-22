// bin/check-chat.js
import assert from 'node:assert/strict'
import { withChrome, waitFor } from './chrome-session.js'
import { encodeWav } from '../src/host/Wav.js'

const result = await withChrome(async ({ send, onEvent, session, evaluate, base }) => {
  const requests = []
  onEvent('Fetch.requestPaused', session, params => requests.push(params))
  await send('Fetch.enable', { patterns: [{ urlPattern: base + '/api/chat' }] }, session)
  await send('Page.navigate', { url: base + '/?blank&studio' }, session)
  await send('Page.bringToFront', {}, session)
  await waitFor('Advanced selector', () => evaluate('!!document.querySelector("#tab-chat")'))
  await evaluate(`(() => {
    const step = document.querySelector('#show-step')
    step.value = 'advanced'
    step.dispatchEvent(new Event('change', { bubbles: true }))
    document.querySelector('#tab-chat').click()
    document.querySelector('#agent-endpoint').value = ${JSON.stringify(base)}
  })()`, { gesture: true })
  assert.equal(await evaluate('document.querySelector("#chat-panel").getClientRects().length > 0'), true)
  async function submit (prompt) {
    await evaluate(`(() => {
      document.querySelector('#agent-prompt').value = ${JSON.stringify(prompt)}
      document.querySelector('#agentbar').requestSubmit()
    })()`, { gesture: true })
  }
  async function reply (message, request = null) {
    request ??= await waitFor('model request', () => requests.shift())
    const input = JSON.parse(request.request.postData)
    await send('Fetch.fulfillRequest', {
      requestId: request.requestId,
      responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
      body: Buffer.from(JSON.stringify({ message })).toString('base64')
    }, session)
    return input
  }

  await submit('Add a track')
  const input = await reply({ role: 'assistant', tool_calls: [{ function: { name: 'track_add', arguments: { label: 'Chat test' } } }] })
  assert.equal(input.messages[0].content, 'Add a track')
  assert.ok(input.tools.some(tool => tool.function.name === 'track_add'))
  await waitFor('track proposal', () => evaluate('!document.querySelector("#agent-review").hidden'))
  assert.equal(await evaluate('window.__jigdaw.dispatcher.project.tracks.length'), 0)
  await evaluate('document.querySelector("#agent-apply").click()', { gesture: true })
  const followup = await reply({ role: 'assistant', content: 'Track added.' })
  const added = JSON.parse(followup.messages.at(-1).content)
  assert.equal(added.ok, true)
  await waitFor('completed chat', () => evaluate('document.querySelector("#agent-status").textContent === "Done."'))
  assert.match(await evaluate('document.querySelector("#agent-log").textContent'), /Track added/)

  const tone = Float32Array.from({ length: 24000 }, (_, i) => 0.1 * Math.sin(i * Math.PI / 24))
  const source = 'data:audio/wav;base64,' + Buffer.from(encodeWav([tone], 48000)).toString('base64')
  const clip = await evaluate(`window.jigdaw.mcp.call('clip_add_audio', ${JSON.stringify({
    trackId: added.trackId, source, startBeat: 0, lengthBeats: 1
  })})`)
  assert.equal(clip.ok, true, clip.error)
  const gain = () => evaluate('window.__jigdaw.dispatcher.project.tracks[0].channel.gain')
  await submit('Compare a quieter track')
  const call = (name, args) => ({ role: 'assistant', tool_calls: [{ function: { name, arguments: args } }] })
  await reply(call('audio_compare', { trackId: added.trackId, fromBeat: 0, toBeat: 1, gain: 0.5 }))
  const compared = await waitFor('comparison result sent to model', () => requests.shift())
  const comparison = JSON.parse(JSON.parse(compared.request.postData).messages.at(-1).content)
  assert.equal(comparison.ok, true, comparison.error)
  assert.ok(comparison.previewId)
  await reply(call('graph_apply_changes', { changes: comparison.changes, expectedRevision: comparison.revision }), compared)
  await waitFor('mix proposal', () => evaluate('!document.querySelector("#agent-review").hidden'))
  assert.equal(await gain(), 1)
  await evaluate('document.querySelector("#agent-after").click()', { gesture: true })
  assert.equal(await evaluate('document.querySelector("#agent-preview").hidden'), false,
    await evaluate('document.querySelector("#agent-status").textContent'))
  await evaluate('document.querySelector("#agent-preview-stop").click()', { gesture: true })
  await evaluate('document.querySelector("#agent-apply").click()', { gesture: true })
  assert.equal(JSON.parse((await reply({ role: 'assistant', content: 'Adjusted.' })).messages.at(-1).content).ok, true)
  await waitFor('adjustment complete', () => evaluate('document.querySelector("#agent-status").textContent === "Done."'))
  assert.equal(await gain(), 0.5)
  await evaluate('document.querySelector("#undo").click()', { gesture: true })
  await waitFor('undone gain', async () => await gain() === 1)

  await submit('Propose another gain change')
  await reply(call('track_set_channel', { trackId: added.trackId, gain: 0.1 }))
  await waitFor('another mix proposal', () => evaluate('!document.querySelector("#agent-review").hidden'))
  const manual = await evaluate(`window.jigdaw.mcp.call('track_set_channel', ${JSON.stringify({ trackId: added.trackId, gain: 0.8 })})`)
  assert.equal(manual.ok, true, manual.error)
  await evaluate('document.querySelector("#agent-apply").click()', { gesture: true })
  const refused = await reply({ role: 'assistant', content: 'Please review a new proposal.' })
  const stale = JSON.parse(refused.messages.at(-1).content)
  assert.equal(stale.ok, false)
  assert.match(stale.error, /changed during review/)
  assert.equal(await gain(), 0.8)
  await waitFor('review refusal returned to model', () => evaluate('document.querySelector("#agent-status").textContent === "Done."'))

  await submit('Wait for a reply')
  const pending = await waitFor('pending model request', () => requests.shift())
  await evaluate('document.querySelector("#agent-cancel").click()', { gesture: true })
  await waitFor('stopped chat', () => evaluate('document.querySelector("#agent-status").textContent === "Chat stopped."'))
  await send('Fetch.failRequest', { requestId: pending.requestId, errorReason: 'Aborted' }, session).catch(() => {})
  assert.equal(await evaluate('window.__jigdaw.dispatcher.project.tracks.length'), 1)
  return { code: 0, lines: ['Chat compared, auditioned, applied and undid a mix edit, then cancelled a model request in Chromium'] }
})
for (const line of result.lines) console.log(line)
process.exitCode = result.code
