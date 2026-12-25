// web/app/Agent.js
//
// TODO.md, "Let a local agent drive the DAW". The page runs the loop itself,
// against a model server the person names, rather than exposing an endpoint
// of its own: nothing outside this tab can reach the session, and the surface
// it drives is the same jigdaw.mcp surface the console and WebMCP already use,
// never a second implementation of an operation.
import { runAgentTurn } from '../../src/mcp/LocalAgent.js'
import { chatCompletions } from '../../src/mcp/ChatCompletions.js'
import { agentContext } from './AgentContext.js'
import { READ_ONLY } from '../../src/mcp/ToolKinds.js'
import { CHAT } from '../../src/mcp/ActorName.js'
import { createChatLog } from '../../src/ui/ChatLog.js'
import { sendOnEnter } from '../../src/ui/ChatComposer.js'

// Below the chat, before the bar at the foot, in pixels.
const GAP = 8
// What a conversation and the message box need between them, in pixels.
const LEAST_ROOM = 320

export function createAgent (ctx) {
  const { document, $, log } = ctx
  let active = null
  let previewId = null
  // What the model is given with the next prompt, so a follow-up is one.
  let conversation = []
  const chatLog = createChatLog(document, {
    element: $('agent-log'),
    scroller: $('chat-scroll'),
    schedule: draw => ctx.window.requestAnimationFrame(draw)
  })

  /** The line over the message box. Seen while something is happening; at rest it is only spoken, since the conversation shows how it ended. */
  function status (text, { busy = false } = {}) {
    $('agent-status').textContent = text
    $('agent-status').classList.toggle('idle', !busy)
  }

  /** The start of a conversation has something to start from, and a conversation has a way to start another. */
  function showStart () {
    $('chat-start').hidden = !chatLog.empty
    $('agent-new').hidden = chatLog.empty || active !== null
  }

  function newChat () {
    if (active) return
    conversation = []
    chatLog.clear()
    showPreview(null)
    status('New chat.')
    showStart()
    $('agent-prompt').focus()
  }

  /** Ids are numbered from the start in every session, so what the model knew of the last one would name the wrong things in this one. */
  function pieceOpened (by) {
    if (by === CHAT || chatLog.empty) return
    conversation = []
    chatLog.notice('Another session was opened. The model starts afresh from here.')
  }

  function refreshContext ({ forTurn = false } = {}) {
    if (active && !forTurn) return
    const enabled = $('agent-share-context').checked
    $('agent-context-details').hidden = !enabled
    if (!enabled) return null
    const context = agentContext(ctx.dispatcher?.project, ctx.selection, ctx.arrangement?.rollClipId)
    $('agent-context-data').textContent = context
      ? JSON.stringify(context, null, 2)
      : 'Project context will be available when the studio starts.'
    return context
  }

  function review (name, args, signal) {
    const box = $('agent-review')
    const apply = $('agent-apply')
    const skip = $('agent-skip')
    $('agent-proposal-name').textContent = name
    $('agent-proposal').textContent = JSON.stringify(args, null, 2)
    status('Review the proposed tool call.', { busy: true })
    chatLog.callState('Waiting for you')
    chatLog.follow(() => { box.hidden = false })
    return new Promise(resolve => {
      function finish (approved) {
        signal.removeEventListener('abort', stopped)
        apply.onclick = null
        skip.onclick = null
        if (box.contains(document.activeElement)) $('agent-cancel').focus()
        box.hidden = true
        chatLog.callState('Running')
        if (approved) status(`Running ${name}.`, { busy: true })
        resolve(approved)
      }
      const stopped = () => finish(false)
      apply.onclick = () => finish(true)
      skip.onclick = () => finish(false)
      if (signal.aborted) stopped()
      else signal.addEventListener('abort', stopped, { once: true })
    })
  }

  function reviewedSurface (surface, dispatcher, signal) {
    return {
      tools: surface.tools,
      async call (name, args) {
        const tool = surface.tools.find(t => t.name === name)
        if (!tool || READ_ONLY.has(name)) return surface.call(name, args, { by: CHAT })
        const project = dispatcher.project
        const revision = project.revision
        if (!(await review(name, args, signal))) return { ok: false, error: 'The user did not apply this tool call' }
        signal.throwIfAborted()
        if (ctx.dispatcher !== dispatcher || dispatcher.project !== project || dispatcher.project.revision !== revision) {
          return { ok: false, error: 'The project changed during review. Propose the edit again for the current revision.' }
        }
        const guarded = Object.hasOwn(tool.inputSchema?.properties ?? {}, 'expectedRevision')
        return surface.call(name, guarded ? { expectedRevision: revision, ...args } : args, { by: CHAT })
      }
    }
  }

  /** Offer the two versions of `comparison`, an audio_compare result, or nothing for null. */
  function showPreview (comparison) {
    previewId = comparison?.previewId ?? null
    const match = comparison?.matchGainDb ?? null
    chatLog.follow(() => {
      $('agent-preview').hidden = !previewId
      // Left out where the two cannot be matched. What it does to the sound is said beside it, since it is on to begin with.
      $('agent-match-row').hidden = !match
      if (!match) return
      const [version, gain] = match.before < match.after ? ['before', match.before] : ['after', match.after]
      const said = gain < -0.05 ? `(${version} turned down ${(-gain).toFixed(1)} dB)` : '(they are already)'
      $('agent-match-said').textContent = said
      $('agent-match-row').title = `Hear both as loud as the quieter one ${said}`
    })
  }

  async function audition (action) {
    if (!previewId) return
    const id = previewId
    try {
      if (action !== 'stop') await ctx.engine.context.resume()
      if (previewId !== id) return
      const matchLoudness = !$('agent-match-row').hidden && $('agent-match').checked
      const result = await ctx.mcpSurface.call('audio_preview', { action, previewId: id, matchLoudness })
      if (!result.ok) {
        showPreview(null)
        chatLog.notice(result.error, 'error')
      }
    } catch (error) {
      chatLog.notice(error.message, 'error')
    }
  }

  async function askAgent () {
    if (active) return
    const field = $('agent-prompt')
    const prompt = field.value.trim()
    if (!prompt) return
    const model = $('agent-model').value.trim()
    const send = $('agent-send')
    const stop = $('agent-cancel')
    if (!model) { chatLog.notice('Enter a model name.', 'error'); showStart(); return }
    const controller = new AbortController()
    const { signal } = controller
    active = controller
    const sending = document.activeElement === send
    send.hidden = true
    stop.hidden = false
    if (sending) stop.focus()
    $('agent-share-context').disabled = true
    status('Starting chat.', { busy: true })
    const messages = conversation
    const before = messages.length
    try {
      const dispatcher = await ctx.runtime.ensureRunning()
      signal.throwIfAborted()
      const project = dispatcher.project
      $('agent-context').textContent = `${project.info?.title || 'Untitled project'} · revision ${project.revision}`
      const context = refreshContext({ forTurn: true })
      status('Waiting for the model.', { busy: true })
      field.value = ''
      await runAgentTurn({
        messages,
        surface: reviewedSurface(ctx.mcpSurface, dispatcher, signal),
        chat: chatCompletions,
        model,
        prompt,
        context,
        signal,
        onStep (step) {
          chatLog.step(step)
          if (step.role === 'user') showStart()
          if (step.role === 'tool_result' && step.name === 'audio_compare') showPreview(step.result)
          if (!signal.aborted) {
            status(step.role === 'tool_call' ? `Running ${step.name}.`
              : step.role === 'assistant_delta' ? 'Receiving reply.' : 'Waiting for the model.', { busy: true })
          }
        }
      })
      status('Done.')
    } catch (error) {
      const stopped = signal.aborted
      chatLog.settle()
      chatLog.notice(stopped ? 'Stopped.' : error.message, stopped ? 'info' : 'error')
      status(stopped ? 'Chat stopped.' : 'Chat failed.')
      if (!stopped) log(`Chat failed: ${error.message}`, 'error')
      // Nothing came of it, so it is there to send again, unless something else has been typed since.
      if (!field.value && messages.length === before) field.value = prompt
    } finally {
      active = null
      const stopping = document.activeElement === stop
      send.hidden = false
      stop.hidden = true
      if (stopping) field.focus()
      $('agent-share-context').disabled = false
      refreshContext()
      showStart()
    }
  }

  function cancel () {
    if (!active) return
    active.abort()
    status('Stopping chat.', { busy: true })
  }

  /**
   * Fill the room between the tabs and the bar at the foot, so the message box is on the screen as the tab opens. The bars wrap, so the
   * room is measured. Where there is too little of it, on a phone above all, the chat is as tall as the room there is once the page is
   * scrolled to it: all of the screen but the bar at the foot, and the one at the top where that one stays.
   */
  function fit () {
    const panel = $('chat-panel')
    if (!panel.getClientRects().length) return
    const screen = ctx.window.innerHeight - $('transport-dock').offsetHeight - GAP
    const room = screen - (panel.getBoundingClientRect().top + ctx.window.scrollY)
    const head = $('transport-head')
    const scrolled = screen - (ctx.window.getComputedStyle(head).position === 'sticky' ? head.offsetHeight : 0)
    chatLog.follow(() => panel.style.setProperty('--chat-height', `${Math.floor(room < LEAST_ROOM ? scrolled : room)}px`))
  }

  function mount () {
    const sizes = new ctx.window.ResizeObserver(fit)
    for (const id of ['chat-panel', 'transport-head', 'transport-dock']) sizes.observe($(id))
    ctx.window.addEventListener('resize', fit)
    $('agent-share-context').addEventListener('change', () => refreshContext())
    ctx.selection.subscribe(() => refreshContext())
    sendOnEnter($('agent-prompt'), askAgent, { touch: () => ctx.window.matchMedia('(pointer: coarse)').matches })
    $('agent-new').addEventListener('click', newChat)
    for (const idea of $('chat-ideas').querySelectorAll('button')) {
      idea.addEventListener('click', () => {
        $('agent-prompt').value = idea.textContent
        $('agent-prompt').focus()
      })
    }
    refreshContext()
    showStart()
  }

  return { askAgent, cancel, audition, refreshContext, pieceOpened, mount }
}
