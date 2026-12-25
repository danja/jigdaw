// bin/check-together.js
//
// Several agents and a person make a short piece on one session, in a real Chrome: three MCP clients over the real bridge,
// all working at once, and the person at the page's own controls. docs/webmcp.md, "Several agents on one session".
//
// What it proves that the tests cannot: that real plugin loads by two agents overlap without sharing an undo step, that the
// result is audible on each agent's track, and that the section a person reads and writes in works and fits a phone.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createBridge, MCP_PATH } from '../src/mcp/BridgeServer.js'
import { readHostConfig } from '../src/host/HostConfig.js'
import { withChrome, waitFor } from './chrome-session.js'

const config = readHostConfig(JSON.parse(await readFile(new URL('../web/host.json', import.meta.url), 'utf8')))
const bridge = createBridge({ callTimeoutMs: config.bridgeCallTimeoutMs })
const port = await bridge.listen(config.bridgePort)

async function agent (query, name = 'together-check') {
  const client = new Client({ name, version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}${MCP_PATH}${query}`)))
  const ask = async (tool, args = {}) => JSON.parse((await client.callTool({ name: tool, arguments: args })).content[0].text)
  return {
    ask,
    async call (tool, args) {
      const result = await ask(tool, args)
      assert.equal(result.ok, true, `${tool}: ${result.error}`)
      return result
    },
    close: () => client.close()
  }
}

/** One agent's part: its own plugin on its own track, playing its own notes. */
async function part (player, iri, label, pitches) {
  await player.call('session_say', { text: `Taking ${label}` })
  const { trackId } = await player.call('plugin_load', { iri })
  await player.call('track_set', { trackId, label })
  const notes = pitches.map((pitch, i) => ({ startBeat: i, lengthBeats: 0.5, pitch, velocity: 110 }))
  await player.call('clip_add', { trackId, startBeat: 0, lengthBeats: 4, notes })
  return trackId
}

try {
  const result = await withChrome(async ({ send, session, evaluate, base }) => {
    await send('Page.navigate', { url: `${base}/?blank&studio` }, session)
    await send('Page.bringToFront', {}, session)
    await waitFor('studio', () => evaluate('!!window.jigdaw?.mcp'))
    await evaluate(`(() => {
      const step = document.querySelector('#show-step')
      step.value = 'advanced'
      step.dispatchEvent(new Event('change', { bubbles: true }))
      document.querySelector('#together summary').click()
      document.querySelector('#bridge-token').value = ${JSON.stringify(bridge.token)}
      document.querySelector('#bridgebar').requestSubmit()
    })()`, { gesture: true })
    await waitFor('pairing', () => bridge.connected)

    const drums = await agent('?as=drums')
    const bass = await agent('?as=bass')
    const mixer = await agent('')
    const { you } = await mixer.call('status')
    assert.match(you, /^together-check-[0-9a-f]{4}$/)

    const [kit, low] = await Promise.all([
      part(drums, `${base}/plugins/drumkit/`, 'Kit', [36, 38, 36, 38]),
      part(bass, `${base}/plugins/pulse/`, 'Bass', [36, 36, 39, 41])
    ])
    const { done } = await evaluate('window.__jigdaw.dispatcher.history()')
    assert.equal(done.length, 6, `six edits, one step each: ${done.join('; ')}`)
    assert.equal(done.filter(step => step.endsWith(', by drums')).length, 3)
    assert.equal(done.filter(step => step.endsWith(', by bass')).length, 3)
    console.log('Two agents loaded and wrote at once: six edits, six undo steps, three signed by each')

    // A server that takes the connection and never answers. The load fails by itself, and the edit behind it goes on.
    const quiet = createServer(() => {})
    await new Promise(resolve => quiet.listen(0, '127.0.0.1', resolve))
    try {
      const began = Date.now()
      const stuck = drums.ask('plugin_load', { iri: `http://127.0.0.1:${quiet.address().port}/plugin/` })
      await waitFor('the stuck load', async () => (await mixer.call('session_activity')).agents.some(a => a.doing?.includes('plugin_load')))
      const behind = mixer.call('track_set', { trackId: low, label: 'Bass' })
      const { ok, error } = await stuck
      assert.equal(ok, false)
      assert.match(error, /nothing arrived from .* for \d+ seconds/)
      await behind
      assert.ok(Date.now() - began < config.bridgeCallTimeoutMs, 'the edit behind a stuck load waited past the bridge\'s limit')
      console.log(`A plugin server that never answered was given up after ${Math.round((Date.now() - began) / 1000)} seconds, and the next agent's edit went on`)
    } finally {
      quiet.closeAllConnections()
      quiet.close()
    }

    for (const [name, trackId] of [['Kit', kit], ['Bass', low]]) {
      const heard = await mixer.call('audio_measure', { trackId, fromBeat: 0, toBeat: 4 })
      assert.ok(heard.track.rmsDbFS > -54, `${name} is audible: ${JSON.stringify(heard.track)}`)
      console.log(`${name} measured by the third agent at ${heard.track.rmsDbFS.toFixed(1)} dBFS RMS`)
    }

    // Frozen, the kit is a clip and no plugin, and sounds as it did. Another agent's edit made while it renders waits, and lands.
    const kitLevel = async () => (await mixer.call('audio_measure', { trackId: kit, fromBeat: 0, toBeat: 4 })).track.rmsDbFS
    const kitPlugins = async () => (await drums.call('project_get')).project.nodes.filter(n => n.track === kit).length
    const live = await kitLevel()
    // The person is typing a message. The render must not take the field from them, nor cover the page.
    await evaluate(`(() => {
      const field = document.querySelector('#together-text')
      field.scrollIntoView({ block: 'center' })
      field.focus()
      window.__seen = []
      new MutationObserver(() => {
        const dialog = document.querySelector('.render-progress')
        if (!dialog) return
        const { x, y, width, height } = field.getBoundingClientRect()
        const now = { words: dialog.querySelector('h2').textContent, modal: dialog.matches(':modal'), typing: document.activeElement === field,
          reached: document.elementFromPoint(x + width / 4, y + height / 2) === field }
        // The render's own frame comes and goes under one dialog, and is looked at again then: only what differs is kept.
        if (JSON.stringify(now) !== JSON.stringify(window.__seen.at(-1))) window.__seen.push(now)
      }).observe(document.body, { childList: true })
    })()`)
    const [frozen] = await Promise.all([
      drums.call('track_render', { trackId: kit, mode: 'freeze' }),
      mixer.call('track_set', { trackId: low, label: 'Bass guitar' })
    ])
    assert.ok(frozen.clipId)
    assert.equal(await kitPlugins(), 0)
    const printed = await kitLevel()
    assert.ok(Math.abs(printed - live) < 0.5, `the frozen kit is at ${printed} dBFS and was at ${live}`)
    assert.ok((await evaluate('window.__jigdaw.dispatcher.history()')).done.includes('Freeze track, by drums'))
    await drums.call('track_render', { trackId: kit, mode: 'unfreeze' })
    assert.equal(await kitPlugins(), 1)
    const seen = await evaluate('window.__seen')
    assert.deepEqual(seen, ['Freeze track', 'Unfreeze track'].map(words => ({ words: `drums: ${words} · Kit`, modal: false, typing: true, reached: true })))
    assert.equal(await evaluate('document.querySelectorAll("dialog[open]").length'), 0, 'nothing is left in front of the page')
    console.log(`An agent froze the kit (${live.toFixed(1)} dBFS live, ${printed.toFixed(1)} frozen) and brought it back`)

    const before = await mixer.call('session_activity', { after: 0 })
    assert.deepEqual(before.agents.map(a => a.name).sort(), ['bass', 'drums'])
    assert.equal(before.entries.filter(e => e.kind === 'message').length, 2)

    // The person speaks while an agent is waiting to be spoken to, then edits.
    const waiting = mixer.call('session_activity', { wait: true })
    await evaluate(`(() => {
      document.querySelector('#together-text').value = 'Bass down a little'
      document.querySelector('#together-form').requestSubmit()
    })()`, { gesture: true })
    const [said] = (await waiting).entries
    assert.equal(said.by, 'person')
    assert.equal(said.text, 'Bass down a little')
    await mixer.call('track_set_channel', { trackId: low, gain: 0.6 })
    const told = await bass.call('status')
    assert.ok(told.unread.messages >= 1 && told.unread.edits >= 1, 'the bass agent is told it has not read the news')

    // The bass agent's own last edit is its clip, under the mixer's. It comes out alone, and goes back.
    const gain = () => evaluate(`window.__jigdaw.dispatcher.project.track(${JSON.stringify(low)}).channel.gain`)
    const clips = () => evaluate('window.__jigdaw.dispatcher.project.clips.length')
    await bass.call('history_undo')
    assert.deepEqual([await clips(), await gain()], [1, 0.6])
    await bass.call('history_redo')
    assert.deepEqual([await clips(), await gain()], [2, 0.6])

    // The person moves a fader while an agent's plugin swap is loading: two steps, and undoing the swap keeps the fader.
    await evaluate(`(() => {
      const { dispatcher } = window.__jigdaw
      const stop = dispatcher.subscribe(event => {
        if (event.type !== 'changed') return
        stop()
        dispatcher.setTrackChannel(${JSON.stringify(kit)}, { gain: 0.9 })
      })
    })()`)
    const { project } = await bass.call('project_get')
    await bass.call('node_swap', { nodeId: project.nodes.find(n => n.track === low).id, iri: `${base}/plugins/mop/` })
    const steps = (await evaluate('window.__jigdaw.dispatcher.history()')).done.slice(-2)
    assert.deepEqual(steps, ['Change level, pan, mute or solo', 'Swap a plugin, by bass'])
    await bass.call('history_undo')
    assert.equal(await evaluate(`window.__jigdaw.dispatcher.project.track(${JSON.stringify(kit)}).channel.gain`), 0.9)
    assert.equal((await bass.call('project_get')).project.nodes.find(n => n.track === low).pluginIri, `${base}/plugins/pulse/`)

    // A script is one step too, with the plugin it loads, and the person's fader is not in it.
    await evaluate(`(() => {
      const { dispatcher } = window.__jigdaw
      const stop = dispatcher.subscribe(event => {
        if (event.type !== 'changed') return
        stop()
        dispatcher.setTrackChannel(${JSON.stringify(kit)}, { gain: 0.8 })
      })
    })()`)
    await bass.call('script_run', { source: `load lift = ${base}/plugins/boost/\nevery 1 beat: lift.gain = 1.4`, now: true })
    const scripted = (await evaluate('window.__jigdaw.dispatcher.history()')).done.slice(-2)
    assert.deepEqual(scripted, ['Change level, pan, mute or solo', 'Run a script, by bass'])
    await bass.call('history_undo')
    assert.equal((await bass.call('project_get')).project.nodes.some(n => n.pluginIri === `${base}/plugins/boost/`), false)
    assert.equal(await evaluate(`window.__jigdaw.dispatcher.project.track(${JSON.stringify(kit)}).channel.gain`), 0.8)
    console.log('An agent undid its own work under the mixer\'s, and a swap and a script the person had worked through')

    assert.equal((await mixer.call('history_undo')).stepped, 'Change level, pan, mute or solo')
    assert.equal(await gain(), 1)
    console.log('The person was heard by a waiting agent, and undo kept to its own')

    // A claim is between agents. The bass player holds its track: the mixer is refused, the person's own fader is not.
    const claims = () => evaluate(`(() => {
      document.querySelector('#together').open = true
      const list = document.querySelector('#together-claims')
      return { shown: list.getClientRects().length > 0, words: [...list.querySelectorAll('span')].map(s => s.textContent) }
    })()`)
    assert.deepEqual(await claims(), { shown: false, words: [] }, 'nothing about claims on the page while there are none')
    await bass.call('track_claim', { trackIds: [low] })
    const kept = await mixer.ask('track_set_channel', { trackId: low, gain: 0.1 })
    assert.equal(kept.ok, false)
    assert.match(kept.error, /claimed by bass/)
    assert.equal(await gain(), 1)
    await evaluate(`(() => {
      const field = document.getElementById('strip-${low}-level')
      field.value = String(Number(field.min) + (Number(field.max) - Number(field.min)) / 4)
      field.dispatchEvent(new Event('input', { bubbles: true }))
      field.dispatchEvent(new Event('change', { bubbles: true }))
    })()`, { gesture: true })
    assert.notEqual(await gain(), 1, 'the person moves the fader of a claimed track')
    const listed = await waitFor('the claim on the page', async () => { const c = await claims(); return c.shown && c })
    assert.equal(listed.words.length, 1)
    assert.match(listed.words[0], /^bass has claimed .* You can\.$/)
    await evaluate('document.querySelector("#together-claims button").click()', { gesture: true })
    await waitFor('the claim to go', async () => !(await claims()).shown)
    await mixer.call('track_set_channel', { trackId: low, gain: 0.7 })
    await bass.call('track_claim', { trackIds: [low] })
    console.log('A claimed track refused another agent, let the person move its fader, and was released from the page')

    // A version kept by an agent is on the page for the person, who goes on working. The agent may not then go back over that work, and the
    // person may go where they like.
    const level = () => evaluate(`window.__jigdaw.dispatcher.project.track(${JSON.stringify(kit)}).channel.gain`)
    const { version } = await drums.call('version_keep', { name: 'Dry kit' })
    const dry = await level()
    await evaluate(`window.__jigdaw.dispatcher.setTrackChannel(${JSON.stringify(kit)}, { gain: 0.33 })`)
    const over = await drums.ask('version_open', { version: version.id })
    assert.deepEqual([over.ok, over.kind], [false, 'later-work'])
    assert.match(over.error, /the person edited since "Dry kit" was kept/)
    assert.equal(await level(), 0.33)
    await evaluate('document.querySelector("#versions").open = true')
    await waitFor('the version on the page', () => evaluate('/^Dry kit, kept at .* by drums/.test(document.querySelector("#versions-list span")?.textContent)'))
    await evaluate('document.querySelector("#versions-list button").click()', { gesture: true })
    await waitFor('the piece to be the dry kit', async () => (await level()) === dry)
    assert.deepEqual((await mixer.call('version_list')).versions.map(v => [v.name, v.by, v.here]), [['Dry kit', 'drums', true]])
    await evaluate('document.querySelector("#versions").open = false')
    console.log('An agent kept a version, was refused going back over the person\'s work, and the person went to it from the page')

    const text = await waitFor('the log on the page', async () => {
      const shown = await evaluate('document.querySelector("#together").innerText')
      return shown.includes('Undid') && shown
    })
    assert.match(text, /You said: Bass down a little/)
    assert.match(text, /bass: Add a clip \(Bass\)/)
    assert.match(text, /3 agents/)

    for (const width of [320, 390, 1280]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: width < 720 }, session)
      const size = await evaluate(`(() => {
        const button = document.querySelector('#together-form button').getBoundingClientRect()
        const field = document.querySelector('#together-text')
        return { page: document.documentElement.scrollWidth, window: innerWidth, button: button.height, font: parseFloat(getComputedStyle(field).fontSize), field: field.getBoundingClientRect().width }
      })()`)
      assert.ok(size.page <= size.window, `no sideways scroll at ${width}: ${JSON.stringify(size)}`)
      assert.ok(size.field > 80, `room to type at ${width}: ${JSON.stringify(size)}`)
      if (width < 720) assert.ok(size.button >= 44 && size.font >= 16, `touch size at ${width}: ${JSON.stringify(size)}`)
    }
    console.log('The section fits 320, 390 and 1280 pixels')

    if (process.argv[2]) {
      const { writeFile } = await import('node:fs/promises')
      await evaluate('document.querySelector("#together").scrollIntoView()')
      const { data } = await send('Page.captureScreenshot', { format: 'png' }, session)
      await writeFile(process.argv[2], Buffer.from(data, 'base64'))
    }
    await Promise.all([drums, bass, mixer].map(a => a.close()))
    return { code: 0, lines: ['Three agents and a person made one piece together'] }
  })
  for (const line of result.lines) console.log(line)
  process.exitCode = result.code
} finally {
  await bridge.close()
}
