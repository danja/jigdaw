// web/app/PluginPresets.js
//
// The bar above a plugin's controls: its presets, and A and B. One is made for each place a plugin's controls are drawn (the Plugins tab, the dock and the
// FX window), and all of them say the same, whoever changed it. The presets are src/host/PluginPresets.js and comparing is src/ops/PluginSettings.js,
// which the agents' tools use as well.
//
// The preset named is the one the plugin is set to, found by its settings each time and never remembered, so touching a knob lets go of the name.
import { settingsOf } from '../../src/ops/PluginSettings.js'

const NONE = 'Presets'

export function createPresetBars (ctx) {
  const { document, presets } = ctx
  // Every bar on the page now. One that has been taken out is let go of, and comes back when its panel is next drawn.
  const bars = new Set()
  // What is kept, for every plugin: empty until it has been read.
  let kept = []
  let reading = null

  const draw = () => {
    for (const bar of bars) {
      if (bar.element.isConnected) bar.update()
      else bars.delete(bar)
    }
  }
  async function read () {
    try {
      kept = await presets.list()
    } catch (error) { ctx.log(`The presets could not be read: ${error.message}`, 'error') }
    draw()
  }
  presets.subscribe(() => { reading = read() })

  /** The bar of one node. `scope` makes its ids its own, as for the panel it is above. */
  function create (nodeId, scope) {
    const make = (tag, props = {}, ...children) => {
      const el = Object.assign(document.createElement(tag), props)
      el.append(...children)
      return el
    }
    const button = (id, text) => make('button', { type: 'button', id: `${scope}-${id}`, textContent: text })
    const pick = make('select', { id: `${scope}-preset` })
    const save = button('preset-save', 'Save preset')
    const remove = button('preset-delete', 'Delete')
    const name = make('input', { type: 'text', id: `${scope}-preset-name`, maxLength: 60, autocomplete: 'off', placeholder: 'Name this preset' })
    const keep = make('button', { type: 'submit', id: `${scope}-preset-keep`, textContent: 'Save' })
    const cancel = button('preset-cancel', 'Cancel')
    const form = make('form', { className: 'preset-form', hidden: true }, name, keep, cancel)
    const sides = Object.fromEntries(['A', 'B'].map(side => [side, button(`compare-${side}`, side)]))
    const copy = button('compare-copy', '')
    const compare = make('div', { className: 'preset-compare' }, sides.A, sides.B, copy)
    const status = make('p', { className: 'preset-status', hidden: true })
    status.setAttribute('role', 'status')
    const element = make('div', { className: 'preset-bar' }, pick, save, remove, form, compare, status)
    element.setAttribute('role', 'group')
    compare.setAttribute('role', 'group')

    let busy = false
    const say = text => { status.textContent = text; status.hidden = text === '' }
    const node = () => ctx.dispatcher.project.node(nodeId)
    const profile = () => ctx.dispatcher.engineNode(nodeId)?.profile
    const mine = () => kept.filter(preset => preset.plugin === node()?.pluginIri)

    /** One thing at a time: a plugin may take a moment to say what it holds. `work` returns what to say after. */
    async function run (work) {
      if (busy) return
      busy = true
      try { say(await work()) } catch (error) { say(error.message) } finally { busy = false }
      update()
    }
    const sentences = notes => notes.map(note => `${note[0].toUpperCase()}${note.slice(1)}.`).join(' ')
    const outcome = (result, words) => (result.ok ? [words, sentences(result.notes)].filter(Boolean).join(' ') : `${result.message}. Nothing is changed.`)

    function matching () {
      const set = settingsOf(node(), profile())
      return mine().find(({ settings }) => Object.keys(set).every(symbol => settings[symbol] === set[symbol])) ?? null
    }

    function update () {
      if (!node() || !profile()) return
      const label = node().label ?? profile().label
      element.setAttribute('aria-label', `Presets of ${label}`)
      pick.setAttribute('aria-label', `Preset for ${label}`)
      name.setAttribute('aria-label', `Name for this preset of ${label}`)
      save.setAttribute('aria-label', `Save preset of ${label}`)
      compare.setAttribute('aria-label', `Compare two settings of ${label}`)

      const list = mine()
      const names = [NONE, ...list.map(preset => preset.name)]
      // Left alone while it is the same, so a menu that is open stays open.
      if (names.join('\n') !== [...pick.options].map(o => o.textContent).join('\n')) {
        pick.replaceChildren(...names.map((text, i) => make('option', { textContent: text, value: String(i) })))
      }
      const current = matching()
      pick.options[current ? list.indexOf(current) + 1 : 0].selected = true
      pick.hidden = list.length === 0
      remove.hidden = current === null
      if (current) remove.setAttribute('aria-label', `Delete the preset ${current.name}`)

      const side = ctx.dispatcher.comparedSide(nodeId)
      for (const [which, press] of Object.entries(sides)) {
        press.setAttribute('aria-pressed', String(which === (side ?? 'A')))
        press.setAttribute('aria-label', `${which} of ${label}`)
        press.title = `Hear ${which}. Changes you make are kept on the one that is on.`
      }
      // Until there are two there is nothing to copy over.
      copy.hidden = side === null
      copy.textContent = `Copy to ${side === 'B' ? 'A' : 'B'}`
      copy.setAttribute('aria-label', `${copy.textContent}: make both settings of ${label} the same as this one`)
    }

    const naming = open => {
      form.hidden = !open
      save.hidden = open
      ;(open ? name : save).focus()
    }
    save.addEventListener('click', () => { say(''); naming(true) })
    cancel.addEventListener('click', () => { name.value = ''; naming(false) })
    form.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return
      // The FX window would shut on it as well.
      event.preventDefault()
      event.stopPropagation()
      cancel.click()
    })
    form.addEventListener('submit', event => {
      event.preventDefault()
      run(async () => {
        const result = await presets.keep(ctx.dispatcher, nodeId, { name: name.value })
        if (!result.ok) { name.focus(); return `Not saved: ${result.message}.` }
        await reading
        name.value = ''
        naming(false)
        return `Saved ${result.name}, for any ${profile().label} in this browser.`
      })
    })
    pick.addEventListener('change', () => {
      const chosen = mine()[Number(pick.value) - 1]
      if (!chosen) { update(); return }
      run(async () => outcome(await presets.use(ctx.dispatcher, nodeId, chosen.name), ''))
    })
    remove.addEventListener('click', () => {
      const current = matching()
      if (!current) return
      run(async () => {
        await presets.remove(current.plugin, current.name)
        await reading
        save.focus()
        return `Deleted the preset ${current.name}. What the plugin is set to is not touched.`
      })
    })
    for (const [side, press] of Object.entries(sides)) {
      press.addEventListener('click', () => run(async () => outcome(await ctx.dispatcher.comparePlugin(nodeId, { to: side }), '')))
    }
    copy.addEventListener('click', () => run(async () => {
      const result = await ctx.dispatcher.comparePlugin(nodeId, { copy: true })
      return result.ok ? 'A and B are the same now.' : result.message
    }))

    return { element, update }
  }

  return {
    create,
    /** Say what is so in a bar, and keep it so while it is on the page. */
    show (bar) {
      bars.add(bar)
      if (reading === null) reading = read()
      bar.update()
    },
    draw
  }
}
