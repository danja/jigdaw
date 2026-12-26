// web/app/Loading.js
//
// Loading a plugin from the page: by IRI, from search results or from a
// collection, onto the track the Load onto menu names. A foreign plugin is
// asked about first (contract section 12.4).

import { withConsent } from './Consent.js'

export function createLoading (ctx) {
  const { document, log } = ctx

  /**
   * For the Add a track chooser, which builds a track from one plugin or several and so says where each goes, whatever the Load onto
   * menu says and without taking the place of a plugin being replaced: `newTrack` loads onto a track of its own, and `onto` onto the
   * track with that id, after what is already on it, joined to it as any second plugin loaded onto a track is. Returns
   * `{ trackId, nodeId }` for what it loaded, or nothing when it did not load.
   */
  async function loadPlugin (input, { newTrack = false, onto = null, replace = null, onError = null, through = null } = {}) {
    // `through` is the dispatcher of a group this load is part of (OpDispatcher.grouped).
    const d = through ?? await ctx.runtime.ensureRunning()
    const iri = new URL(input, document.baseURI).href
    log(`GET ${iri}`)

    // The Load onto menu. Read before anything is awaited, so a second Load
    // pressed while this one fetches does not change where this one lands.
    const track = newTrack ? null : (onto ?? ctx.rack.targetTrack())
    // A Replace asked for first: this load swaps the plugin in, and is the end of that mode whether it works or not.
    const replacing = replace ?? (newTrack || onto ? null : ctx.swap.target())
    if (replacing) {
      if (!replace) ctx.swap.end()
      const swapped = await withConsent(document, d, () => d.swapPlugin(replacing, iri))
      if (!swapped.ok) { onError?.(swapped.message); log(`${swapped.step ? `[${swapped.step}] ` : ''}${swapped.message}`, 'error'); return }
      log(`replaced with ${d.engineNode(swapped.nodeId)?.profile?.label ?? iri}`, 'ok')
      for (const note of swapped.dropped) log(note, 'info')
      ctx.rack.draw()
      ctx.expose()
      return { nodeId: swapped.nodeId, trackId: track, dropped: swapped.dropped }
    }
    const result = await withConsent(document, d, () => d.addPlugin(iri, track ? { track, append: true } : {}))

    if (!result.ok) {
      onError?.(result.message)
      log(`${result.step ? `[${result.step}] ` : ''}${result.message}`, 'error')
      return
    }

    const { nodeId, entry, trackId } = result
    log(`loaded ${entry.profile.label}`, 'ok')
    // Where this one went is where the next Load goes, so an instrument and then
    // an effect build one chain rather than two tracks.
    ctx.rack.loadedOnto(trackId)

    // Nothing here connects anything to the speakers. The dispatcher links every
    // audio sink to its track's fader, and the fader to the master, which is
    // the path this page used to make itself by reaching past the model, once
    // per node, whether or not the model thought that node was the end of
    // anything.
    ctx.rack.draw()
    ctx.expose()
    return { trackId, nodeId }
  }

  return { loadPlugin }
}
