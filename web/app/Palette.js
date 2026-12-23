// web/app/Palette.js
//
// What Find an action lists (src/ui/Palette.js draws it), gathered from the page each time it opens: every button in the bars and above the
// lanes, those of the mixer, the launcher, the selected track and an open piano roll, every tab, the fields a value is typed in, what the menu of the thing that had the focus offers, what each track's menu offers, the
// chains that are kept and the plugins that can be added. Running one presses that button, moves to that field or does that menu's action, so there is nothing here
// that is not somewhere else, and a control added to the page is found without a line being added here.
//
// A button left out by the Show setting is listed and says so, since a person looking for it by name is who it was left out for. One that
// cannot act now (disabled, or hidden for a reason of its own) is not listed.
import { createPalette } from '../../src/ui/Palette.js'
import { menuAround } from '../../src/ui/ContextMenu.js'
import { STEP_LABELS, drawnAt } from '../../src/ui/Show.js'
import { MAX_RESULTS } from '../../src/catalogue/limits.js'

/** The shortcut of a button, by its id or its icon. tests/web/Palette.test.js presses each and checks that it is that button's. */
export const CONTROL_KEYS = Object.freeze({
  play: 'Space',
  rewind: 'Home',
  loop: 'R',
  record: 'Ctrl+R',
  save: 'Ctrl+S',
  open: 'Ctrl+O',
  undo: 'Ctrl+Z',
  redo: 'Ctrl+Shift+Z',
  panic: 'F3',
  position: 'Ctrl+J',
  'toggle-keys': 'F1',
  marker: 'M',
  region: 'Shift+R',
  zoomIn: '+',
  zoomOut: '-'
})
export const TAB_KEYS = Object.freeze({ mixer: 'Ctrl+M' })

/** What only a key did, by the name web/app/Shortcuts.js knows it by. */
export const KEY_ACTIONS = Object.freeze([
  { name: 'goEnd', label: 'Go to the end', key: 'End' },
  { name: 'previousMarker', label: 'Go to the previous marker', key: '[' },
  { name: 'nextMarker', label: 'Go to the next marker', key: ']' },
  { name: 'loopStartHere', label: 'Start the loop at the playhead', key: '{' },
  { name: 'loopEndHere', label: 'End the loop at the playhead', key: '}' },
  { name: 'toggleSnap', label: 'Snap on or off', key: 'Alt+S' }
])

/**
 * The panels whose own buttons are listed: `selector` finds them, `tab` is where they are, and `detail` says it, as words or as the label of the
 * group that holds the button. What repeats for every cell or note is left to the panel. The keys are the panel's own, so are drawn from `keys` here.
 */
const PANELS = [
  { selector: '.piano-roll-tools button, #roll-step, #roll-loop-clear, #roll-euclid-lay', tab: 'arrangement', detail: 'piano roll', keys: { 'roll-quantize': 'Q' } },
  { selector: '.track-panel .swatch, .bulk-panel .swatch', tab: 'arrangement', detail: 'track colour' },
  { selector: '#track-export-midi', tab: 'arrangement', detail: 'selected track' },
  { selector: '.bulk-panel .track-actions > button', tab: 'arrangement', detail: 'selected tracks' },
  { selector: '#mixer-panel .fx-toggle, #mixer-panel .mono-button', tab: 'mixer', detail: 'mixer' },
  { selector: '#versions button', detail: 'versions' },
  { selector: '.launcher-scene, .launcher-stop, #launcher-stop-all', tab: 'launcher', detail: 'launcher' }
]

// A button whose words are a reading and not its name.
const NAMES = { position: 'Go to a position' }

const squeeze = text => String(text ?? '').replace(/\s+/g, ' ').trim()

/** The words of a field's label, without the words of the field where the label holds it. */
function labelOf (document, field) {
  const label = field.id ? document.querySelector(`label[for="${field.id}"]`) : null
  const found = label ?? field.closest('label')
  if (!found) return squeeze(field.getAttribute('aria-label'))
  const copy = found.cloneNode(true)
  for (const inner of copy.querySelectorAll('select, input, textarea')) inner.remove()
  return squeeze(copy.textContent)
}

