// tests/mcp/LocalAgent.test.js
//
// The loop is tested against a fixed sequence of fake model responses, never
// a running Ollama: the network call is injected exactly so this suite does
// not depend on a model being installed. src/mcp/LocalAgent.js's own header
// records what was measured against a real one instead.
import { describe, it, expect, vi } from 'vitest'
import { runAgentTurn, toolSchema, MAX_TURNS, CUT_SHORT } from '../../src/mcp/LocalAgent.js'
import { chatCompletions, CHAT_PATH } from '../../src/mcp/ChatCompletions.js'

const surfaceWith = handlers => ({
  tools: Object.entries(handlers).map(([name]) => ({
    name, description: `does ${name}`, inputSchema: { type: 'object', properties: {} }
  })),
  call: vi.fn(async (name, input) => handlers[name](input))
})

describe('toolSchema', () => {
  it('maps a jigdaw.mcp tool list to the function-calling shape', () => {
    const schema = toolSchema([
      { name: 'status', description: 'the state', inputSchema: { type: 'object', properties: {} } }
    ])
    expect(schema).toEqual([
      { type: 'function', function: { name: 'status', description: 'the state', parameters: { type: 'object', properties: {} } } }
    ])
  })
})

describe('runAgentTurn', () => {
  it('answers directly when the model calls no tool', async () => {
    const surface = surfaceWith({})
    const chat = vi.fn(async () => ({ message: { role: 'assistant', content: 'hello' } }))
    const steps = []
    const result = await runAgentTurn({ surface, chat, model: 'x', prompt: 'hi', onStep: s => steps.push(s) })

    expect(result.turns).toBe(1)
    expect(surface.call).not.toHaveBeenCalled()
    expect(steps).toEqual([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hello' }
    ])
  })

  it('routes a tool call through surface.call and feeds the result back', async () => {
    const surface = surfaceWith({ status: async () => ({ ok: true, revision: 3 }) })
    // `messages` is one array, mutated in place across turns, so a mock that
    // only records the reference would see every call's argument as whatever
    // the array looks like once the whole loop finishes. Snapshotting with a
    // spread on the way in is what makes "what did turn N see" answerable.
    const seenMessages = []
    const chat = vi.fn(async ({ messages }) => {
      seenMessages.push([...messages])
      return seenMessages.length === 1
        ? { message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'status', arguments: {} } }] } }
        : { message: { role: 'assistant', content: 'revision 3' } }
    })

    const steps = []
    const result = await runAgentTurn({ surface, chat, model: 'x', prompt: 'status?', onStep: s => steps.push(s) })

    expect(surface.call).toHaveBeenCalledWith('status', {})
    expect(result.turns).toBe(2)
    // The second call's messages include the tool result as a 'tool' message.
    expect(seenMessages[1].at(-1)).toEqual({ role: 'tool', content: JSON.stringify({ ok: true, revision: 3 }) })
    expect(steps.map(s => s.role)).toEqual(['user', 'tool_call', 'tool_result', 'assistant'])
  })

  it('parses stringified arguments the same as an object, for a model that stringifies them', async () => {
    const surface = surfaceWith({ parameter_set: async input => ({ ok: true, received: input }) })
    const chat = vi.fn()
      .mockResolvedValueOnce({
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [{ function: { name: 'parameter_set', arguments: '{"nodeId":"n1","value":0.5}' } }]
        }
      })
      .mockResolvedValueOnce({ message: { role: 'assistant', content: 'done' } })

    await runAgentTurn({ surface, chat, model: 'x', prompt: 'turn it up', onStep: () => {} })
    expect(surface.call).toHaveBeenCalledWith('parameter_set', { nodeId: 'n1', value: 0.5 })
  })

  it('stops after MAX_TURNS rather than looping forever on a model that never stops calling tools', async () => {
    const surface = surfaceWith({ status: async () => ({ ok: true }) })
    const chat = vi.fn(async () => ({
      message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'status', arguments: {} } }] }
    }))
    const result = await runAgentTurn({ surface, chat, model: 'x', prompt: 'loop', onStep: () => {} })

    expect(result.turns).toBe(MAX_TURNS)
    expect(chat).toHaveBeenCalledTimes(MAX_TURNS)
  })

  it('does not start another tool after a running tool finishes during cancellation', async () => {
    const controller = new AbortController()
    const surface = surfaceWith({ first: async () => { controller.abort(); return { ok: true } }, second: async () => ({ ok: true }) })
    const chat = vi.fn(async () => ({
      message: { role: 'assistant', tool_calls: ['first', 'second'].map(name => ({ function: { name, arguments: {} } })) }
    }))
    await expect(runAgentTurn({ surface, chat, model: 'x', prompt: 'edit', signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' })
    expect(surface.call).toHaveBeenCalledExactlyOnceWith('first', {})
    expect(chat).toHaveBeenCalledTimes(1)
  })
})

describe('a conversation', () => {
  const says = content => ({ message: { role: 'assistant', content } })
  const calls = (...names) => ({ message: { role: 'assistant', content: '', tool_calls: names.map(name => ({ id: name, function: { name, arguments: {} } })) } })
  const roles = messages => messages.map(m => m.role)

  it('gives the model what was said and done before, with the next prompt', async () => {
    const surface = surfaceWith({ status: async () => ({ ok: true }) })
    const seen = []
    const replies = [calls('status'), says('All well.'), says('It was status.')]
    const chat = async ({ messages }) => { seen.push(structuredClone(messages)); return replies.shift() }
    const messages = []
    await runAgentTurn({ messages, surface, chat, prompt: 'how is it?' })
    await runAgentTurn({ messages, surface, chat, prompt: 'what did you run?' })
    expect(seen.at(-1).map(m => m.content || m.tool_calls[0].id)).toEqual(['how is it?', 'status', '{"ok":true}', 'All well.', 'what did you run?'])
    expect(messages.at(-1).content).toBe('It was status.')
  })

  it('takes back a prompt nothing came of, and keeps what was there before it', async () => {
    const surface = surfaceWith({})
    const messages = [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }]
    const before = structuredClone(messages)
    await expect(runAgentTurn({ messages, surface, chat: async () => { throw new Error('no server') }, prompt: 'c' })).rejects.toThrow('no server')
    expect(messages).toEqual(before)
  })

  it('keeps the tools that ran before a stop, and no call without its answer', async () => {
    const controller = new AbortController()
    const surface = surfaceWith({ first: async () => { controller.abort(); return { ok: true, trackId: 't1' } }, second: async () => ({ ok: true }) })
    const messages = []
    await expect(runAgentTurn({ messages, surface, chat: async () => calls('first', 'second'), prompt: 'edit', signal: controller.signal })).rejects.toThrow()
    expect(roles(messages)).toEqual(['user', 'assistant', 'tool', 'assistant'])
    expect(messages[1].tool_calls.map(c => c.id)).toEqual(['first'])
    expect(messages[2].content).toContain('t1')
    expect(messages.at(-1).content).toBe(CUT_SHORT)
  })

  it('drops a call whose arguments cannot be read, which a server would refuse with every later prompt', async () => {
    const surface = surfaceWith({ status: async () => ({ ok: true }) })
    const bad = { message: { role: 'assistant', content: '', tool_calls: [{ id: 'x', function: { name: 'status', arguments: '{"a":' } }] } }
    const messages = []
    await expect(runAgentTurn({ messages, surface, chat: async () => bad, prompt: 'go' })).rejects.toThrow()
    expect(messages).toEqual([])
    const replies = [calls('status'), bad]
    await expect(runAgentTurn({ messages, surface, chat: async () => replies.shift(), prompt: 'go' })).rejects.toThrow()
    expect(roles(messages)).toEqual(['user', 'assistant', 'tool', 'assistant'])
    expect(messages.at(-1).content).toBe(CUT_SHORT)
  })

  it('ends on a reply when the rounds run out, so the next prompt can follow it', async () => {
    const surface = surfaceWith({ status: async () => ({ ok: true }) })
    const messages = []
    await runAgentTurn({ messages, surface, chat: async () => calls('status'), prompt: 'loop' })
    expect(messages.at(-1)).toMatchObject({ role: 'assistant', content: expect.stringContaining(`${MAX_TURNS} rounds`) })
  })
})

