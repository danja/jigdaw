// web/app/FreesoundImport.js
import { vocabulary } from '../../src/rdf/Vocabulary.js'
import { importAudioClip } from './AudioImport.js'

export async function importFreesound (ctx, { sound, data, ...placement }, signal, by) {
  try {
    const bytes = Uint8Array.from(atob(data), character => character.charCodeAt(0))
    const { clipId, iri, hex, revision } = await importAudioClip(ctx, { ...placement, bytes, signal, by })
    const credits = `${iri}.freesound-${sound.id}.ttl`
    const filename = new URL(iri).pathname.split('/').at(-1)
    const { dcterms, prov } = vocabulary
    // The subject is relative to the credit file so it still names the audio after extraction.
    const turtle = `<${filename}>
  <${dcterms.title}> ${JSON.stringify(sound.title)} ;
  <${dcterms.creator}> ${JSON.stringify(sound.author)} ;
  <${dcterms.license}> <${sound.license}> ;
  <${prov.wasDerivedFrom}> <${sound.source}>, <${sound.preview}> ;
  <${dcterms.identifier}> "sha256:${hex}" ;
  <${dcterms.description}> ${JSON.stringify(sound.attribution ?? '')} .
`
    ctx.media.put(credits, new TextEncoder().encode(turtle), 'text/turtle')
    return { ok: true, clipId, iri, credits, revision }
  } catch (error) {
    return { ok: false, error: error.message }
  }
}
