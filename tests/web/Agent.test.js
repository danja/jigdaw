// tests/web/Agent.test.js
//
// The Chat tab over the page's own markup, with a model that answers from a list. What a turn does to the project is
// tests/mcp/LocalAgent.test.js; what the conversation looks like is tests/ui/ChatLog.test.js; the real layout and a real key are
// bin/check-chat.js.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { parseHTML } from 'linkedom'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createAgent } from '../../web/app/Agent.js'
import { CHAT } from '../../src/mcp/ActorName.js'

const markup = readFileSync(resolve(import.meta.dirname, '../../web/index.html'), 'utf8')
const says = content => ({ role: 'assistant', content })
const calls = (name, args = {}) => ({ role: 'assistant', content: '', tool_calls: [{ id: 'c1', function: { name, arguments: JSON.stringify(args) } }] })
const until = async (what, test) => {
  for (let i = 0; i < 200; i++) { if (test()) return; await new Promise(resolve => setTimeout(resolve, 1)) }
  throw new Error(`waited for ${what}`)
}
afterEach(() => vi.unstubAllGlobals())

function chat (...replies) {
  const results = {}
  const { document, window } = parseHTML(markup)
  const $ = id => document.getElementById(id)
  let focused = null
  Object.defineProperty(document, 'activeElement', { get: () => focused, configurable: true })
  window.HTMLElement.prototype.focus = function () { focused = this }
  const view = {
    innerHeight: 900,
    scrollY: 0,
    requestAnimationFrame: draw => draw(),
    matchMedia: () => ({ matches: false }),
    addEventListener () {},
    ResizeObserver: class { observe () {} }
  }
  const asked = []
  vi.stubGlobal('fetch', async (_, { body, signal }) => {
    asked.push(JSON.parse(body).messages)
    const reply = replies.shift()
    if (reply instanceof Error) throw reply
    if (reply === 'wait') return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    return Response.json({ choices: [{ message: reply }] })
  })
  const ran = []
  const dispatcher = { project: { revision: 4, info: { title: 'Tune' }, transport: {} } }
  const ctx = {
    document, window: view, $, log () {}, dispatcher,
    selection: { kind: null, ids: [], subscribe () {} },
    engine: { context: { resume: async () => {} } },
    runtime: { ensureRunning: async () => dispatcher },
    mcpSurface: {
      tools: ['status', 'track_add', 'audio_compare'].map(name => ({ name, description: name, inputSchema: { type: 'object', properties: {} } })),
      call: async (...call) => { ran.push(call); return { ok: true, trackId: 't1', ...results[call[0]] } }
    }
  }
  const agent = createAgent(ctx)
  agent.mount()
  const send = async text => { $('agent-prompt').value = text; await agent.askAgent() }
  return { $, agent, asked, results, ran, send, focused: () => focused, log: () => $('agent-log').textContent }
}

