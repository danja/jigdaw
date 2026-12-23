// src/ui/Palette.js
//
// Find an action by name and run it: a field to type in, and the actions that match, best first. It knows nothing of the studio. What it is
// given is a list of actions that the page already offers elsewhere (web/app/Palette.js gathers them), so nothing can be done only from here.
//
// It follows the ARIA combobox pattern. The focus stays in the field, Up and Down move through the list, Enter runs the one that is marked,
// and Escape closes it and gives the focus back. An action is `{ label, detail?, about?, key?, on?, run }`: `detail` says what it is done to
// or where it is, `about` is a sentence on what it does, `key` is the shortcut that does the same, and `on` is whether it is on now.

/** More rows than this are not drawn: typing another letter is quicker than reading them. */
export const MOST = 60

const wordsOf = text => String(text ?? '').toLowerCase().split(/[^\p{L}\p{N}#+]+/u).filter(Boolean)

/** How well `action` answers `query`, or 0 when some word of the query begins no word of it. */
export function score (action, query) {
  const label = wordsOf(action.label)
  const detail = wordsOf(action.detail)
  const about = wordsOf(action.about)
  const begins = (words, typed) => words.some(word => word.startsWith(typed))
  let total = 0
  for (const typed of wordsOf(query)) {
    if (label.includes(typed)) total += 12
    else if (begins(label, typed)) total += 10
    else if (begins(detail, typed)) total += 5
    else if (begins(about, typed)) total += 1
    else return 0
  }
  // A name that starts as the query does comes before one that has the word further along, and a short name before a long one.
  if (total > 0 && label.join(' ').startsWith(wordsOf(query).join(' '))) total += 5
  return total > 0 ? total - Math.min(label.length, 9) / 10 : 0
}

/** The actions that answer `query`, best first, and in the order given where two are as good. All of them for an empty query. */
export function matching (actions, query) {
  if (wordsOf(query).length === 0) return [...actions]
  return actions.map((action, at) => ({ action, at, score: score(action, query) }))
    .filter(found => found.score > 0)
    .sort((a, b) => b.score - a.score || a.at - b.at)
    .map(found => found.action)
}

/** `onRun(action)` is called once the dialog has gone and the focus is back, and `onClose()` whenever it goes. */
export function createPalette (document, { actions, onRun, onClose = () => {} }) {
  const make = (tag, className, text) => {
    const element = document.createElement(tag)
    if (className) element.className = className
    if (text !== undefined) element.textContent = text
    return element
  }
  const element = make('dialog', 'palette')
  element.setAttribute('aria-labelledby', 'palette-label')
  const label = make('label', '', 'Find an action')
  label.id = 'palette-label'
  label.setAttribute('for', 'palette-find')
  const field = make('input')
  field.type = 'text'
  field.id = 'palette-find'
  field.setAttribute('autocomplete', 'off')
  field.setAttribute('spellcheck', 'false')
  field.setAttribute('role', 'combobox')
  field.setAttribute('aria-expanded', 'true')
  field.setAttribute('aria-controls', 'palette-list')
  field.setAttribute('aria-autocomplete', 'list')
  const close = make('button', '', 'Close')
  close.type = 'button'
  const list = make('ul')
  list.id = 'palette-list'
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-label', 'Actions')
  const status = make('p', 'note')
  status.setAttribute('role', 'status')
  const head = make('div', 'palette-head')
  head.append(field, close)
  element.append(label, head, list, status)

  let all = [...actions]
  let shown = []
  let at = 0
  let gone = false

  function mark (next, { scroll = true } = {}) {
    list.children[at]?.setAttribute('aria-selected', 'false')
    at = next
    const row = list.children[at]
    if (!row) { field.removeAttribute('aria-activedescendant'); return }
    row.setAttribute('aria-selected', 'true')
    field.setAttribute('aria-activedescendant', row.id)
    if (scroll) row.scrollIntoView?.({ block: 'nearest' })
  }

  function draw () {
    const found = matching(all, field.value)
    shown = found.slice(0, MOST)
    list.replaceChildren(...shown.map((action, i) => {
      const row = make('li')
      row.id = `palette-${i}`
      row.setAttribute('role', 'option')
      row.setAttribute('aria-selected', 'false')
      const words = make('span', 'palette-words')
      const name = make('span', 'palette-name', action.label)
      if (action.detail) name.append(' ', make('span', 'palette-detail', action.detail))
      words.append(name)
      if (action.about) words.append(' ', make('span', 'palette-about', action.about))
      row.append(words)
      if (action.on !== undefined) row.append(' ', make('span', 'palette-on', action.on ? 'On' : 'Off'))
      if (action.key) row.append(' ', make('kbd', '', action.key))
      // The focus stays in the field, so a press does not close a phone's keyboard before the click lands.
      row.addEventListener('pointerdown', event => event.preventDefault())
      row.addEventListener('click', () => run(action))
      return row
    }))
    list.hidden = shown.length === 0
    status.textContent = found.length === 0
      ? `No action has the words "${field.value.trim()}".`
      : found.length > MOST ? `${MOST} of ${found.length} actions. Type more to narrow them.` : `${found.length} ${found.length === 1 ? 'action' : 'actions'}`
    at = 0
    mark(0)
  }

  function dismiss () {
    if (gone) return
    gone = true
    if (element.open) element.close()
    element.remove()
    onClose()
  }

  function run (action) {
    dismiss()
    onRun(action)
  }

  field.addEventListener('input', draw)
  field.addEventListener('keydown', event => {
    // Enter while a word is being composed belongs to the input method.
    if (event.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (shown.length > 0) mark((at + (event.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (shown[at]) run(shown[at])
    }
  })
  close.addEventListener('click', dismiss)
  // Escape closes a modal dialog in the browser, which says so with `close`; a press on the backdrop lands on the dialog itself.
  element.addEventListener('close', dismiss)
  element.addEventListener('click', event => { if (event.target === element) dismiss() })
  draw()

  return {
    element,
    field,
    close: dismiss,
    /** Add actions that took a moment to find, keeping what is typed and what is marked. */
    add (more) {
      if (gone) return
      const marked = shown[at]
      all = [...all, ...more]
      draw()
      const still = shown.indexOf(marked)
      if (still > 0) mark(still)
    }
  }
}
