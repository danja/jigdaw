// src/ui/PluginFrame.js
//
// A plugin's own user interface, in a frame of its own, never in the host
// document. Contract section 9 and docs/messaging.md section 2.
//
// The frame is code the host does not control, so everything about it is a
// boundary:
//
// - It is always an iframe with a sandbox attribute, and never markup in the
//   host document (9.1). The sandbox keeps allow-same-origin so the frame has
//   its own, real origin: without it the origin is opaque, a message to it can
//   only be addressed to "*", and messaging.md 2.1 forbids "*" in both
//   directions.
// - An interface on the host's own origin is framed only because the host
//   serves it, and then it runs with the page's access: the frame is a
//   document boundary, not a security boundary. That is the host vouching for
//   its own plugin's code, and `frameableOrigin` reports it as `sameOrigin` so
//   a caller can say so rather than claim isolation. A plugin the host does
//   not serve comes from another origin, where the sandbox does isolate it.
// - A message is accepted only from that frame's window and only from its
//   origin (2.1), and is sent only to that origin.
// - It gets no reference to the context, the node, the port or the project
//   (9.2). It gets the profile as JSON-LD and the current parameter values,
//   and every change it asks for goes to the dispatcher like any other edit
//   (9.3), which then tells it what was actually applied.
// - A plugin payload is relayed without being read (2.4), and at a bounded
//   rate in each direction, so a frame that floods the relay is throttled
//   rather than allowed to starve the page.

/** How tall a frame may ask to be, in CSS pixels. messaging.md 2.3: the host MAY refuse. */
export const FRAME_HEIGHT = Object.freeze({ minimum: 80, maximum: 900 })

/**
 * Whether an interface at `location` may be framed by a host at `hostOrigin`.
 * Returns `{ ok, origin, sameOrigin }` or `{ ok: false, message }`.
 *
 * A location on the host's own origin is accepted: a host may serve a plugin
 * itself, and contract 9.1 lets it offer that plugin's editor. The frame then
 * runs with the host's access, so `sameOrigin` is reported rather than hidden.
 */
export function frameableOrigin (location, hostOrigin) {
  let url
  try { url = new URL(location) } catch { return { ok: false, message: `not a URL: ${location}` } }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, message: `a plugin interface is fetched over http or https, not ${url.protocol}` }
  }
  return { ok: true, origin: url.origin, sameOrigin: url.origin === hostOrigin }
}

/**
 * A counter of how many messages went through in the last second.
 * `take()` is false once `limit` have gone through inside one second.
 */
function rateLimit (limit, now) {
  let windowStart = now()
  let count = 0
  return {
    take () {
      const t = now()
      if (t - windowStart >= 1000) { windowStart = t; count = 0 }
      if (count >= limit) return false
      count += 1
      return true
    }
  }
}

/**
 * Build a frame.
 *
 * - `ui.location`: where the interface is, already resolved.
 * - `label`: the plugin's name, for the frame's title.
 * - `hostOrigin`: this page's origin.
 * - `window`: this page's window, which the frame's messages arrive at.
 * - `relayLimit`: plugin payloads per second, in each direction.
 * - `init()`: what to send when the frame reports ready,
 *   `{ profile, parameters, capabilities }`.
 * - `onTrigger(symbol)`: press a trigger port (contract section 5.6), which has no value to set. Without it a press is
 *   ignored, as an unknown message is.
 * - `onParameter(symbol, value)`, `onGesture(symbol, phase)`, `onRelay(payload)`:
 *   what the frame asked for. A parameter request is only a request.
 * - `onRefused(message)`: told once when a relay payload is dropped for rate.
 *
 * Returns `{ element, parameter, relay, dispose, sameOrigin }`. Throws when
 * the location cannot be framed, so a caller shows its generated panel instead.
 */
