// tests/web/Stems.test.js
//
// What putting stems into the project changes. That the mix is the same afterwards, sample by sample, is checked in a browser by bin/check-stems.js.
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { stemChanges } from '../../web/app/Stems.js'
import { withoutSilentEnd } from '../../web/app/RenderedAudio.js'
import { chooseStems } from '../../web/app/RenderProgress.js'
import { EXPORT_CHOICES } from '../../src/model/ExportOptions.js'
import { Project } from '../../src/model/Project.js'

function made (edit, ids) {
  const project = new Project()
  project.apply([...['a', 'b', 'bus', 'echo'].map(id => ({ op: 'addTrack', id })), ...edit])
  const { changes, made } = stemChanges(project, ids.map(id => ({ track: project.track(id), label: id, iri: `https://s.test/${id}.wav`, lengthBeats: 8, latencySeconds: 0.01 })))
  project.apply(changes)
  return { project, made, trackOf: id => project.track(made.find(m => m.from === id).trackId) }
}

describe('stemChanges', () => {
  it('gives each stem a track with the clip and the latency, plays it where the original plays, and mutes the original', () => {
    const { project, made: stems, trackOf } = made([{ op: 'setTrack', id: 'a', output: 'bus' }], ['a', 'b'])
    expect(trackOf('a')).toMatchObject({ output: 'bus', renderLatencySeconds: 0.01, channel: { gain: 1, pan: 0, muted: false } })
    expect(trackOf('b').output).toBe(null)
    expect(['a', 'b', 'bus'].map(id => project.track(id).channel.muted)).toEqual([true, true, false])
    expect(project.clip(stems[1].clipId)).toMatchObject({ track: stems[1].trackId, source: 'https://s.test/b.wav', startBeat: 0, lengthBeats: 8 })
  })

  it('takes over the sends a mute stops, but not one into a track that is rendered, one before the fader or one of MIDI', () => {
    const send = (to, more = {}) => ({ op: 'addSend', from: 'a', to, level: 0.5, ...more })
    const sendsOf = ({ project, trackOf }) => project.sends.filter(s => s.from === trackOf('a').id).map(({ to, level, tap }) => ({ to, level, tap }))
    expect(sendsOf(made([send('echo')], ['a']))).toEqual([{ to: 'echo', level: 0.5, tap: 'post' }])
    expect(sendsOf(made([send('echo')], ['a', 'echo']))).toEqual([])
    expect(sendsOf(made([send('echo', { tap: 'pre' })], ['a']))).toEqual([])
    expect(sendsOf(made([{ op: 'addSend', from: 'a', to: 'b', kind: 'midi' }], ['a']))).toEqual([])
  })

  it('keeps the stem of a muted track muted', () => {
    expect(made([{ op: 'setTrackChannel', track: 'a', muted: true }], ['a']).trackOf('a').channel.muted).toBe(true)
  })
})

describe('withoutSilentEnd', () => {
  const buffer = (left, right) => ({ sampleRate: 10, numberOfChannels: 2, length: left.length, getChannelData: c => Float32Array.from(c ? right : left) })
  it('ends after the last sound on either side and leaves silence before it', () => {
    const { length, getChannelData } = withoutSilentEnd(buffer([0, 0, 1, 0, 0, 0], [0, 0, 0, 0.5, 0, 0]))
    expect(length).toBe(4)
    expect([...getChannelData(0)]).toEqual([0, 0, 1, 0])
  })
})

describe('choosing stems', () => {
  it('goes to a zip unless the project is chosen', async () => {
    const { document, window } = parseHTML('<!doctype html><body></body>')
    const create = document.createElement.bind(document)
    document.createElement = tag => {
      const el = create(tag)
      if (tag === 'dialog') Object.assign(el, { showModal () {}, close: () => el.dispatchEvent(new window.Event('close')) })
      return el
    }
    const choose = into => {
      const answer = chooseStems(document, [{ id: 'a', label: 'A', whole: true, muted: false, chosen: true }], { ...EXPORT_CHOICES, fileType: 'flac', normalize: 'peak', projectRate: 48000 })
      const dialog = document.querySelector('dialog')
      const file = dialog.querySelector('[name=fileType]').closest('fieldset')
      expect(['normalize', 'targetLufs', 'ceilingDbTP'].map(name => dialog.querySelector(`[name=${name}]`).closest('label').hidden)).toEqual([true, true, true])
      if (into) {
        for (const radio of dialog.querySelectorAll('input[name=stems-into]')) radio.checked = radio.value === into
        dialog.querySelector('input[name=stems-into]').dispatchEvent(new window.Event('change', { bubbles: true }))
      }
      expect([file.hidden, file.disabled].map(Boolean)).toEqual([into === 'project', into === 'project'])
      dialog.querySelector('form').dispatchEvent(new window.Event('submit', { cancelable: true }))
      return answer
    }
    expect(await choose()).toEqual({ trackIds: ['a'], into: 'zip', format: { fileType: 'flac', bitDepth: 16, dither: false, sampleRate: null, channels: 2, tailSeconds: 2 } })
    expect(await choose('project')).toEqual({ trackIds: ['a'], into: 'project', format: null })
  })
})
