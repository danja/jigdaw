// web/app/AudioImport.js

/** Place held audio using the tempo map at its insertion point. */
export async function importAudioClip (ctx, { bytes, type, extension, trackId, startBeat, label = null, expectedRevision, signal, by }) {
  const { dispatcher, media, clipPlayer } = ctx
  const base = media.base
  function check () {
    signal?.throwIfAborted()
    if (expectedRevision !== undefined &&
        (ctx.dispatcher !== dispatcher || media.base !== base || dispatcher.project.revision !== expectedRevision)) {
      throw new Error('Stale project revision')
    }
  }
  check()
  if (!dispatcher.project.track(trackId)) throw new Error('Unknown track: ' + trackId)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const hex = [...digest].map(b => b.toString(16).padStart(2, '0')).join('')
  check()
  const iri = media.iriFor(hex, extension)
  media.put(iri, bytes, type)
  const buffer = await clipPlayer.load(iri)
  check()
  if (!buffer) throw new Error(clipPlayer.failure(iri).message)
  const transport = dispatcher.transport()
  const from = transport.secondsAtBeat(startBeat)
  const lengthBeats = transport.beatAtSeconds(from + buffer.duration) - startBeat
  const result = dispatcher.apply([
    { op: 'addClip', track: trackId, kind: 'audio', startBeat, lengthBeats, source: iri, offsetSeconds: 0, ...(label ? { label } : {}) }
  ], { expectedRevision, by })
  if (!result.ok) throw new Error(result.message)
  return { clipId: result.results[0], iri, hex, duration: buffer.duration, revision: result.revision }
}
