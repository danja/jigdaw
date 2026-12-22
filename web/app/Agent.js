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

const WITHOUT_REVIEW = new Set([
  'status', 'project_get', 'plugins_search', 'plugin_describe', 'plugin_validate_chain',
  'revision_wait', 'diagnostics', 'launcher_state', 'audio_measure', 'audio_compare', 'audio_preview'
])

export function createAgent (ctx) {
  const { document, $, log } = ctx
  let active = null
  let previewId = null
  let streamingText = null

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
    $('agent-proposal').textContent = `${name}\n${JSON.stringify(args, null, 2)}`
    $('agent-status').textContent = 'Review the proposed tool call.'
    box.hidden = false
    return new Promise(resolve => {
      function finish (approved) {
        signal.removeEventListener('abort', stopped)
        apply.onclick = null
        skip.onclick = null
        if (box.contains(document.activeElement)) $('agent-cancel').focus()
        box.hidden = true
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
        if (!tool || WITHOUT_REVIEW.has(name)) return surface.call(name, args)
        const project = dispatcher.project
        const revision = project.revision
        if (!(await review(name, args, signal))) return { ok: false, error: 'The user did not apply this tool call' }
        signal.throwIfAborted()
        if (ctx.dispatcher !== dispatcher || dispatcher.project !== project || dispatcher.project.revision !== revision) {
          return { ok: false, error: 'The project changed during review. Propose the edit again for the current revision.' }
        }
        const guarded = Object.hasOwn(tool.inputSchema?.properties ?? {}, 'expectedRevision')
        return surface.call(name, guarded ? { expectedRevision: revision, ...args } : args)
      }
    }
  }

  function showPreview (id) {
    previewId = id
    $('agent-preview').hidden = !id
  }

  async function audition (action) {
    if (!previewId) return
    const id = previewId
    try {
      if (action !== 'stop') await ctx.engine.context.resume()
      if (previewId !== id) return
      const result = await ctx.mcpSurface.call('audio_preview', { action, previewId: id })
      if (!result.ok) {
        showPreview(null)
        $('agent-status').textContent = result.error
      }
    } catch (error) {
      $('agent-status').textContent = error.message
    }
  }

  /** One transcript entry. Colour is never the only signal WCAG-wise, so the
   * role is also written as text, uppercase, first. */
  function renderAgentStep (step) {
    if (step.role === 'assistant_delta' && streamingText) {
      streamingText.appendData(step.content)
      $('agent-log').scrollTop = $('agent-log').scrollHeight
      return
    }
    if (step.role === 'assistant' && streamingText) {
      streamingText.data = step.content
      streamingText.parentElement?.removeAttribute('aria-busy')
      streamingText = null
      return
    }
    const displayRole = step.role === 'assistant_delta' ? 'assistant' : step.role
    const line = document.createElement('div')
    line.className = `agent-step ${displayRole}`
    const text = step.role === 'tool_call'
      ? `${step.name}(${JSON.stringify(step.arguments)})`
      : step.role === 'tool_result'
        ? `${step.name} -> ${JSON.stringify(step.result)}`
        : step.content
    const role = document.createElement('span')
    role.className = 'role'
    role.textContent = displayRole
    const content = document.createTextNode(text)
    if (step.role === 'assistant_delta') {
      streamingText = content
      line.setAttribute('aria-busy', 'true')
    }
    line.append(role, content)
    $('agent-log').append(line)
    $('agent-log').scrollTop = $('agent-log').scrollHeight
  }

  async function askAgent () {
    if (active) return
    const prompt = $('agent-prompt').value.trim()
    if (!prompt) return
    const model = $('agent-model').value.trim()
    const button = $('agent-send')
    const cancel = $('agent-cancel')
    const status = $('agent-status')
    if (!model) { status.textContent = 'Enter a model name.'; return }
    const controller = new AbortController()
    const { signal } = controller
    active = controller
    button.disabled = true
    $('agent-share-context').disabled = true
    cancel.hidden = false
    status.textContent = 'Starting chat.'
    try {
      const dispatcher = await ctx.runtime.ensureRunning()
      signal.throwIfAborted()
      const project = dispatcher.project
      $('agent-context').textContent = `${project.info?.title || 'Untitled project'} · revision ${project.revision}`
      const context = refreshContext({ forTurn: true })
      status.textContent = 'Waiting for the model.'
      await runAgentTurn({
        surface: reviewedSurface(ctx.mcpSurface, dispatcher, signal),
        chat: chatCompletions,
        model,
        prompt,
        context,
        signal,
        onStep (step) {
          renderAgentStep(step)
          if (step.role === 'tool_result' && step.name === 'audio_compare') showPreview(step.result.previewId ?? null)
          if (!signal.aborted) {
            status.textContent = step.role === 'tool_call' ? `Running ${step.name}.`
              : step.role === 'assistant_delta' ? 'Receiving reply.' : 'Waiting for the model.'
          }
        }
      })
      if ($('agent-prompt').value.trim() === prompt) $('agent-prompt').value = ''
      status.textContent = 'Done.'
    } catch (error) {
      if (signal.aborted) status.textContent = 'Chat stopped.'
      else {
        status.textContent = error.message
        log(`Chat failed: ${error.message}`, 'error')
      }
    } finally {
      active = null
      streamingText?.parentElement?.removeAttribute('aria-busy')
      streamingText = null
      button.disabled = false
      $('agent-share-context').disabled = false
      if (document.activeElement === cancel) button.focus()
      cancel.hidden = true
      refreshContext()
    }
  }

  function cancel () {
    if (!active) return
    active.abort()
    $('agent-status').textContent = 'Stopping chat.'
  }

  function mount () {
    $('agent-share-context').addEventListener('change', () => refreshContext())
    ctx.selection.subscribe(() => refreshContext())
    refreshContext()
  }

  return { askAgent, cancel, audition, refreshContext, mount }
}