describe('the Chat tab', () => {
  it('opens on something to start from, which goes away once something is said', async () => {
    const { $, send, focused } = chat(says('Hello'))
    expect($('chat-start').hidden).toBe(false)
    expect($('agent-new').hidden).toBe(true)
    const idea = $('chat-ideas').querySelector('button')
    idea.click()
    expect($('agent-prompt').value).toBe(idea.textContent)
    expect(focused()).toBe($('agent-prompt'))
    await send('hi')
    expect($('chat-start').hidden).toBe(true)
    expect($('agent-new').hidden).toBe(false)
    expect($('agent-prompt').value).toBe('')
  })

  it('draws a reply as Markdown', async () => {
    const { $, send } = chat(says('It is **loud**.'))
    await send('how is it?')
    expect($('agent-log').querySelector('strong').textContent).toBe('loud')
    expect($('agent-status').textContent).toBe('Done.')
  })

  it('gives the model the conversation so far, until a new chat is asked for', async () => {
    const { $, asked, send, log, focused } = chat(says('A'), says('B'), says('C'))
    await send('one')
    await send('two')
    expect(asked[1].map(m => m.content)).toEqual(['one', 'A', 'two'])
    $('agent-new').click()
    expect(log()).toBe('')
    expect($('chat-start').hidden).toBe(false)
    expect(focused()).toBe($('agent-prompt'))
    await send('three')
    expect(asked[2].map(m => m.content)).toEqual(['three'])
  })

  it('shows Stop in the place of Send while it works, and leaves what was typed meanwhile', async () => {
    const { $, agent, send, log, asked } = chat('wait')
    const turn = send('go')
    await until('the request', () => asked.length === 1)
    expect([$('agent-send').hidden, $('agent-cancel').hidden, $('agent-new').hidden]).toEqual([true, false, true])
    $('agent-prompt').value = 'and then'
    agent.cancel()
    await turn
    expect([$('agent-send').hidden, $('agent-cancel').hidden]).toEqual([false, true])
    expect(log()).toContain('Stopped.')
    expect($('agent-status').textContent).toBe('Chat stopped.')
    expect($('agent-prompt').value).toBe('and then')
  })

  it('puts a message nothing came of back in the box, and says why where the person is looking', async () => {
    const { $, asked, send, log } = chat(new Error('no server'), says('A'))
    await send('one')
    expect(log()).toContain('no server')
    expect($('agent-prompt').value).toBe('one')
    await send('one')
    expect(asked[1].map(m => m.content)).toEqual(['one'])
  })

  it('asks before an edit, says it is waiting, and does not run what is skipped', async () => {
    const { $, ran, send } = chat(calls('track_add', { label: 'Bass' }), says('ok'), calls('track_add', { label: 'Keys' }), says('ok'))
    const state = () => [...$('agent-log').querySelectorAll('.chat-call-state')].at(-1).textContent
    let turn = send('add a bass')
    await until('the proposal', () => !$('agent-review').hidden)
    expect(state()).toBe('Waiting for you')
    expect($('agent-proposal-name').textContent).toBe('track_add')
    expect(ran).toEqual([])
    $('agent-apply').onclick()
    await turn
    expect(ran).toEqual([['track_add', { label: 'Bass' }, { by: CHAT }]])
    expect(state()).toBe('Done')
    turn = send('add keys')
    await until('the proposal', () => !$('agent-review').hidden)
    $('agent-skip').onclick()
    await turn
    expect(ran).toHaveLength(1)
    expect(state()).toBe('Not done')
  })

  it('starts the model afresh when another session is opened, but not when the model opened it', async () => {
    const { agent, asked, send, log } = chat(says('A'), says('B'), says('C'))
    agent.pieceOpened()
    expect(log()).toBe('')
    await send('one')
    agent.pieceOpened(CHAT)
    await send('two')
    expect(asked[1]).toHaveLength(3)
    agent.pieceOpened()
    expect(log()).toContain('Another session was opened')
    await send('three')
    expect(asked[2].map(m => m.content)).toEqual(['three'])
  })
})

describe('hearing a comparison', () => {
  const compared = async matchGainDb => {
    const page = chat(calls('audio_compare'), says('Compared.'))
    page.results.audio_compare = { previewId: 'p1', matchGainDb }
    await page.send('Compare them')
    return page
  }

  it('plays both as loud as the quieter unless told not to, and says which it turned down', async () => {
    const { $, agent, ran } = await compared({ before: 0, after: -3.14 })
    expect($('agent-preview').hidden).toBe(false)
    expect($('agent-match-row').hidden).toBe(false)
    expect($('agent-match-said').textContent).toBe('(after turned down 3.1 dB)')
    $('agent-match').checked = true
    await agent.audition('after')
    expect(ran.at(-1)).toEqual(['audio_preview', { action: 'after', previewId: 'p1', matchLoudness: true }])
    $('agent-match').checked = false
    await agent.audition('before')
    expect(ran.at(-1)[1]).toEqual({ action: 'before', previewId: 'p1', matchLoudness: false })
  })

  it('leaves the choice out, and plays them as they are, where they cannot be matched', async () => {
    const { $, agent, ran } = await compared(null)
    expect($('agent-preview').hidden).toBe(false)
    expect($('agent-match-row').hidden).toBe(true)
    $('agent-match').checked = true
    await agent.audition('after')
    expect(ran.at(-1)[1].matchLoudness).toBe(false)
  })
})
