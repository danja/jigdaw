// web/app/AudioImport.js

/**
 * Put a file the media store has on a track, as long as it lasts by the tempo map at that point. With `trackId` null it goes on a new track, in the
 * same edit. `check` throws when what was asked no longer holds, and is asked again after every wait.
 */
export async function placeAudio (ctx, { iri, trackId, startBeat, label = null, expectedRevision, by, check = () => {} }) {
  const { dispatcher, clipPlayer } = ctx
  const buffer = await clipPlayer.load(iri)
  check()
  if (!buffer) throw new Error(clipPlayer.failure(iri).message)
  const transport = dispatcher.transport()
  const lengthBeats = transport.beatAtSeconds(transport.secondsAtBeat(startBeat) + buffer.duration) - startBeat
  const track = trackId ?? dispatcher.project.nextId('track')
  const result = dispatcher.apply([
    ...(trackId === null ? [{ op: 'addTrack', id: track, ...(label ? { label } : {}) }] : []),
    { op: 'addClip', track, kind: 'audio', startBeat, lengthBeats, source: iri, offsetSeconds: 0, ...(label ? { label } : {}) }
  ], { expectedRevision, by })
  if (!result.ok) throw new Error(result.message)
  return { clipId: result.results.at(-1), trackId: track, duration: buffer.duration, revision: result.revision }
}

/** Keep a file's bytes under the session and put it on a track. */
export async function importAudioClip (ctx, { bytes, type, extension, trackId, startBeat, label = null, expectedRevision, signal, by }) {
  const { dispatcher, media } = ctx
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
  // A file that does not become a clip is not the session's to save.
  const isNew = !media.has(iri)
  media.put(iri, bytes, type)
  try {
    const { clipId, duration, revision } = await placeAudio(ctx, { iri, trackId, startBeat, label, expectedRevision, by, check })
    if (label) media.describe(iri, label)
    return { clipId, iri, hex, duration, revision }
  } catch (error) {
    if (isNew) media.remove(iri)
    throw error
  }
}
