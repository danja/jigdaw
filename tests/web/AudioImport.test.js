// tests/web/AudioImport.test.js
import { describe, it, expect } from 'vitest'
import { importAudioClip } from '../../web/app/AudioImport.js'
import { createMedia } from '../../web/app/Media.js'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'

function setup () {
  const dispatcher = new OpDispatcher()
  dispatcher.apply([{ op: 'addTrack', id: 't' }])
  return { dispatcher, media: createMedia({ baseURI: 'https://page.test/' }), clipPlayer: { load: async () => ({ duration: 2 }), failure: () => null } }
}
const placed = { bytes: new Uint8Array([1, 2, 3]), type: 'audio/wav', extension: 'wav', trackId: 't', startBeat: 0 }

describe('importing an audio file', () => {
  it('names the clip after the file when told its name, so it can be asked for if it goes missing', async () => {
    const ctx = setup()
    const { clipId } = await importAudioClip(ctx, { ...placed, label: 'Kick loop' })
    expect(ctx.dispatcher.project.clip(clipId)).toMatchObject({ label: 'Kick loop', lengthBeats: 4 })
  })

  it('leaves it without a name otherwise', async () => {
    const ctx = setup()
    const { clipId } = await importAudioClip(ctx, placed)
    expect(ctx.dispatcher.project.clip(clipId)).not.toHaveProperty('label')
  })
})
