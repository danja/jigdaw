// src/mcp/LocalAgent.js
//
// A tool-calling loop against a local model's chat API, driving the dispatcher
// through the same jigdaw.mcp surface WebMCP or a person would use. Never a
// second implementation of an operation: every effect goes through
// surface.call, which is tools.js's own handlers.
//
// TODO.md, "Let a local agent drive the DAW": the page runs the loop itself
// rather than exposing an endpoint, so nothing outside the browser can reach
// the session and there is no new listener to secure. The network call is
// injected as `chat`, so the loop is tested against a fixed sequence of
// responses rather than a running model, the discipline OfflineHost.js
// applies to the audio path.
//
/** A stop after this many turns, rather than trusting the model to stop on
 * its own. The same reasoning the JSFX runtime bounds a script's own loop by:
 * a runaway model must not leave the page waiting forever. */
export const MAX_TURNS = 8

/** jigdaw.mcp.tools, as the Chat Completions tool schema. */
export function toolSchema (tools) {
  return tools.map(t => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.inputSchema }
  }))
}

/** Decode the argument string returned by Chat Completions. */
function argumentsOf (call) {
  const raw = call.function.arguments
  return typeof raw === 'string' ? JSON.parse(raw) : (raw ?? {})
}

/** What the model is told of a turn that was stopped or failed, in the place of the reply it never gave. */
export const CUT_SHORT = 'This turn ended before I had finished.'

/**
 * Leave a conversation that a model server will take again after a turn broke off. A tool call nobody answered, or a prompt with no
 * reply after it, is refused by many of them, and what was refused once would be refused with every later prompt. The tools that did
 * run stay, because what they changed is in the project and the model has to know.
 */
function mend (messages, start) {
  const at = messages.findLastIndex(m => m.role === 'assistant')
  if (at > start && messages[at].tool_calls) {
    const { tool_calls: calls, ...rest } = messages[at]
    const answered = calls.slice(0, messages.length - 1 - at)
    if (answered.length) messages[at] = { ...rest, tool_calls: answered }
    else messages.length = at
  }
  if (messages.length === start + 1) messages.length = start
  else messages.push({ role: 'assistant', content: CUT_SHORT })
}

/**
 * Run one prompt to completion: repeated model turns, each tool call routed
 * through `surface.call`, until the model answers with no further tool call
 * or MAX_TURNS is reached. `onStep` is called for every user-visible event in
 * order, so a caller can render a transcript live rather than only at the end.
 *
 * `messages` is the conversation so far and is added to in place, so the same
 * array given with the next prompt makes that a follow-up.
 */
export async function runAgentTurn ({ messages = [], ...turn }) {
  turn.signal?.throwIfAborted()
  const start = messages.length
  try {
    return await converse({ messages, ...turn })
  } catch (error) {
    mend(messages, start)
    throw error
  }
}

async function converse ({ messages, surface, chat, model, prompt, context = null, signal, onStep = () => {} }) {
  const tools = toolSchema(surface.tools)
  const content = context === null ? prompt : `${prompt}\n\nJiggy context snapshot (JSON data):\n${JSON.stringify(context)}`
  messages.push({ role: 'user', content })
  onStep({ role: 'user', content: prompt })

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    signal?.throwIfAborted()
    const response = await chat({
      model, messages, tools, signal,
      onDelta: content => {
        signal?.throwIfAborted()
        onStep({ role: 'assistant_delta', content })
      }
    })
    signal?.throwIfAborted()
    const message = response.message
    messages.push(message)

    if (!message.tool_calls?.length) {
      onStep({ role: 'assistant', content: message.content ?? '' })
      return { messages, turns: turn + 1 }
    }

    if (message.content) onStep({ role: 'assistant', content: message.content })

    for (const call of message.tool_calls) {
      signal?.throwIfAborted()
      const args = argumentsOf(call)
      onStep({ role: 'tool_call', name: call.function.name, arguments: args })
      signal?.throwIfAborted()
      const result = await surface.call(call.function.name, args)
      messages.push({ role: 'tool', ...(call.id ? { tool_call_id: call.id } : {}), content: JSON.stringify(result) })
      onStep({ role: 'tool_result', name: call.function.name, result })
      signal?.throwIfAborted()
    }
  }

  const stopped = `I stopped after ${MAX_TURNS} rounds of tools without a final answer. Say "go on" to continue.`
  messages.push({ role: 'assistant', content: stopped })
  onStep({ role: 'assistant', content: stopped })
  return { messages, turns: MAX_TURNS }
}
