// web/app/Media.js
//
// The session's own IRI, and the audio files the page holds under it.
//
// The IRI is the session's @base when saved. Media a person imports lives
// under it, at media/<sha-256>.<ext>, so a saved session refers to it
// relatively and a zip carries it (project-format.md "Clips"). A session
// opened from a file takes that file's directory instead.
//
// Imported and unzipped files are kept by IRI and looked in before the
// network, because an imported file has nowhere else to come from.
//
// What a file is called stands in a Turtle document beside it, `<file>.about.ttl`, or `<file>.freesound-<id>.ttl` for a credited one, and goes
// wherever the audio goes. A clip's name would not do: it goes when the clip does.
import { vocabulary, XSD } from '../../src/rdf/Vocabulary.js'

export function createMedia (document) {
  let base = new URL(`sessions/${Date.now()}/`, document.baseURI).href
  const files = new Map()

  /** The documents about these files, credits among them. */
  function creditsFor (iris) {
    const audio = new Set(iris)
    return [...files.keys()].filter(iri => {
      const match = /^(.*)\.(?:about|freesound-\d+)\.ttl$/.exec(iri)
      return match && audio.has(match[1])
    })
  }

  return {
    creditsFor,
    get base () { return base },

    /**
     * Move to the session at `iri`: its directory, not the file, because a
     * preset's IRI is the preset file and media imported afterwards goes
     * beside it, under the base the session saves with.
     */
    rebase (iri) { base = new URL('./', iri).href },

    has (iri) { return files.has(iri) },
    get (iri) { return files.get(iri) ?? null },

    /** Keep a file's bytes under its IRI. */
    put (iri, bytes, mediaType = null) { files.set(iri, { bytes, mediaType }) },

    /** Say what a held file is. The first thing said stays: the same sound recorded or imported twice is one file. */
    describe (iri, title, at = new Date()) {
      const about = `${iri}.about.ttl`
      if (files.has(about)) return
      const { dcterms } = vocabulary
      // Relative, so it still names the audio once unpacked somewhere else.
      const turtle = `<${iri.slice(iri.lastIndexOf('/') + 1)}>\n  <${dcterms.title}> ${JSON.stringify(title)} ;\n  <${dcterms.created}> "${at.toISOString()}"^^<${XSD}dateTime> .\n`
      files.set(about, { bytes: new TextEncoder().encode(turtle), mediaType: 'text/turtle' })
    },

    /** Where an imported file lives, named by its content. */
    iriFor (hex, extension) { return new URL(`media/${hex}.${extension}`, base).href },

    /** Every file of this session, whether or not a clip plays it: what a save carries. */
    ofSession () { return [...files.keys()].filter(iri => iri.startsWith(base)) },

    /**
     * Take a file of another session into this one, with its credits, and give its new IRI. One that is this session's already, or that is
     * not held and so comes from the network, keeps the IRI it has.
     */
    adopt (iri) {
      if (!files.has(iri) || iri.startsWith(base)) return iri
      const here = from => new URL(`media/${from.slice(from.lastIndexOf('/') + 1)}`, base).href
      for (const from of [iri, ...creditsFor([iri])]) files.set(here(from), files.get(from))
      return here(iri)
    },

    /** Let go of every file but these and their credits. */
    keepOnly (iris) {
      const kept = new Set([...iris, ...creditsFor(iris)])
      for (const iri of [...files.keys()]) if (!kept.has(iri)) files.delete(iri)
    },

    /** Let go of one file, that was put here and turned out to be of no use. */
    remove (iri) { files.delete(iri) },

    /** A file's bytes, from what is held or else the network. */
    async fetchBytes (iri, { signal } = {}) {
      signal?.throwIfAborted()
      // A copy: decoding takes the buffer it is given.
      if (files.has(iri)) return files.get(iri).bytes.slice().buffer
      const response = await fetch(iri, { signal })
      if (!response.ok) throw new Error(`${iri} answered ${response.status}`)
      return response.arrayBuffer()
    }
  }
}
