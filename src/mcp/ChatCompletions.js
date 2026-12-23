// src/mcp/ChatCompletions.js
export const CHAT_PATH = '/_jiggy/chat/completions'

/** Transport for llama.cpp and Basalt using their shared Chat Completions API. */
export async function chatCompletions ({ model, messages, tools, signal, onDelta }) {
  const response = await fetch(CHAT_PATH, {
    method: 'POST', signal, redirect: 'error',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, messages, tools, stream: Boolean(onDelta) })
  })
  if (!response.ok) {
    // A published copy of the studio has no model behind it, and answers with a web page nobody wants to read here.
    const page = response.headers.get('content-type')?.includes('text/html')
    throw new Error(`Model endpoint returned ${response.status}: ${page ? 'Chat needs Jiggy running on this computer (npm run serve) with a local model server' : await response.text()}`)
  }
  if (response.headers.get('content-type')?.includes('text/event-stream')) {
    return { message: await readCompletionStream(response.body, signal, onDelta) }
  }
  const result = await response.json()
  if (result.choices?.[0]?.finish_reason === 'length') throw new Error('The model reached its response length limit')
  const message = result.choices?.[0]?.message
  if (!message) throw new Error(result.error?.message ?? 'The model returned no assistant message')
  return { message }
}

async function readCompletionStream (body, signal, onDelta) {
  if (!body) throw new Error('The model returned an empty stream')
  const reader = body.getReader()
  const decoder = new TextDecoder()
  const message = { role: 'assistant', content: '' }
  const calls = new Map()
  let buffer = ''
  let data = []
  function readLine (line) {
    if (line.startsWith('data:')) data.push(line.slice(5).trimStart())
    if (line || !data.length) return false
    const payload = data.join('\n')
    data = []
    if (payload === '[DONE]') return true
    const event = JSON.parse(payload)
    if (event.error) throw new Error(event.error.message ?? 'Model stream error')
    const choice = event.choices?.[0]
    if (choice?.finish_reason === 'length') throw new Error('The model reached its response length limit')
    const delta = choice?.delta
    if (delta?.content) {
      message.content += delta.content
      onDelta?.(delta.content)
    }
    if (delta?.reasoning_content) message.reasoning_content = (message.reasoning_content ?? '') + delta.reasoning_content
    for (const fragment of delta?.tool_calls ?? []) {
      if (!Number.isSafeInteger(fragment.index) || fragment.index < 0) throw new Error('Model sent a tool call without its index')
      if (!calls.has(fragment.index)) calls.set(fragment.index, { id: '', type: 'function', function: { name: '', arguments: '' } })
      const call = calls.get(fragment.index)
      if (fragment.id) call.id = fragment.id
      call.function.name += fragment.function?.name ?? ''
      call.function.arguments += fragment.function?.arguments ?? ''
    }
    return false
  }
  function complete () {
    if (calls.size) {
      message.tool_calls = [...calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => call)
      if (message.tool_calls.some(call => !call.id || !call.function.name || !call.function.arguments)) {
        throw new Error('The model did not finish its tool call')
      }
    }
    return message
  }
  const cancel = () => { reader.cancel().catch(() => {}) }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    for (;;) {
      signal?.throwIfAborted()
      const { value, done } = await reader.read()
      signal?.throwIfAborted()
      buffer += decoder.decode(value, { stream: !done })
      let end
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end).replace(/\r$/, '')
        buffer = buffer.slice(end + 1)
        if (readLine(line)) return complete()
      }
      if (done) {
        if (buffer) readLine(buffer.replace(/\r$/, ''))
        if (readLine('')) return complete()
        throw new Error('The model stream ended before the response was complete')
      }
    }
  } finally {
    signal?.removeEventListener('abort', cancel)
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
