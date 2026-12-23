// src/ops/Attribution.js
//
// A dispatcher that signs its edits.
//
// Several agents and a person edit one session, and undo, the history list and the shared log have to say whose an edit
// was. A "who is acting now" flag on the dispatcher cannot: loading a plugin takes seconds, and whatever the person did
// meanwhile would be signed by the agent that was waiting. So the name travels with the call. Each agent's tools are built
// over one of these (src/mcp/adapter.js), and it is the same dispatcher underneath in every other respect.

/** Every dispatcher method that can record an edit, and where its options argument stands. */
export const SIGNED = Object.freeze({
  apply: 1,
  grouped: 1,
  withoutRecording: 1,
  addPlugin: 1,
  holdPlace: 1,
  setParameter: 3,
  setParameters: 1,
  resetParameter: 2,
  setTrackChannel: 2,
  unpackComposite: 1,
  swapPlugin: 2,
  setPluginSettings: 2,
  comparePlugin: 1,
  claimRefusal: 1,
  undo: 0,
  redo: 0
})

/** `dispatcher`, with `by` signed onto every edit made through what this returns. */
export function signedDispatcher (dispatcher, by) {
  if (typeof by !== 'string' || by === '') throw new Error('signedDispatcher needs the name to sign with')
  return stampedDispatcher(dispatcher, { by })
}

/**
 * `dispatcher`, with `stamp` added to the options of every edit made through what this returns. OpDispatcher uses it for the
 * other thing that has to travel with a call: which open step the edit belongs to (OpDispatcher.grouped).
 */
export function stampedDispatcher (dispatcher, stamp) {
  return new Proxy(dispatcher, {
    get (target, key) {
      // Read and called on the dispatcher itself: its private fields are not on the proxy.
      const value = Reflect.get(target, key, target)
      if (typeof value !== 'function') return value
      if (!Object.hasOwn(SIGNED, key)) return value.bind(target)
      return (...args) => {
        const at = SIGNED[key]
        args[at] = { ...args[at], ...stamp }
        return value.apply(target, args)
      }
    }
  })
}