describe('Chat Completions', () => {
  it('says what is wrong where there is no model server, and not the web page that came back', async () => {
    vi.stubGlobal('fetch', async () => new Response('<html>Not allowed</html>', { status: 405, headers: { 'content-type': 'text/html; charset=utf-8' } }))
    try {
      await expect(chatCompletions({ messages: [], tools: [] })).rejects.toThrow(/^Model endpoint returned 405: Chat needs Jiggy running/)
    } finally { vi.unstubAllGlobals() }
  })

  const event = (delta) => 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\r\n\r\n'
  const headers = { 'content-type': 'text/event-stream' }
  const done = 'data: [DONE]\n\n'

  it('handles an SSE tool call fragmented across events and keeps the response ID', async () => {
    const bytes = new TextEncoder().encode(
      event({ content: 'café ' }) +
      event({ tool_calls: [{ index: 0, id: 'tool-1', function: { name: 'status', arguments: '{' } }] }) +
      event({ tool_calls: [{ index: 0, function: { arguments: '}' } }] }) + done
    )
    const request = vi.fn(async () => new Response(new ReadableStream({
      start (controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
        controller.close()
      }
    }), { headers }))
    const deltas = []
    vi.stubGlobal('fetch', request)
    try {
      const { message } = await chatCompletions({ model: 'glimmer', messages: [], tools: [], onDelta: delta => deltas.push(delta) })
      expect(request.mock.calls[0][0]).toBe(CHAT_PATH)
      expect(JSON.parse(request.mock.calls[0][1].body).stream).toBe(true)
      expect(deltas).toEqual(['café '])
      expect(message.tool_calls).toEqual([{ id: 'tool-1', type: 'function', function: { name: 'status', arguments: '{}' } }])
    } finally { vi.unstubAllGlobals() }
  })

  it('does not execute a streamed tool call if the response ends incomplete', async () => {
    const surface = surfaceWith({ status: () => ({ ok: true }) })
    vi.stubGlobal('fetch', async () => new Response(
      event({ tool_calls: [{ index: 0, id: 'tool-1', function: { name: 'status', arguments: '{}' } }] }), { headers }
    ))
    try {
      await expect(runAgentTurn({ surface, prompt: 'status?', chat: chatCompletions }))
        .rejects.toThrow(/ended before the response was complete/)
      expect(surface.call).not.toHaveBeenCalled()
    } finally { vi.unstubAllGlobals() }
  })

  it('includes tool_call_id in follow-up messages', async () => {
    const surface = surfaceWith({ status: () => ({ ok: true }) })
    const seen = []
    vi.stubGlobal('fetch', async (_url, request) => {
      seen.push(JSON.parse(request.body))
      const message = seen.length === 1
        ? { role: 'assistant', tool_calls: [{ id: 'tool-1', type: 'function', function: { name: 'status', arguments: '{}' } }] }
        : { role: 'assistant', content: 'Ready.' }
      return Response.json({ choices: [{ message }] })
    })
    try {
      await runAgentTurn({ surface, prompt: 'status?', chat: chatCompletions })
      expect(seen[1].messages.at(-1)).toEqual({ role: 'tool', tool_call_id: 'tool-1', content: '{"ok":true}' })
    } finally { vi.unstubAllGlobals() }
  })
})
