// src/engine/ProcessorMessages.js

/**
 * Register a handler for messages from a node's processor.
 *
 * A port has one `onmessage`, and more than one part of the host needs to
 * hear from a processor: errors, outgoing events, dropped counts. So the
 * engine owns the handler and fans out, rather than each subsystem
 * overwriting the last one to register.
 */
export function subscribeToProcessor (entry, handler) {
  if (!entry.handlers) {
    entry.handlers = new Set()
    entry.node.port.onmessage = event => {
      for (const listener of entry.handlers) {
        try { listener(event.data, entry) } catch (error) { console.error('message handler failed', error) }
      }
    }
  }
  entry.handlers.add(handler)
  return () => entry.handlers.delete(handler)
}

/**
 * Ask a node's processor for its current state (contract section 8,
 * messaging.md 1.2's `stateRequest` and 1.3's `state`). Resolves with
 * whatever it returns, or `null` if nothing answers before `timeoutMs`: a
 * plugin with no state to report simply never replies, which is the
 * ordinary case and not a failure, so a timeout resolves rather than
 * rejects.
 *
 * A token round-trips with the request rather than trusting "the next
 * `state` message must be the answer to this one", because `watch()` and
 * any other `onMessage` listener share the same port and a message meant
 * for one caller must not resolve another's promise.
 */
export function requestProcessorState (port, subscribe, { timeoutMs, signal }) {
  const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`
  return new Promise((resolve, reject) => {
    const stop = subscribe(message => {
      if (message?.type !== 'state' || message.token !== token) return
      cleanUp()
      resolve(message.state ?? null)
    })
    const abort = () => {
      cleanUp()
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      cleanUp()
      resolve(null)
    }, timeoutMs)
    function cleanUp () {
      clearTimeout(timer)
      stop()
      signal?.removeEventListener('abort', abort)
    }
    signal?.addEventListener('abort', abort, { once: true })
    try {
      port.postMessage({ type: 'stateRequest', token })
    } catch (error) {
      cleanUp()
      reject(error)
    }
  })
}
