// web/app/GoTo.js
//
// Go to a position: a click on the bar and beat readout, or Ctrl or Cmd + J from anywhere (Reaper's Jump to time), opens
// a field over the readout. What it reads is src/ui/GoTo.js; where it goes is the transport's own seek, so a jump while
// playing carries on from there exactly as a click on the ruler does.
import { openGoTo } from '../../src/ui/GoTo.js'

/** Ctrl or Cmd + J, with no other modifier. */
export function isGoToShortcut (event) {
  return Boolean((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && String(event.key).toLowerCase() === 'j')
}

export function createGoTo (ctx) {
  const { document, $, log } = ctx

  async function open () {
    const target = $('position')
    // The tempo map and the bar length are the project's, so the project has to be running to read a position against.
    const dispatcher = await ctx.runtime.ensureRunning()
    openGoTo(document, {
      target,
      reading: () => {
        const transport = dispatcher.transport()
        return { beatsPerBar: transport.beatsPerBar, beatAtSeconds: seconds => transport.beatAtSeconds(seconds) }
      },
      onGo: beat => ctx.transport.seek(beat),
      onError: message => log(message, 'error')
    })
  }

  function mount () {
    $('position').addEventListener('click', () => { open().catch(error => log(error.message, 'error')) })
    document.addEventListener('keydown', event => {
      if (!isGoToShortcut(event)) return
      // The browser's own Ctrl+J is its downloads list; on this page it is the jump, as in a DAW.
      event.preventDefault()
      open().catch(error => log(error.message, 'error'))
    })
  }

  return { mount, open }
}
