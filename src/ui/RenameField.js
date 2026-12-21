// src/ui/RenameField.js
//
// Rename something in place: a text field over the thing being named, which Enter keeps and Escape cancels, and which
// gives the focus back to the thing afterwards. One implementation for markers, regions and clips, so all three behave
// alike under the keyboard and a screen reader.

/**
 * Open a field over `target` (the button being renamed), beside it in the same parent so it lands where the target was, holding `current` (or empty, with
 * `placeholder` shown). `name` is what the field says it names. `onDone(label)` is called once: with the new text,
 * trimmed, or null for an empty field, when it is kept and differs from `current`; not at all when it is cancelled or
 * unchanged. `onClose()` is called whichever way it closes. Returns the field.
 */
export function renameInPlace (document, { target, current, placeholder, name, onDone, onClose = () => {} }) {
  const field = document.createElement('input')
  field.type = 'text'
  field.className = 'rename-field'
  field.value = current ?? ''
  field.placeholder = placeholder
  field.setAttribute('aria-label', `Name of ${name}. Enter keeps it, Escape cancels.`)
  field.style.left = target.style.left
  field.style.top = `${target.offsetTop || 0}px`
  field.style.width = `${Math.max(120, target.offsetWidth || 0)}px`
  let done = false
  const finish = keep => {
    if (done) return
    done = true
    const label = field.value.trim()
    field.remove()
    target.hidden = false
    target.focus()
    onClose()
    if (keep && label !== (current ?? '')) onDone(label === '' ? null : label)
  }
  field.addEventListener('keydown', event => {
    // Keys typed into the name are the field's, not the shortcuts of whatever it sits in.
    event.stopPropagation()
    if (event.key === 'Enter') { event.preventDefault(); finish(true) }
    else if (event.key === 'Escape') { event.preventDefault(); finish(false) }
  })
  field.addEventListener('blur', () => finish(true))
  target.hidden = true
  target.after(field)
  field.focus()
  field.select()
  return field
}
