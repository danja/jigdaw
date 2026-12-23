// src/host/PatientFetch.js
//
// A fetch that gives up on a server that has gone quiet.
//
// A browser's fetch has no limit of its own. A plugin host that accepts the connection and never answers holds a load for as
// long as it likes, and with it every agent's edit behind that one (SharedSession.inTurn). The limit is on silence and not
// on the whole download, because a large sample on a slow line is late and not lost: each piece that arrives starts it again.

/** The error a quiet server ends in. Named as the platform names its own timeouts, with the `url` that was being waited for. */
function silence (url, silenceMs) {
  return Object.assign(new DOMException(`nothing arrived from ${url} for ${silenceMs / 1000} seconds`, 'TimeoutError'), { url })
}

/**
 * @param silenceMs how long to wait for the response to begin, and then for each further piece of it
 * @param fetch     the real one
 * @returns a function called as fetch is. Its Response has the status, headers and body of the real one, and not its `url`.
 */
export function patientFetch ({ silenceMs, fetch = (...args) => globalThis.fetch(...args) }) {
  if (!Number.isInteger(silenceMs) || silenceMs < 1) throw new Error('patientFetch needs silenceMs, from configuration')

  return async (input, init = {}) => {
    const url = String(input?.url ?? input)
    const controller = new AbortController()
    // Raced and not only aborted, so the caller hears why whatever the fetch does with its signal.
    const within = work => {
      let timer
      const quiet = new Promise((resolve, reject) => {
        timer = setTimeout(() => {
          const error = silence(url, silenceMs)
          reject(error)
          controller.abort(error)
        }, silenceMs)
      })
      return Promise.race([work, quiet]).finally(() => clearTimeout(timer))
    }

    const signal = init.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal
    const response = await within(fetch(input, { ...init, signal }))
    if (!response.body) return response

    const reader = response.body.getReader()
    // Timed only while a piece is being waited for, so a caller that is slow to read is not taken for a quiet server.
    const body = new ReadableStream({
      async pull (stream) {
        const { done, value } = await within(reader.read())
        if (done) stream.close()
        else stream.enqueue(value)
      },
      cancel: reason => reader.cancel(reason)
    })
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers })
  }
}
