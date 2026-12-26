// src/engine/RenderPace.js
//
// Schedule an offline render as it goes. Two ways, chosen by what the browser has:
//
// - `suspend`: the render stops at each tick, the page schedules, and it goes on. Exact.
// - the brake (render-brake-processor.js), for a browser with no OfflineAudioContext.suspend, which is Firefox: the render runs and
//   is held back to what has been scheduled. Events are placed by stream position either way, so the sound is the same.
//
// Everything is not simply scheduled before the start, because a plugin holds a few hundred events and refuses the rest.

const QUANTUM = 128
/** How far ahead the page schedules when the render cannot be stopped, in seconds: long enough to ride out a busy page. */
export const BRAKED_LOOKAHEAD_SECONDS = 1
const SLACK_SECONDS = 0.25

export const canSuspend = context => typeof context.suspend === 'function'

/**
 * `times` are the ticks; `onTick(time)` schedules and may throw, which ends the render through `onError`.
 * Arms only the next suspension, so that once cancelled none is queued to wake the page while the silent render drains.
 */
export function paceBySuspending (context, { times, onTick, onError }) {
  const arm = index => {
    if (index >= times.length) return
    context.suspend(times[index]).then(() => {
      try {
        onTick(times[index])
        arm(index + 1)
      } catch (error) {
        onError(error)
      } finally {
        context.resume()
      }
    }, onError)
  }
  arm(0)
}

/**
 * The same with the brake. `tempoMoves` keeps the render close to the page, because a tempo change is told to a plugin when it
 * happens and not ahead of time. Returns when the brake is in the graph, before the render is started.
 */
export async function paceByBraking (context, { tickSeconds, lookaheadSeconds, tempoMoves, moduleUrl, AudioWorkletNode, onTick, onError }) {
  if (!moduleUrl) throw new Error('this browser cannot pause a render, and was not given the module that slows one down')
  await context.audioWorklet.addModule(moduleUrl)
  const frames = seconds => Math.max(QUANTUM, Math.round(seconds * context.sampleRate))
  const every = frames(tickSeconds)
  const brake = new AudioWorkletNode(context, 'jigdaw-render-brake', {
    numberOfInputs: 0,
    outputChannelCount: [1],
    processorOptions: { every, slack: tempoMoves ? every : frames(SLACK_SECONDS), limit: frames(lookaheadSeconds) }
  })
  let ended = false
  const end = error => {
    ended = true
    brake.port.postMessage('release')
    onError(error)
  }
  brake.port.onmessage = ({ data }) => {
    if (ended) return
    if (data === 'lost') return end(new Error('the page was too busy to keep up with the render, so notes would be missing. Try again'))
    try {
      onTick(data / context.sampleRate)
      brake.port.postMessage(data)
    } catch (error) { end(error) }
  }
  // Silent, and in the graph so that it is run.
  brake.connect(context.destination)
}

/**
 * Resolves when what has been posted to the plugins has reached them. The start of a render does not wait for messages: without this the notes
 * at beat zero arrived some blocks late in one render and not in the next. Later ones are posted a lookahead ahead. All the
 * processors are on one thread, which takes messages in the order they were posted, so the answer to one more means the others are in.
 */
export async function messagesDelivered (context, { moduleUrl, AudioWorkletNode }) {
  if (!moduleUrl) throw new Error('a render needs the module that answers when its first notes have arrived')
  await context.audioWorklet.addModule(moduleUrl)
  const { port } = new AudioWorkletNode(context, 'jigdaw-render-echo', { numberOfInputs: 0, outputChannelCount: [1] })
  await new Promise(resolve => {
    port.onmessage = resolve
    port.postMessage('delivered')
  })
  port.onmessage = null
  port.close()
}
