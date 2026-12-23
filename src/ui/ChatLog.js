// src/ui/ChatLog.js
//
// The conversation in the Chat tab: what the person said at the right, replies as Markdown at the left, and each tool call as one line
// that opens to show exactly what was sent and what came back. It draws the steps src/mcp/LocalAgent.js reports and knows nothing of models.
// Who is speaking is said in words for a screen reader, and shown by the side and the shape as well as the colour.
import { createMarkdown } from './Markdown.js'

const GIST_VALUES = 3
const GIST_LENGTH = 40
// How far from the end still counts as reading the end, in pixels.
const NEAR_END = 60

const short = text => (text.length > GIST_LENGTH ? `${text.slice(0, GIST_LENGTH - 1)}…` : text)

/** The first few plain values of a call, so a folded line says what it was about. */
function gist (args) {
  return Object.entries(args).filter(([, value]) => ['string', 'number', 'boolean'].includes(typeof value))
    .slice(0, GIST_VALUES).map(([name, value]) => `${name}: ${short(String(value))}`).join(', ')
}

/**
 * @param element where the conversation is drawn
 * @param scroller what scrolls it
 * @param schedule calls its function before the next frame, so a fast model is drawn once a frame and not once a word
 */
export function createChatLog (document, { element, scroller, schedule }) {
  const markdown = createMarkdown(document)
  let reply = null
  let call = null

  const make = (tag, className, ...children) => {
    const made = document.createElement(tag)
    made.className = className
    made.append(...children)
    return made
  }
  const json = value => make('pre', 'chat-json', JSON.stringify(value, null, 2))

  /** Draw something, and stay at the end if that is where the person was reading. */
  function follow (draw, { always = false } = {}) {
    const atEnd = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < NEAR_END
    draw()
    if (always || atEnd) scroller.scrollTop = scroller.scrollHeight
  }
  const add = (item, options) => follow(() => element.append(item), options)

  function message (kind, speaker, body) {
    return make('div', `chat-message ${kind}`, make('span', 'visually-hidden', `${speaker}: `), body)
  }

  function startReply () {
    const view = markdown.view()
    const item = message('assistant', 'Reply', view.element)
    item.setAttribute('aria-busy', 'true')
    reply = { view, item, text: '', waiting: false }
    add(item)
  }

  function drawReply (current) {
    current.waiting = false
    if (reply === current) follow(() => current.view.update(current.text))
  }

  /** The reply being written is as long as it will get. */
  function endReply (text) {
    if (!reply) return
    const { view, item } = reply
    follow(() => view.update(text ?? reply.text))
    item.removeAttribute('aria-busy')
    reply = null
  }

  function startCall ({ name, arguments: args }) {
    const state = make('span', 'chat-call-state', 'Running')
    const about = make('span', 'chat-call-about', gist(args))
    const item = make('details', 'chat-call running', make('summary', '', state, make('code', '', name), about), make('h3', '', 'Sent'), json(args))
    call = { name, item, state, about }
    add(item)
  }

  function endCall ({ result }) {
    if (!call) return
    const { item, state, about } = call
    const refused = result?.ok === false
    follow(() => {
      item.className = `chat-call ${refused ? 'failed' : 'done'}`
      state.textContent = refused ? 'Not done' : 'Done'
      if (refused && result.error) about.textContent = String(result.error)
      item.append(make('h3', '', 'Came back'), json(result))
    })
    call = null
  }

  return {
    /** One step of a turn, as runAgentTurn gives them. */
    step (step) {
      if (step.role === 'user') return add(message('user', 'You', make('div', 'chat-bubble', step.content)), { always: true })
      if (step.role === 'assistant_delta') {
        if (!reply) startReply()
        reply.text += step.content
        if (!reply.waiting) {
          const current = reply
          current.waiting = true
          schedule(() => drawReply(current))
        }
        return
      }
      if (step.role === 'assistant') {
        if (!step.content.trim() && !reply) return this.notice('The model sent an empty reply.')
        if (!reply) startReply()
        return endReply(step.content)
      }
      if (step.role === 'tool_call') return startCall(step)
      if (step.role === 'tool_result') return endCall(step)
      throw new Error(`no such step in a chat: ${step.role}`)
    },
    /** What the call being made is waiting for, or that it is running. */
    callState (text) { if (call) call.state.textContent = text },
    /** Something the page says and nobody in the conversation did. */
    notice (text, kind = 'info') { add(make('p', `chat-notice ${kind}`, text)) },
    /** A turn is over, however it ended: nothing is left looking as if it were still going. */
    settle () {
      endReply()
      if (call) {
        call.item.className = 'chat-call failed'
        call.state.textContent = 'Stopped'
        call = null
      }
    },
    clear () {
      reply = null
      call = null
      element.replaceChildren()
    },
    /** Run something that changes the room the conversation has, and stay at the end of it if that is where the person was. */
    follow,
    get empty () { return !element.firstChild }
  }
}