export function createPaletteOpener (ctx, { actions }) {
  const { document, $, log } = ctx
  let palette = null
  let plugins = null
  // The thing last worked on, for when a press on the toolbar button has taken the focus from it.
  let last = null

  /** The first step at which `element` is drawn when the current one leaves it out, else null. */
  function leftOutUntil (element) {
    let latest = null
    for (let at = element.closest('[data-from]'); at; at = at.parentElement?.closest('[data-from]')) {
      if (!drawnAt(ctx.show.step, at.dataset.from) && (latest === null || drawnAt(at.dataset.from, latest))) latest = at.dataset.from
    }
    return latest
  }

  /** Not usable for a reason of its own. A panel behind another tab is hidden too, and that is not one. */
  function unusable (element) {
    if (element.disabled) return true
    for (let at = element; at; at = at.parentElement) if (at.hidden && at.id !== 'browser' && !at.classList.contains('tabpanel')) return true
    return false
  }

  function buttons (selector, { tab = null, detail = '', keys = {} } = {}) {
    return [...document.querySelectorAll(selector)].filter(button => button.id !== 'palette-open' && !unusable(button)).map(button => {
      const label = NAMES[button.id] ?? squeeze(button.getAttribute('aria-label') ?? button.textContent)
      const key = tab ? keys[button.id] : CONTROL_KEYS[button.id || button.dataset.icon]
      const from = leftOutUntil(button) ?? (tab ? leftOutUntil($(`tab-${tab}`)) : null)
      const where = [detail, from && `drawn in ${STEP_LABELS[from]}`].filter(Boolean).join(', ')
      let about = squeeze(button.getAttribute('title'))
      // The key is drawn beside it, so the tooltip need not say it again.
      if (key) about = about.replace(/\s*\([^)]*\)$/, '')
      const pressed = button.getAttribute('aria-pressed')
      return {
        label,
        about: about === label ? '' : about,
        ...(where ? { detail: where } : {}),
        ...(key ? { key } : {}),
        ...(pressed === null ? {} : { on: pressed === 'true' }),
        run () {
          // On a tab that is not drawn there is nothing to be shown, and the button still does what it does.
          if (tab && !from) ctx.tabs.select(tab)
          button.click()
        }
      }
    })
  }

  /**
   * Each field under `root`. Running one goes to it, which needs it on the screen: `tab` is the tab it is on, and `show` puts it there where it
   * is not on one. A field on a tab the step leaves out is not listed. `where` is its detail, or what gives it.
   */
  function fields (root, { where, tab = null, show = () => { if (tab) ctx.tabs.select(tab) } }) {
    if (tab && leftOutUntil($(`tab-${tab}`))) return []
    return [...document.querySelectorAll(`${root} select, ${root} input`)]
      .filter(field => field.type !== 'file' && !unusable(field) && !leftOutUntil(field) && labelOf(document, field) !== '')
      .map(field => ({
        label: labelOf(document, field),
        detail: typeof where === 'function' ? where(field) : where,
        run () {
          show()
          for (let holder = field.closest('details'); holder; holder = holder.parentElement?.closest('details')) holder.open = true
          field.focus()
          if (field.type === 'text' || field.type === 'number' || field.type === 'search') field.select()
        }
      }))
  }

  const tabs = () => [...document.querySelectorAll('#tabs-mount [role="tab"]')].map(tab => {
    const id = tab.id.replace(/^tab-/, '')
    const from = leftOutUntil(tab)
    return {
      label: `Show ${squeeze(tab.textContent)}`,
      detail: from ? `drawn in ${STEP_LABELS[from]}` : '',
      ...(TAB_KEYS[id] ? { key: TAB_KEYS[id] } : {}),
      run: () => ctx.tabs.select(id)
    }
  })

  /** What the menu of `target`, or of what holds it, offers, each said of `name`. */
  function menuOf (target, name) {
    const around = menuAround(target)
    if (!around) return []
    return around.items.map(item => ({
      label: item.label,
      detail: name,
      ...(item.hint ? { key: item.hint } : {}),
      ...(item.checked === undefined ? {} : { on: Boolean(item.checked) }),
      run: item.run
    }))
  }

  /** The menu of what has the focus. A track is said by its name, where its header is labelled for all that it holds. */
  function menuOfFocused (focused) {
    const around = menuAround(focused)
    if (!around) return []
    const all = ctx.dispatcher?.project.tracks ?? []
    const at = all.findIndex(track => { const name = $(`show-track-${track.id}`); return name && menuAround(name)?.target === around.target })
    return menuOf(focused, at === -1 ? around.name : ctx.rack.trackLabel(all[at], at))
  }

  function tracks (focused) {
    const around = focused ? menuAround(focused)?.target : null
    return (ctx.dispatcher?.project.tracks ?? []).flatMap((track, i) => {
      const button = $(`show-track-${track.id}`)
      if (!button) return []
      const name = ctx.rack.trackLabel(track, i)
      return [
        { label: `Go to ${name}`, detail: 'track', run () { ctx.tabs.select('arrangement'); button.click(); button.focus() } },
        // The one that has the focus is at the top of the list already.
        ...(menuAround(button)?.target === around ? [] : menuOf(button, name))
      ]
    })
  }

  const markers = () => (ctx.dispatcher?.project.markers ?? []).map(marker => ({
    label: `Go to ${marker.label || 'the marker'}`,
    detail: 'marker',
    run: () => ctx.transport.seek(marker.atBeat)
  }))

  /** Every plugin this page can load. Asked for whole, once, so what a person types is not sent anywhere. */
  function loadable () {
    plugins ??= ctx.browser.catalogue().search({ limit: MAX_RESULTS }).then(({ results }) => results.filter(r => r.web).map(r => ({
      label: `Add ${r.label ?? r.iri}`,
      detail: 'plugin',
      about: squeeze(r.comment),
      run: () => ctx.loading.loadPlugin(r.homepage ?? r.iri)
    })))
    // One that failed is asked again the next time.
    plugins.catch(() => { plugins = null })
    return plugins
  }

  /** Each kept chain, onto a new track of its own. */
  const chains = async () => (await ctx.chains.list()).map(({ name, plugins }) => ({
    label: `Add ${name}`,
    detail: 'kept chain, new track',
    about: plugins.join(', '),
    async run () {
      const result = await ctx.chains.use(await ctx.runtime.ensureRunning(), name)
      if (!result.ok) throw new Error(`${name} was not added: ${result.message}`)
      ctx.selection.set('track', [result.trackId])
      log(`added ${name}`, 'ok')
    }
  }))

  function gather (focused) {
    return [
      ...(focused ? menuOfFocused(focused) : []),
      ...buttons('.transport button'),
      ...buttons('.timeline-tools button'),
      ...PANELS.flatMap(({ selector, ...where }) => buttons(selector, where)),
      ...KEY_ACTIONS.map(({ name, label, key }) => ({ label, key, run: () => actions[name]() })),
      ...tabs(),
      ...fields('.transport', { where: 'field' }),
      ...fields('.timeline-tools', { where: 'field', tab: 'arrangement' }),
      ...fields('#settings-panel', { where: 'Settings', tab: 'settings' }),
      ...fields('.piano-roll', { where: 'piano roll', tab: 'arrangement' }),
      ...fields('#mixer-panel', { where: field => squeeze(field.closest('[role="group"]')?.getAttribute('aria-label') || 'mixer'), tab: 'mixer' }),
      ...fields('#launcher-panel', { where: 'launcher', tab: 'launcher' }),
      ...fields('#browser', { where: 'Browser', show: () => ctx.layout.showBrowser(true) }),
      ...tracks(focused),
      ...markers()
    ]
  }

  function open () {
    if (palette?.element.open) return
    // Escape has shut it and the browser has not said so yet: a quick second press opens it again and is not lost.
    palette?.close()
    const held = document.activeElement
    const focused = held?.id === 'palette-open' ? last : held
    palette = createPalette(document, {
      actions: gather(focused?.isConnected ? focused : null),
      onClose: () => { palette = null },
      onRun: async action => {
        try { await action.run() } catch (error) { log(error.message, 'error') }
      }
    })
    document.body.append(palette.element)
    palette.element.showModal()
    palette.field.focus()
    const opened = palette
    chains().then(found => opened.add(found)).catch(error => log(`The kept chains could not be listed: ${error.message}`, 'error'))
    loadable().then(found => opened.add(found)).catch(error => log(`The plugins could not be listed: ${error.message}`, 'error'))
  }

  function mount () {
    document.addEventListener('focusin', event => {
      if (event.target.id !== 'palette-open' && !event.target.closest?.('dialog')) last = event.target
    })
    $('palette-open').addEventListener('click', open)
  }

  return { mount, open }
}
