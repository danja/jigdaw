// web/app/Chains.js
//
// The Kept chains part of the FX window (web/app/FxEditor.js): keep the plugins on this track under a name, and put a kept chain on it. The
// chains are src/host/Chains.js, which the agents' tools use as well, so one an agent keeps is here and one a person keeps is there.
import { MASTER_TRACK } from '../../src/model/Project.js'
import { isEffect } from '../../src/ops/TrackChain.js'

/**
 * `run(words, work)` is the window's: it says the words, holds the window still while `work` runs and says what `work` returned.
 * `draw(plugins)` is called with the track's plugins whenever they change.
 */
export function createChainShelf (ctx, { trackId, run }) {
  const { document, chains, dispatcher } = ctx
  const make = (tag, props = {}, ...children) => {
    const el = Object.assign(document.createElement(tag), props)
    el.append(...children)
    return el
  }
  const element = make('section', { className: 'fx-kept' })
  const heading = make('h3', { textContent: 'Kept chains' })
  const note = make('p', { className: 'note', textContent: 'Chains stay in this browser, for any track in any session.' })

  const name = make('input', { type: 'text', id: 'chain-name', maxLength: 60, autocomplete: 'off', placeholder: 'Name this chain' })
  const nameLabel = make('label', { className: 'visually-hidden', htmlFor: name.id, textContent: 'Name for this chain' })
  const only = make('input', { type: 'checkbox', id: 'chain-effects-only' })
  const onlyLabel = make('label', { className: 'fx-only' }, only, ' Only the effects')
  const keep = make('button', { type: 'submit', id: 'chain-keep', textContent: 'Keep this chain' })
  const saving = make('form', { className: 'fx-keep' }, nameLabel, name, onlyLabel, keep)

  const pick = make('select', { id: 'chain-pick' })
  const pickLabel = make('label', { className: 'visually-hidden', htmlFor: pick.id, textContent: 'Kept chain' })
  const after = make('button', { type: 'button', id: 'chain-after' })
  const instead = make('button', { type: 'button', id: 'chain-instead' })
  const forget = make('button', { type: 'button', id: 'chain-forget', textContent: 'Delete' })
  const using = make('div', { className: 'fx-use' }, pickLabel, pick, after, instead, forget)
  using.hidden = true
  element.append(heading, note, saving, using)

  let listed = []
  let count = 0
  const chosen = () => listed.find(chain => chain.name === pick.value)

  /** What can be done depends on what is on the track and which chain is chosen; what cannot is left out. */
  function buttons () {
    const chain = chosen()
    if (!chain) return
    after.textContent = count > 0 ? 'Add after' : 'Add'
    after.title = count > 0 ? `Everything on this track goes through ${chain.name}` : `Put ${chain.name} on this track`
    instead.hidden = count === 0
    instead.textContent = 'Use instead'
    instead.title = chain.effects && trackId !== MASTER_TRACK
      ? `${chain.name} takes the place of the effects on this track. An instrument stays.`
      : `${chain.name} takes the place of every plugin on this track`
    for (const button of [after, instead, forget]) button.setAttribute('aria-label', `${button.textContent}: ${chain.name}`)
  }

  async function list (choose = pick.value) {
    // A chain that notes go into has nothing to do on the master.
    listed = (await chains.list()).filter(chain => trackId !== MASTER_TRACK || !chain.plays)
    pick.replaceChildren(...listed.map(chain => make('option', { value: chain.name, textContent: `${chain.name}: ${chain.plugins.join(', ')}` })))
    const at = Math.max(0, listed.findIndex(chain => chain.name === choose))
    for (const [i, option] of [...pick.options].entries()) option.selected = i === at
    using.hidden = listed.length === 0
    buttons()
  }

  function draw (plugins) {
    count = plugins.length
    saving.hidden = count === 0
    const effects = plugins.filter(p => isEffect(dispatcher.engineNode(p.id)?.profile)).length
    // Where there is nothing else on the track, or no effect on it, the choice is no choice.
    onlyLabel.hidden = effects === 0 || effects === count
    if (onlyLabel.hidden) only.checked = false
    buttons()
  }

  saving.addEventListener('submit', event => {
    event.preventDefault()
    run('Keeping it…', async () => {
      const result = await chains.keep(dispatcher, trackId, { name: name.value, effectsOnly: only.checked })
      if (!result.ok) return `Not kept: ${result.message}.`
      name.value = ''
      await list(result.name)
      return `Kept ${result.name}: ${result.plugins.join(', ')}.`
    }, name)
  })

  const use = replace => {
    const chain = chosen()
    run(`Loading ${chain.name}…`, async say => {
      const result = await chains.use(dispatcher, chain.name, {
        trackId, replace, onLoading: (iri, at, total) => say(`Loading ${chain.name}, ${at} of ${total}…`)
      })
      if (!result.ok) return `${chain.name} was not used, and nothing is changed: ${result.message}.`
      return [`${chain.name} is on the track. Undo takes it off`, ...result.notes.map(note => note[0].toUpperCase() + note.slice(1))].join('. ') + '.'
    }, replace ? instead : after)
  }
  after.addEventListener('click', () => use(false))
  instead.addEventListener('click', () => use(true))
  forget.addEventListener('click', () => {
    const chain = chosen()
    run(`Deleting ${chain.name}…`, async () => {
      await chains.remove(chain.name)
      await list()
      return `Deleted the kept chain ${chain.name}. Tracks it is on are not touched.`
    }, () => (using.hidden ? (saving.hidden ? null : name) : pick))
  })
  pick.addEventListener('change', buttons)

  // One an agent keeps while the window is open is in the list too.
  const stop = chains.subscribe(() => { list().catch(error => ctx.log(error.message, 'error')) })
  list().catch(error => { note.textContent = `The kept chains could not be read: ${error.message}` })
  return { element, draw, close: stop }
}
