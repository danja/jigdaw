// web/app/Versions.js
//
// The Versions section: the piece kept under a name, and a way back to each. src/ops/Versions.js does the work, for the agents' tools too, so
// what an agent keeps is listed here and what a person keeps is listed for the agents.
import { preserveFocus } from '../../src/ui/Focus.js'

/** One version in words. */
export function versionText ({ name, by, at, here }, time = ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) {
  return `${name}, kept at ${time(at)}${by === null ? '' : ` by ${by}`}.${here ? ' The piece is as it was then.' : ''}`
}

export function createVersions (ctx) {
  const { document, $ } = ctx
  let busy = false

  const say = text => { $('versions-status').textContent = text }

  function draw () {
    const versions = ctx.dispatcher?.versions.list() ?? []
    $('versions-count').textContent = versions.length ? String(versions.length) : ''
    const list = $('versions-list')
    const restore = preserveFocus(list)
    list.hidden = versions.length === 0
    list.replaceChildren(...versions.map(version => {
      const item = document.createElement('li')
      if (version.here) item.setAttribute('aria-current', 'true')
      const text = document.createElement('span')
      text.textContent = versionText(version)
      const button = (id, words, label, act) => {
        const made = document.createElement('button')
        made.type = 'button'
        made.id = `${version.id}-${id}`
        made.textContent = words
        made.setAttribute('aria-label', label)
        made.addEventListener('click', act)
        return made
      }
      item.append(text,
        button('open', 'Go to it', `Go to ${version.name}`, () => open(version)),
        button('compare', 'Compare', `Compare with ${version.name}`, () => compare(version)),
        button('forget', 'Forget', `Forget ${version.name}`, () => forget(version)))
      return item
    }))
    restore()
  }

  /** One at a time: a second press while plugins load would go somewhere from the middle of going somewhere else. */
  async function alone (words, work) {
    if (busy) return
    busy = true
    say(words)
    try { say(await work()) } catch (error) { say(error.message) } finally { busy = false }
  }

  const keep = name => alone('Keeping it…', async () => {
    const d = await ctx.runtime.ensureRunning()
    const result = await d.versions.keep(name === '' ? {} : { name })
    if (!result.ok) return `Not kept: ${result.message}.`
    $('versions-name').value = ''
    return `Kept as ${result.version.name}.`
  })

  const open = ({ id, name }) => alone(`Going to ${name}…`, async () => {
    const result = await ctx.dispatcher.versions.open(id)
    return result.ok ? `The piece is ${name}. Undo goes back.` : `Could not go to ${name}: ${result.message}.`
  })

  const compare = ({ id, name }) => alone(`Comparing with ${name}…`, async () => {
    await ctx.compare.showVersion(id, `${id}-compare`)
    return ''
  })

  function forget ({ id, name }) {
    const result = ctx.dispatcher.versions.forget(id)
    say(result.ok ? `Forgot ${name}. The piece is not changed.` : result.message)
    // The button that was pressed has gone.
    $('versions-name').focus()
  }

  function mount () {
    $('versions-form').addEventListener('submit', event => { event.preventDefault(); keep($('versions-name').value.trim()) })
    draw()
  }

  return { mount, draw }
}
