// web/app/Agent.js
//
// TODO.md, "Let a local agent drive the DAW". The page runs the loop itself,
// against a model server the person names, rather than exposing an endpoint
// of its own: nothing outside this tab can reach the session, and the surface
// it drives is the same jigdaw.mcp surface the console and WebMCP already use,
// never a second implementation of an operation.
import { runAgentTurn, ollamaChat } from '../../src/mcp/LocalAgent.js'

const WITHOUT_REVIEW = new Set([
  'status', 'project_get', 'plugins_search', 'plugin_describe', 'plugin_validate_chain',
  'revision_wait', 'diagnostics', 'launcher_state', 'audio_measure', 'audio_compare', 'audio_preview'
])

export function createAgent (ctx) {
  const { document, $, log } = ctx
  let active = null
  let previewId = null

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
    const line = document.createElement('div')
    line.className = `agent-step ${step.role}`
    const text = step.role === 'tool_call'
      ? `${step.name}(${JSON.stringify(step.arguments)})`
      : step.role === 'tool_result'
        ? `${step.name} -> ${JSON.stringify(step.result)}`
        : step.content
    const role = document.createElement('span')
    role.className = 'role'
    role.textContent = step.role
    line.append(role, document.createTextNode(text))
    $('agent-log').append(line)
    $('agent-log').scrollTop = $('agent-log').scrollHeight
  }

  async function askAgent () {
    if (active) return
    const prompt = $('agent-prompt').value.trim()
    if (!prompt) return
    const endpoint = $('agent-endpoint').value.trim()
    const model = $('agent-model').value.trim()
    const button = $('agent-send')
    const cancel = $('agent-cancel')
    const status = $('agent-status')
    if (!endpoint || !model) { status.textContent = 'Enter a model endpoint and name.'; return }
    const controller = new AbortController()
    const { signal } = controller
    active = controller
    button.disabled = true
    cancel.hidden = false
    status.textContent = 'Starting chat.'
    try {
      const dispatcher = await ctx.runtime.ensureRunning()
      signal.throwIfAborted()
      const project = dispatcher.project
      $('agent-context').textContent = `${project.info?.title || 'Untitled project'} · revision ${project.revision}`
      status.textContent = 'Waiting for the model.'
      await runAgentTurn({
        surface: reviewedSurface(ctx.mcpSurface, dispatcher, signal),
        chat: args => ollamaChat({ endpoint, ...args }),
        model,
        prompt,
        signal,
        onStep (step) {
          renderAgentStep(step)
          if (step.role === 'tool_result' && step.name === 'audio_compare') showPreview(step.result.previewId ?? null)
          if (!signal.aborted) {
            status.textContent = step.role === 'tool_call' ? `Running ${step.name}.` : 'Waiting for the model.'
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
      button.disabled = false
      if (document.activeElement === cancel) button.focus()
      cancel.hidden = true
    }
  }

  function cancel () {
    if (!active) return
    active.abort()
    $('agent-status').textContent = 'Stopping chat.'
  }

  return { askAgent, cancel, audition }
}
