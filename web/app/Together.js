// web/app/Together.js
//
// The Working together section: which agents are on this session, what everybody has done and said, and a line to say
// something to them. The log is src/mcp/SharedSession.js, filled by the page's own dispatcher; this draws it.
//
// A message is spoken as it arrives, through the status line. Edits are not: an agent writing a song makes dozens, and a
// screen reader that read each of them out could not be used for anything else meanwhile.
import { PERSON } from '../../src/mcp/ActorName.js'

const SHOWN = 100
const DONE = Object.freeze({ edit: '', undo: 'Undid: ', redo: 'Redid: ' })

const who = by => (by === PERSON ? 'You' : by)

/** One entry in words. */
export function entryText (entry) {
  if (entry.kind === 'message') return `${who(entry.by)} said: ${entry.text}`
  if (entry.kind === 'version') return `${who(entry.by)} ${entry.action === 'keep' ? 'kept' : 'forgot'} version "${entry.what}"`
  const where = entry.tracks.map(t => t.label ?? t.id).join(', ')
  if (entry.kind === 'claim') return `${who(entry.by)} ${entry.action === 'claim' ? 'claimed' : 'released'} ${where}`
  return `${who(entry.by)}: ${DONE[entry.action]}${entry.what}${where ? ` (${where})` : ''}${entry.times ? `, ${entry.times} times` : ''}`
}

/** The agents here, in words. */
export function agentsText (agents) {
  if (agents.length === 0) return 'No agent has called in the last ten minutes.'
  return `Here: ${agents.map(a => (a.doing ? `${a.name}, running ${a.doing.join(' and ')}` : a.name)).join('; ')}.`
}

export function createTogether (ctx) {
  const { document, window, $ } = ctx
  let shared = null
  let heard = 0
  let waiting = false

  function draw () {
    waiting = false
    const agents = shared.agents()
    const entries = shared.entries()
    $('together-count').textContent = agents.length ? `${agents.length} agent${agents.length === 1 ? '' : 's'}` : ''
    const said = entries.filter(e => e.kind === 'message' && e.by !== PERSON && e.seq > heard).at(-1)
    if (said) $('together-status').textContent = entryText(said)
    heard = shared.latest
    // Closed, it costs nothing but the count: a fader drag adds an entry per step.
    if (!$('together').open) return
    $('together-agents').textContent = agentsText(agents)
    drawClaims()
    $('together-log').replaceChildren(...entries.slice(-SHOWN).reverse().map(entry => {
      const item = document.createElement('li')
      item.className = entry.kind
      item.textContent = entryText(entry)
      return item
    }))
  }

  /** What agents have claimed, each with a way to end it. Not there at all when there is none. */
  function drawClaims () {
    const claims = shared.claims()
    $('together-claims').hidden = claims.length === 0
    const focused = document.activeElement?.dataset?.claim
    $('together-claims').replaceChildren(...claims.map(({ id, label, by }) => {
      const item = document.createElement('li')
      const text = document.createElement('span')
      text.textContent = `${by} has claimed ${label ?? id}. Other agents cannot edit it. You can.`
      const end = document.createElement('button')
      end.type = 'button'
      end.textContent = 'Release'
      end.dataset.claim = id
      end.setAttribute('aria-label', `Release ${label ?? id} from ${by}`)
      end.addEventListener('click', () => {
        shared.release(null, [id])
        $('together-status').textContent = `Released ${label ?? id}.`
        $('together-text').focus()
      })
      item.append(text, end)
      return item
    }))
    // Drawn again whenever anybody does anything, which must not take the focus off a button.
    if (focused !== undefined) [...$('together-claims').querySelectorAll('button')].find(b => b.dataset.claim === focused)?.focus()
  }

  // At most one drawing a frame, however many edits land in it.
  function drawSoon () {
    if (waiting) return
    waiting = true
    window.setTimeout(draw, 50)
  }

  function attach (session) {
    shared = session
    shared.subscribe(drawSoon)
    draw()
  }

  function mount () {
    $('together').addEventListener('toggle', () => { if (shared) draw() })
    $('together-form').addEventListener('submit', async event => {
      event.preventDefault()
      const field = $('together-text')
      try {
        await ctx.runtime.ensureRunning()
        shared.say(null, field.value)
        field.value = ''
        $('together-status').textContent = 'Said.'
      } catch (error) {
        $('together-status').textContent = error.message
      }
    })
  }

  return { attach, mount }
}
