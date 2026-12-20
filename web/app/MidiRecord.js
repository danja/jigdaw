// web/app/MidiRecord.js
//
// Rec MIDI: play the session and keep what is played on a MIDI keyboard, or the on-screen keys, as MIDI clips. Press it and the
// transport plays (through a count-in, as Record does); press it again, or Stop, and each track that heard something gets a clip
// from where the take began, in one edit, so one undo takes the whole take back. It keeps notes, controllers and the pitch bend
// wheel as played (src/model/MidiTake.js says how they are thinned and paired).
//
// It is separate from Record, which keeps audio: a track recorded both ways would play its notes and its own recorded sound at
// once. Which track a note belongs to is the track whose MIDI input is the plugin it was sent to, so only a plugin a track plays
// into can be recorded.
//
// While looping, each message is placed where it would be had the loop not come round (the transport's `pass` says how many
// times it has), so src/model/MidiTake.js can fold every pass into one clip over the loop. Overdub, a toggle beside Rec MIDI,
// writes a take into the clip it meets instead of a new one on top of it; it is read when the take is kept, and not saved.
import { describeMidiTake } from '../../src/model/MidiTake.js'
import { setIcon } from '../../src/ui/Icons.js'

export function createMidiRecord (ctx) {
  const { $, log } = ctx
  // What was heard, per track, with the beat each message came at. Null when no take is running.
  let take = null
  let overdub = false

  /** One timeline for the whole take: a beat on a later pass round the loop is a loop's length further on per pass. */
  const unwrapped = loop => {
    const { beat, pass } = ctx.transport.position()
    return { beat: beat + (loop ? pass * (loop.end - loop.start) : 0), pass }
  }

  function toggleOverdub () {
    overdub = !overdub
    $('record-overdub').setAttribute('aria-pressed', String(overdub))
  }

  const show = active => {
    const button = $('record-midi')
    button.setAttribute('aria-pressed', String(active))
    setIcon(ctx.document, button, active ? 'stop' : 'record', active ? 'Stop MIDI take' : 'Rec MIDI', { keepTitle: true })
  }

  /** A message sent live to a plugin: kept when a take is running and a track plays into that plugin. */
  function capture (nodeId, bytes) {
    if (!take) return
    const project = ctx.dispatcher?.project
    if (!project) return
    const { beat, pass } = unwrapped(take.loop)
    take.passes = Math.max(take.passes, pass)
    for (const track of project.tracks) {
      if (track.midiInput !== nodeId) continue
      if (!take.messages.has(track.id)) take.messages.set(track.id, [])
      take.messages.get(track.id).push({ beat, bytes: [...bytes] })
    }
  }

  async function toggle () {
    if (take) { await finishTake(); return }
    await ctx.runtime.ensureRunning()
    const project = ctx.dispatcher.project
    if (!project.tracks.some(t => t.midiInput)) {
      log('nothing to record into: no track has an instrument to play. Add one, then try again', 'error')
      return
    }
    const started = ctx.transport.playing()
    if (!started) await ctx.transport.play()
    if (!started) await ctx.transport.untilStart()
    const t = project.transport
    const loop = t.loopEnabled && t.loopEnd > t.loopStart ? { start: t.loopStart, end: t.loopEnd } : null
    take = { startBeat: ctx.transport.position().beat, messages: new Map(), loop, passes: 0 }
    show(true)
    log(`recording MIDI from beat ${take.startBeat.toFixed(2)}: play the keys of an armed track, or of the selected one`)
  }

  /** Keep the take. Safe to call idle, so Stop can always call it. */
  async function finishTake () {
    if (!take) return
    const end = unwrapped(take.loop)
    const { startBeat, messages, loop } = take
    const passes = Math.max(take.passes, end.pass)
    take = null
    show(false)
    const endBeat = end.beat
    let described
    try { described = describeMidiTake(ctx.dispatcher.project, messages, { startBeat, endBeat, loop: passes > 0 ? loop : null, overdub }) } catch (error) {
      log(error.message === 'nothing was played' ? 'no MIDI was played, so no clip was kept' : error.message, error.message === 'nothing was played' ? 'info' : 'error')
      return
    }
    const result = ctx.dispatcher.apply(described.changes)
    if (!result.ok) { log(`the take could not be placed: ${result.message}`, 'error'); return }
    const into = described.merged ? `, into ${described.merged === 1 ? 'the clip it met' : `${described.merged} clips it met`}` : ''
    const round = passes > 0 ? `, ${passes + 1} passes round the loop in one clip` : ''
    log(`kept ${described.notes} note${described.notes === 1 ? '' : 's'} and ${described.controllers} controller event${described.controllers === 1 ? '' : 's'} on ${described.tracks} track${described.tracks === 1 ? '' : 's'} from beat ${startBeat.toFixed(2)}${round}${into}`, 'ok')
  }

  return { toggle, toggleOverdub, finishTake, capture, isRecording: () => take !== null, overdub: () => overdub }
}
