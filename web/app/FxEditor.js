// web/app/FxEditor.js
import { createFxList } from '../../src/ui/FxList.js'
import { preserveFocus } from '../../src/ui/Focus.js'
import { MASTER_TRACK } from '../../src/model/ArrangementOps.js'
import { MAX_RESULTS } from '../../src/catalogue/limits.js'
import { createChainShelf } from './Chains.js'

/** One track stays the target while the user auditions and edits its chain. */
export function openFxEditor (ctx, trackId) {
  const { document, dispatcher, rack, menu } = ctx
  const { project } = dispatcher
  const make = (tag, cls, text) => {
    const el = document.createElement(tag)
    el.className = cls
    if (text) el.textContent = text
    return el
  }
  const dialog = make('dialog', 'fx-editor')
  const header = make('header', 'fx-heading')
  const title = make('h2', 'fx-title')
  title.id = 'fx-title'
  dialog.setAttribute('aria-labelledby', title.id)
  const close = make('button', 'fx-done', 'Done')
  close.onclick = () => dialog.close()
  header.append(title, close)
  const body = make('div', 'fx-body')
  const chain = make('section', 'fx-chain')
  const empty = make('p', 'note', 'No plugins on this track.')
  const side = make('section', 'fx-side')
  const heading = make('h3', 'fx-mode')
  const picker = make('div', 'fx-picker')
  const input = make('input', 'fx-search')
  input.type = 'search'
  input.placeholder = 'Search plugins'
  input.setAttribute('aria-label', input.placeholder)
  const kind = make('select', 'fx-kind')
  kind.setAttribute('aria-label', 'Plugin type')
  for (const [value, label] of [['AudioEffect', 'Effects'], ['Instrument', 'Instruments'], ['', 'All plugins']]) {
    const option = make('option', '', label)
    option.value = value
    kind.append(option)
  }
  const results = make('div', 'fx-results')
  const controls = make('div', 'fx-controls')
  const status = make('div', 'fx-status')
  status.setAttribute('role', 'status')
  const panels = new Map()
  let selected = null
  let replacing = null
  let request = 0
  let busy = false
  let previous = ''
  let timer

  function report (result, message) {
    status.textContent = result.ok ? message : result.message
  }

  const list = createFxList(document, {
    id: 'editor', embedded: true, menu,
    onAdd: () => choose(null),
    onRemove: id => report(rack.removePlugin(id), 'Plugin removed'),
    actions: {
      onMove: (id, delta) => report(rack.fxActions.onMove(id, delta), delta < 0 ? 'Moved up' : 'Moved down'),
      onBypass: (id, value) => report(rack.fxActions.onBypass(id, value), value ? 'Bypassed' : 'Enabled'),
      onReplace: id => choose(id),
      onLoadAgain: id => rack.fxActions.onLoadAgain(id),
      onShow: id => {
        selected = id
        replacing = null
        draw()
        heading.focus()
      }
    }
  })
  heading.tabIndex = -1
  const shelf = createChainShelf(ctx, {
    trackId,
    // `focus` is where the focus goes after, since holding the window still takes it: an element, or what gives one then.
    async run (words, work, focus) {
      if (busy) return
      busy = true
      body.inert = true
      const say = text => { status.textContent = text }
      say(words)
      try { say(await work(say)) } catch (error) { say(error.message) } finally {
        busy = false
        body.inert = false
        const to = typeof focus === 'function' ? focus() : focus
        if (dialog.open) (to?.getClientRects().length ? to : heading).focus()
      }
    }
  })
  chain.append(make('h3', '', 'Signal order'), empty, list.element, shelf.element)
  picker.append(input, kind, results)
  const cancel = make('button', 'fx-cancel', 'Cancel replacement')
  cancel.onclick = () => choose(null)
  side.append(heading, cancel, picker, controls)
  body.append(chain, side)
  dialog.append(header, body, status)
  document.body.append(dialog)

  function draw () {
    const track = project.track(trackId)
    if (!track && trackId !== MASTER_TRACK) { dialog.close(); return }
    const label = track ? rack.trackLabel(track, project.tracks.indexOf(track)) : 'Master'
    title.textContent = `FX chain · ${label}`
    const plugins = rack.fxPluginsOf(trackId)
    for (const plugin of plugins) {
      const name = dispatcher.engineNode(plugin.id)?.profile?.label
      if (name && name !== plugin.label) plugin.label += ' · ' + name
    }
    const signature = JSON.stringify(plugins)
    if (signature !== previous) {
      const restore = preserveFocus(list.element)
      list.update({ label, plugins })
      empty.hidden = plugins.length > 0
      shelf.draw(plugins)
      previous = signature
      restore()
    }
    const current = plugins.find(p => p.id === selected)
    const target = plugins.find(p => p.id === replacing)
    if (!current) selected = null
    if (!target) replacing = null
    for (const item of chain.querySelectorAll('li')) {
      item.classList.toggle('current', item.dataset.node === (selected ?? replacing))
    }
    heading.textContent = current ? current.label : target ? `Replace ${target.label}` : 'Add plugin'
    cancel.hidden = !target
    picker.hidden = Boolean(current)
    controls.hidden = !current
    if (current) {
      const panel = rack.panelFor(project.node(selected), panels, 'fx-panel-' + selected)
      if (panel && controls.firstChild !== panel) controls.replaceChildren(panel)
    } else controls.replaceChildren()
  }

  async function load (row) {
    if (busy) return
    busy = true
    body.inert = true
    status.textContent = `Loading ${row.label}…`
    let failure
    try {
      const loaded = await ctx.loading.loadPlugin(row.homepage ?? row.iri, {
        onto: trackId, replace: replacing, onError: message => { failure = message }
      })
      if (!dialog.open) return
      if (!loaded) { status.textContent = failure ?? 'Plugin was not loaded.'; return }
      status.textContent = [`${row.label} loaded`, ...(loaded.dropped ?? [])].join('. ')
      choose(null)
    } catch (error) { status.textContent = error.message } finally {
      busy = false
      body.inert = false
      if (dialog.open) input.focus()
    }
  }

  async function search () {
    clearTimeout(timer)
    const token = ++request
    results.textContent = 'Searching…'
    try {
      const { results: rows, upstreamError } = await ctx.browser.catalogue().search({
        text: input.value.trim(), role: kind.value, limit: MAX_RESULTS
      })
      if (token !== request || !dialog.open) return
      results.replaceChildren()
      for (const row of rows) {
        if (!row.web || (replacing && project.node(replacing)?.pluginIri === row.iri)) continue
        const button = make('button', 'fx-choice')
        const action = replacing ? 'Replace with' : 'Add'
        button.setAttribute('aria-label', `${action} ${row.label}`)
        button.title = row.comment ?? row.label
        button.append(make('span', '', row.label), make('span', 'fx-verb', replacing ? 'Replace' : 'Add'))
        button.onclick = () => load(row)
        results.append(button)
      }
      if (!results.childElementCount) results.textContent = upstreamError || 'No matching plugins.'
    } catch (error) {
      if (token === request) results.textContent = error.message
    }
  }

  function choose (id, focus = true) {
    selected = null
    replacing = id
    input.value = ''
    const profile = id && dispatcher.engineNode(id)?.profile
    kind.value = profile ? (profile.audioInputs ? 'AudioEffect' : '') : 'AudioEffect'
    draw()
    search()
    if (focus) input.focus()
  }
  input.oninput = () => { clearTimeout(timer); ++request; timer = setTimeout(search, 150) }
  input.onkeydown = event => {
    if (event.key === 'Enter' || event.key === 'ArrowDown') {
      event.preventDefault()
      results.querySelector('button')?.focus()
    }
  }
  kind.onchange = search
  const unsubscribe = dispatcher.subscribe(event => {
    if (event.type === 'changed') draw()
  })
  dialog.addEventListener('close', () => {
    unsubscribe()
    shelf.close()
    clearTimeout(timer)
    if (menu.element.parentNode === dialog) { menu.close({ restore: false }); document.body.append(menu.element) }
    dialog.remove()
  })
  dialog.showModal()
  // The rest of the document is inert while the dialog is modal.
  dialog.append(menu.element)
  choose(null, false)
  return dialog
}
