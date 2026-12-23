// src/ui/ChatComposer.js

/**
 * Enter sends what is in a message box and Shift with Enter starts a new line, as in every chat. On a touch screen Enter is the only way
 * to a new line, so there it is one, and the Send button sends. An Enter that ends the composing of a character belongs to the input method.
 */
export function sendOnEnter (field, send, { touch = () => false } = {}) {
  field.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing || event.shiftKey || event.altKey) return
    if (touch() && !event.ctrlKey && !event.metaKey) return
    event.preventDefault()
    event.stopPropagation()
    send()
  })
}
