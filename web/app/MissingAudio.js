// web/app/MissingAudio.js
//
// Audio files a session names and this page cannot get: which they are, which clips they silence, and how a person puts them back.
//
// A file is known by its content, since imported audio is named by its SHA-256 (Media.js). So a file chosen to fill a gap is matched by
// what is in it before what it is called, and one that is exactly the missing file goes back without an edit. Anything else is a
// change to the clips that play it, as one undo step.

/** The file name at the end of an IRI, or null. A name that is not properly escaped is given as it stands. */
function fileName (iri) {
  const last = new URL(iri).pathname.split('/').filter(Boolean).at(-1) ?? null
  try { return last && decodeURIComponent(last) } catch { return last }
}

/** What to call a file nobody has: the end of its IRI, with a content name cut to what can be read. */
export function audioName (iri) {
  if (new URL(iri).protocol === 'data:') return 'an embedded file'
  return (fileName(iri) ?? iri).replace(/^([0-9a-f]{8})[0-9a-f]{56}(?=\.|$)/, '$1…')
}

const stem = iri => fileName(iri)?.replace(/\.[^.]*$/, '')

export function createMissingAudio (ctx, { show }) {
  const { document, log } = ctx
  const audioClips = () => (ctx.dispatcher?.project.clips ?? []).filter(c => c.kind === 'audio')

  /** The files that were asked for and could not be had, as `[{ source, name, clips, tracks, why }]`. */
  function list () {
    const found = new Map()
    for (const clip of audioClips()) {
      const failure = ctx.clipPlayer.failure(clip.source)
      if (!failure) continue
      if (!found.has(clip.source)) found.set(clip.source, { source: clip.source, name: clip.label ?? audioName(clip.source), clips: [], tracks: [], why: failure.message })
      const entry = found.get(clip.source)
      entry.clips.push(clip.id)
      if (!entry.tracks.includes(clip.track)) entry.tracks.push(clip.track)
    }
    return [...found.values()]
  }

  const labelOf = id => { const { tracks } = ctx.dispatcher.project; const at = tracks.findIndex(t => t.id === id); return ctx.rack.trackLabel(tracks[at], at) }

  function tell () {
    const missing = list()
    show(missing.length === 0 ? null : {
      names: missing.map(m => `${m.name} on ${m.tracks.map(labelOf).join(' and ')}`),
      retry: check,
      find: () => choose()
    })
    return missing
  }

  function redraw () {
    ctx.rack.draw()
    ctx.dock?.update()
  }

  /** Ask for every audio file of the session, again for those that failed, and say what is missing. Never throws. */
  async function check () {
    const { base } = ctx.media
    await Promise.all([...new Set(audioClips().map(c => c.source))].map(iri => ctx.clipPlayer.load(iri)))
    // Another session was opened meanwhile, and asks for itself.
    if (ctx.media.base !== base) return
    for (const { source, why } of tell()) log(`audio file ${source}: ${why}`, 'error')
    redraw()
  }

  /**
   * Take files a person chose. With `clipId` there is one file and it is for that clip, and for every clip silenced by the same missing
   * file. Without, each file is matched to a missing one: by content, then by name, then because there is one of each.
   */
  async function supply (files, { clipId = null } = {}) {
    const { media, clipPlayer, dispatcher } = ctx
    const { base } = media
    const moves = new Map()
    const unmatched = []
    for (const file of files) {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const hex = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('')
      if (media.base !== base) throw new Error('Another session was opened, so the files were not used.')
      const missing = list()
      const target = clipId !== null
        ? audioClips().find(c => c.id === clipId)?.source
        : (missing.find(m => stem(m.source) === hex) ?? missing.find(m => fileName(m.source) === file.name) ??
          (missing.length === 1 && files.length === 1 ? missing[0] : null))?.source
      if (!target) { unmatched.push(file.name); continue }
      const lost = clipPlayer.failure(target) !== null
      const extension = (file.name.match(/\.([a-z0-9]+)$/i)?.[1] ?? 'audio').toLowerCase()
      // The very file, under whatever extension the session gave it, goes back where the session looks for it, if a save would carry it.
      const iri = lost && stem(target) === hex && target.startsWith(base) ? target : media.iriFor(hex, extension)
      media.put(iri, bytes, file.type)
      if (!await clipPlayer.load(iri)) {
        media.remove(iri)
        throw new Error(`${file.name} cannot be read as audio: ${clipPlayer.failure(iri).message}`)
      }
      media.describe(iri, file.name.replace(/\.[a-z0-9]+$/i, ''))
      if (iri !== target) {
        for (const clip of audioClips()) if (clip.id === clipId || (lost && clip.source === target)) moves.set(clip.id, iri)
      }
      log(`${file.name} is used for ${audioName(target)}`, 'ok')
    }
    if (media.base !== base) throw new Error('Another session was opened, so the files were not used.')
    if (moves.size > 0) {
      // A locked clip stays where it is and as long as it is. Giving it back a sound is not moving it.
      const result = await dispatcher.grouped(group => group.apply(
        [...moves].filter(([id]) => dispatcher.project.clip(id)).map(([id, source]) => ({ op: 'setClip', id, source, force: true }))
      ), { label: 'Replace an audio file' })
      if (!result.ok) throw new Error(result.message)
    }
    for (const name of unmatched) log(`${name} is none of the missing files. To use it anyway, select the clip and choose Find file.`, 'error')
    tell()
    redraw()
    return { unmatched }
  }

  // One field for both ways in. On the page, because a browser may ignore a click on one that is not.
  const picker = document.createElement('input')
  picker.type = 'file'
  picker.accept = 'audio/*'
  picker.id = 'missing-audio-files'
  picker.hidden = true
  let wanted = null
  picker.addEventListener('change', () => {
    const files = [...picker.files]
    picker.value = ''
    if (files.length > 0) supply(files, { clipId: wanted }).catch(error => log(error.message, 'error'))
  })
  document.body.append(picker)

  /** Ask the person for files: any number for what is missing, or one for a clip. */
  function choose (clipId = null) {
    wanted = clipId
    picker.multiple = clipId === null
    picker.click()
  }

  return { list, check, supply, choose }
}
