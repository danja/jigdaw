// web/app/Shortcuts.js
//
// The page's global keys, which are Reaper's (docs/key-bindings.md): Space plays and stops, R loops, M adds a marker,
// [ and ] go between markers, and so on. A focused item that takes a key itself (a clip, a track name, a note in the
// roll) calls preventDefault, and a key it has taken is not acted on here a second time. Nothing here acts while the
// person is typing, and Space is left to the checkbox or radio button it would toggle.
//
// The actions are passed in, so what a key does is the page's own function and the test drives this file as it is.

/** True where a key belongs to what has the focus: a field being typed in, a list box, an editable region, a dialog. */
export function typingIn (target) {
  if (!target || typeof target.closest !== 'function') return false
  if (target.closest('textarea, select, [contenteditable=""], [contenteditable="true"], [role="dialog"], dialog')) return true
  if (target.tagName !== 'INPUT') return false
  return !['button', 'checkbox', 'radio', 'range', 'color', 'file', 'submit', 'reset'].includes(String(target.type).toLowerCase())
}

const ctrlOf = event => event.ctrlKey || event.metaKey

/**
 * The action a key asks for, or null. `[name, argument]` where the action takes one (a marker number).
 * Read by event.key, so { and } and ? are the characters a layout produces, not key positions.
 */
export function shortcutFor (event) {
  const { key, shiftKey, altKey } = event
  const ctrl = ctrlOf(event)
  if (ctrl && !altKey) {
    const k = String(key).toLowerCase()
    if (k === 'r' && !shiftKey) return ['record']
    if (k === 'm' && !shiftKey) return ['showMixer']
    if (k === 's' && !shiftKey) return ['save']
    if (k === 'o' && !shiftKey) return ['open']
    return null
  }
  if (altKey && !ctrl) return String(key).toLowerCase() === 's' && !shiftKey ? ['toggleSnap'] : null
  if (ctrl || altKey) return null
  switch (key) {
    case ' ': return ['playStop']
    case 'Home': case 'w': case 'W': return shiftKey ? null : ['goStart']
    case 'End': return ['goEnd']
    case 'r': return ['toggleLoop']
    case 'R': return shiftKey ? ['addRegion'] : null
    case 'm': return ['addMarker']
    case '[': return ['previousMarker']
    case ']': return ['nextMarker']
    case '{': return ['loopStartHere']
    case '}': return ['loopEndHere']
    case '+': case '=': return ['zoomIn']
    case '-': return ['zoomOut']
    case 'F3': return ['panic']
    case '?': return ['findAction']
  }
  if (/^[0-9]$/.test(key) && !shiftKey) return ['goToMarker', key === '0' ? 10 : Number(key)]
  return null
}

/** Listen on `document` and call `actions[name](argument)` for each shortcut. Every action named above is required. */
export function createShortcuts (document, actions) {
  const names = ['playStop', 'goStart', 'goEnd', 'toggleLoop', 'record', 'addMarker', 'addRegion', 'previousMarker', 'nextMarker',
    'loopStartHere', 'loopEndHere', 'goToMarker', 'zoomIn', 'zoomOut', 'toggleSnap', 'showMixer', 'save', 'open', 'panic', 'findAction']
  for (const name of names) if (typeof actions[name] !== 'function') throw new Error(`createShortcuts needs ${name}`)
  // A Space taken here must not also press the button it was typed on, which the browser does on the key's release.
  let spaceTaken = false

  function mount () {
    document.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.repeat || typingIn(event.target)) return
      const found = shortcutFor(event)
      if (!found) return
      const [name, argument] = found
      if (name === 'playStop') {
        const type = String(event.target?.type ?? '').toLowerCase()
        if (event.target?.tagName === 'INPUT' && (type === 'checkbox' || type === 'radio')) return
        spaceTaken = true
      }
      event.preventDefault()
      actions[name](argument)
    })
    document.addEventListener('keyup', event => {
      if (event.key === ' ' && spaceTaken) { event.preventDefault(); spaceTaken = false }
    })
  }

  return { mount }
}
