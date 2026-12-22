// src/mcp/ActorName.js
//
// What an agent is called, in the shared log, in the undo history and to the other agents.
//
// A name says who did what; it proves nothing. Everything on the bridge is on this machine and already trusted to drive the
// session, so a name is there to keep honest agents out of each other's way and not to keep a dishonest one out. The one
// thing it must not be able to do is pass for the person, because agents take instructions from the person.

/** The person at the page. What the log calls an edit or a message that no agent signed. */
export const PERSON = 'person'

/** The model in the page's own Chat tab. */
export const CHAT = 'chat'

/** An agent the browser itself brings, through WebMCP. */
export const BROWSER_AGENT = 'browser-agent'

/** A bridge client that said nothing about itself. */
export const UNNAMED = 'agent'

const RESERVED = new Set([PERSON, CHAT, BROWSER_AGENT])
const MAX_LENGTH = 40

/** `text` as a name: letters, digits, dot, dash and underscore, or null if nothing is left. Fit for an HTTP header. */
function plain (text) {
  if (typeof text !== 'string') return null
  const name = text.trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, MAX_LENGTH)
  return name === '' ? null : name
}

/** A name a person chose for an agent, checked and not altered. Throws on one that would not come back as it was typed. */
export function chosenName (text) {
  if (typeof text !== 'string' || text !== plain(text)) throw new Error(`An agent name is 1 to ${MAX_LENGTH} letters, digits, dots, dashes or underscores: ${JSON.stringify(text)}`)
  if (RESERVED.has(text.toLowerCase())) throw new Error(`"${text}" is taken by Jiggy itself; choose another agent name`)
  return text
}

/**
 * A name for a client that has introduced itself but been given none, such as `claude-code-3f2a`. The suffix keeps two
 * windows of one client apart, and keeps the client's own name from being a reserved one.
 */
export function introducedName (clientName, suffix) {
  return `${(plain(clientName) ?? UNNAMED).slice(0, MAX_LENGTH - suffix.length - 1)}-${suffix}`
}

/** `text` if it is a name `introducedName` could have made, and otherwise null. For what a client sends back. */
export function returnedName (text) {
  return typeof text === 'string' && text === plain(text) && !RESERVED.has(text.toLowerCase()) ? text : null
}