export function createPluginFrame (document, {
  ui, label, hostOrigin, window, relayLimit, init,
  onParameter, onGesture = () => {}, onTrigger = null, onRelay = () => {}, onRefused = () => {},
  now = () => Date.now()
}) {
  if (!ui?.location) throw new Error('createPluginFrame needs the interface location')
  if (!Number.isInteger(relayLimit) || relayLimit < 1) throw new Error('createPluginFrame needs a relayLimit of at least one per second')
  if (typeof init !== 'function' || typeof onParameter !== 'function') {
    throw new Error('createPluginFrame needs init and onParameter')
  }
  const allowed = frameableOrigin(ui.location, hostOrigin)
  if (!allowed.ok) throw new Error(allowed.message)
  const origin = allowed.origin

  const element = document.createElement('iframe')
  // allow-scripts so it runs, allow-same-origin so it keeps its own origin
  // (see the header). Nothing else: no popups, no top navigation, no forms.
  // On the host's own origin those two flags together mean the frame could
  // reach into this document; it is kept out by the frame boundary alone,
  // which is why `sameOrigin` is reported rather than passed off as isolation.
  element.setAttribute('sandbox', 'allow-scripts allow-same-origin')
  element.setAttribute('title', `${label} editor`)
  element.setAttribute('referrerpolicy', 'no-referrer')
  element.className = 'plugin-frame'
  element.style.height = `${FRAME_HEIGHT.minimum * 2}px`
  element.src = ui.location

  let initialised = false
  let warned = false
  const inbound = rateLimit(relayLimit, now)
  const outbound = rateLimit(relayLimit, now)

  const post = message => {
    // A frame that has navigated away, or not loaded, has no window to post to.
    element.contentWindow?.postMessage(message, origin)
  }

  const refuse = direction => {
    if (warned) return
    warned = true
    onRefused(`${label}: plugin messages ${direction} are arriving faster than ${relayLimit} a second, and the excess is dropped`)
  }

  const listener = event => {
    if (event.source !== element.contentWindow || event.origin !== origin) return
    const message = event.data
    if (!message || typeof message !== 'object') return
    switch (message.type) {
      case 'ready':
        initialised = true
        post({ type: 'init', ...init() })
        return
      case 'parameter':
        if (!initialised) return
        if (typeof message.symbol !== 'string' || !Number.isFinite(message.value)) return
        onParameter(message.symbol, message.value)
        return
      case 'gesture':
        if (!initialised) return
        if (typeof message.symbol !== 'string' || (message.phase !== 'begin' && message.phase !== 'end')) return
        onGesture(message.symbol, message.phase)
        return
      case 'trigger':
        if (!initialised || !onTrigger) return
        if (typeof message.symbol !== 'string') return
        // Rate limited with the relay: a press is cheap, and a frame pressing in a loop is still a frame in a loop.
        if (!inbound.take()) { refuse('from the interface'); return }
        onTrigger(message.symbol)
        return
      case 'resize': {
        if (!Number.isFinite(message.height)) return
        const height = Math.min(FRAME_HEIGHT.maximum, Math.max(FRAME_HEIGHT.minimum, Math.round(message.height)))
        element.style.height = `${height}px`
        return
      }
      case 'plugin':
        if (!initialised) return
        if (!inbound.take()) { refuse('from the interface'); return }
        onRelay(message.payload)
        return
      default:
        // Unknown types are ignored, per messaging.md section 4.
    }
  }
  window.addEventListener('message', listener)

  return {
    element,
    /** True when the interface is on this page's origin, so the sandbox is not isolation. */
    sameOrigin: allowed.sameOrigin,
    /** Tell the frame what a parameter is now, after the host applied it. */
    parameter (symbol, value) {
      if (initialised) post({ type: 'parameter', symbol, value })
    },
    /** Relay a payload from the processor. */
    relay (payload) {
      if (!initialised) return
      if (!outbound.take()) { refuse('from the processor'); return }
      post({ type: 'plugin', payload })
    },
    dispose () {
      window.removeEventListener('message', listener)
      element.remove()
    }
  }
}
