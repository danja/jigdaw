// bin/check-chat.js
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { withChrome, waitFor } from './chrome-session.js'
import { encodeWav } from '../src/host/Wav.js'

let stream
const model = createServer((request, response) => {
  request.resume()
  response.writeHead(200, { 'Content-Type': 'text/event-stream' })
  response.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '**Visible** before ' } }] }) + '\n\n')
  stream = response
})
model.listen(0, '127.0.0.1')
await once(model, 'listening')
try {
  const result = await withChrome(async ({ send, onEvent, session, evaluate, base }) => {
    const refusedOrigin = await fetch(base + '/_jiggy/chat/completions', {
      method: 'POST', headers: { origin: 'https://other.invalid', 'content-type': 'application/json' }, body: '{}'
    })
    assert.equal(refusedOrigin.status, 403)
    await refusedOrigin.body.cancel()
    const requests = []
    onEvent('Fetch.requestPaused', session, params => requests.push(params))
    await send('Fetch.enable', { patterns: [{ urlPattern: base + '/_jiggy/chat/completions' }] }, session)
    await send('Page.navigate', { url: base + '/?blank&studio' }, session)
    await send('Page.bringToFront', {}, session)
    await waitFor('Advanced selector', () => evaluate('!!document.querySelector("#tab-chat")'))
    await evaluate(`(() => {
      const step = document.querySelector('#show-step')
      step.value = 'advanced'
      step.dispatchEvent(new Event('change', { bubbles: true }))
      document.querySelector('#tab-chat').click()
    })()`, { gesture: true })
    assert.equal(await evaluate('document.querySelector("#chat-panel").getClientRects().length > 0'), true)
    async function submit (prompt) {
      await evaluate(`(() => {
        document.querySelector('#agent-prompt').value = ${JSON.stringify(prompt)}
        document.querySelector('#agentbar').requestSubmit()
      })()`, { gesture: true })
    }
    // What a person does: a click in the box at its own place, typing, and Enter.
    async function type (text) {
      const { x, y } = await evaluate(`(() => { const r = document.querySelector('#agent-prompt').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      for (const event of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type: event, x, y, button: 'left', clickCount: 1 }, session)
      await send('Input.insertText', { text }, session)
      for (const event of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type: event, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(event === 'keyDown' ? { text: '\r' } : {}) }, session)
    }
    // The message box is on the screen above the bar at the foot, nothing is wider than the page, and the conversation is at its end.
    async function laidOut (width, height) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 720 }, session)
      await evaluate('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))')
      // On a phone the top bar goes with the page, so a person scrolls to the chat. Anywhere else it is on the screen as it opens.
      await evaluate(width < 720 ? 'document.querySelector("#chat-panel").scrollIntoView()' : 'scrollTo(0, 0)')
      const seen = await evaluate(`(() => {
        const box = document.querySelector('#agentbar').getBoundingClientRect()
        const button = document.querySelector('#agent-send').getBoundingClientRect()
        const scroll = document.querySelector('#chat-scroll')
        return {
          under: box.bottom - document.querySelector('#transport-dock').getBoundingClientRect().top, top: box.top,
          wide: document.documentElement.scrollWidth - innerWidth, left: scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight, room: scroll.clientHeight,
          round: Math.abs(button.width - button.height), target: button.width
        }
      })()`)
      const at = `${width} by ${height}: ${JSON.stringify(seen)}`
      assert.ok(seen.under <= 0 && seen.top > 0, `the message box is on the screen, at ${at}`)
      assert.ok(seen.wide <= 0, `nothing is wider than the page, at ${at}`)
      assert.ok(seen.left < 2, `the conversation is at its end, at ${at}`)
      // The last sizes are tried with the comparison and the shared context showing, which leave a short window three lines.
      assert.ok(seen.room > 70, `there is room to read, at ${at}`)
      assert.ok(seen.round < 1 && seen.target >= 44, `Send is a round target, at ${at}`)
    }
    async function reply (message, request = null) {
      request ??= await waitFor('model request', () => requests.shift())
      const input = JSON.parse(request.request.postData)
      if (message.tool_calls) message.tool_calls = message.tool_calls.map((call, index) => ({
        id: 'tool-' + index, type: 'function',
        function: { ...call.function, arguments: JSON.stringify(call.function.arguments) }
      }))
      await send('Fetch.fulfillRequest', {
        requestId: request.requestId,
        responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
        body: Buffer.from(JSON.stringify({ choices: [{ message }] })).toString('base64')
      }, session)
      return input
    }

    await laidOut(1440, 900)
    await type('Add a track')
    const input = await reply({ role: 'assistant', tool_calls: [{ function: { name: 'track_add', arguments: { label: 'Chat test' } } }] })
    assert.equal(input.messages[0].content, 'Add a track')
    assert.equal(await evaluate('document.querySelector("#agent-prompt").value'), '')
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
    await evaluate(`(() => {
      document.querySelector('#tab-arrangement').click()
      document.getElementById(${JSON.stringify('clip-' + clip.clipId)}).click()
      document.querySelector('#tab-chat').click()
      document.querySelector('#agent-share-context').click()
    })()`, { gesture: true })
    const loop = await evaluate('window.jigdaw.mcp.call("transport_configure", { loopStart: 0, loopEnd: 1, loopEnabled: false })')
    assert.equal(loop.ok, true, loop.error)
    const shared = JSON.parse(await evaluate('document.querySelector("#agent-context-data").textContent'))
    assert.deepEqual(shared.selection, { kind: 'clip', items: [{ id: clip.clipId, trackId: added.trackId, fromBeat: 0, toBeat: 1 }] })
    assert.deepEqual(shared.timeSelection, { fromBeat: 0, toBeat: 1, loopEnabled: false })
    assert.ok(!JSON.stringify(shared).includes(source))
    const gain = () => evaluate('window.__jigdaw.dispatcher.project.tracks[0].channel.gain')
    await submit('Compare a quieter track')
    const call = (name, args) => ({ role: 'assistant', tool_calls: [{ function: { name, arguments: args } }] })
    const withContext = await reply(call('audio_compare', { trackId: added.trackId, fromBeat: 0, toBeat: 1, gain: 0.5 }))
    assert.deepEqual(withContext.messages.slice(0, -1).map(m => m.role), ['user', 'assistant', 'tool', 'assistant'], 'the model has the conversation so far')
    const outgoing = withContext.messages.at(-1).content
    assert.deepEqual(JSON.parse(outgoing.split('Jiggy context snapshot (JSON data):\n')[1]), shared)
    const compared = await waitFor('comparison result sent to model', () => requests.shift())
    const comparison = JSON.parse(JSON.parse(compared.request.postData).messages.at(-1).content)
    assert.equal(comparison.ok, true, comparison.error)
    assert.ok(comparison.previewId)
    await reply(call('graph_apply_changes', { changes: comparison.changes, expectedRevision: comparison.revision }), compared)
    await waitFor('mix proposal', () => evaluate('!document.querySelector("#agent-review").hidden'))
    assert.equal(await gain(), 1)
    await evaluate('document.querySelector("#agent-after").click()', { gesture: true })
    assert.equal(await evaluate('document.querySelector("#agent-match-row").getClientRects().length > 0 && document.querySelector("#agent-match").checked'), true)
    assert.match(await evaluate('document.querySelector("#agent-match-said").textContent'), /before turned down 6\.0 dB/)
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

    await send('Fetch.disable', {}, session)
    await submit('Show a streamed answer')
    await waitFor('partial reply', () => evaluate('document.querySelector("#agent-log").textContent.includes("Visible before")'))
    assert.equal(await evaluate('document.querySelector("#agent-log .chat-message:last-child strong").textContent'), 'Visible')
    assert.equal(await evaluate('document.querySelector("#agent-status").textContent'), 'Receiving reply.')
    stream.end('data: ' + JSON.stringify({ choices: [{ delta: { content: 'completion' } }] }) + '\n\ndata: [DONE]\n\n')
    await waitFor('stream completion', () => evaluate('document.querySelector("#agent-status").textContent === "Done."'))
    assert.equal(await evaluate('document.querySelector("#agent-log").textContent.split("Visible before completion").length - 1'), 1)

    for (const [width, height] of [[1440, 900], [1000, 760], [800, 640], [390, 844], [360, 740]]) await laidOut(width, height)
    return { code: 0, lines: ['Chat streamed a reply, compared and applied a mix edit, and cancelled a model request in Chromium, and fits from 1440 to 360 pixels wide'] }
  }, { serverEnv: { JIGGY_MODEL_URL: 'http://127.0.0.1:' + model.address().port } })
  for (const line of result.lines) console.log(line)
  process.exitCode = result.code
} finally {
  const closed = new Promise(resolve => model.close(resolve))
  model.closeAllConnections()
  await closed
}
