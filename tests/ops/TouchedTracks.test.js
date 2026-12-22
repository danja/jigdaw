// tests/ops/TouchedTracks.test.js
import { describe, it, expect, beforeEach } from 'vitest'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'

const IRI = 'https://strandz.it/jigdaw/plugins/cascade/'
let d
let edited
beforeEach(() => {
  d = new OpDispatcher()
  d.apply([
    { op: 'addTrack', id: 't1', label: 'Bass' }, { op: 'addTrack', id: 't2', label: 'Keys' }, { op: 'addTrack', id: 't3', label: 'Room' },
    { op: 'addNode', id: 'a', track: 't1', pluginIri: IRI }, { op: 'addNode', id: 'b', track: 't2', pluginIri: IRI },
    { op: 'addClip', id: 'c', track: 't1', kind: 'midi', startBeat: 0, lengthBeats: 4 },
    { op: 'addSend', id: 's', from: 't1', to: 't3' }
  ])
  edited = []
  d.subscribe(e => { if (e.type === 'edited') edited.push(e) })
})
const touched = (...changes) => {
  const result = d.apply(changes)
  expect(result.ok, result.message).toBe(true)
  return edited.at(-1).tracks.map(t => t.id).sort()
}

describe('the tracks an edit touched', () => {
  it('finds the track behind each kind of thing an edit names', () => {
    expect(touched({ op: 'setTrackChannel', track: 't1', gain: 0.5 })).toEqual(['t1'])
    expect(touched({ op: 'setSetting', node: 'b', symbol: 'mix', value: 0.2 })).toEqual(['t2'])
    expect(touched({ op: 'setClipNotes', id: 'c', notes: [] })).toEqual(['t1'])
    expect(touched({ op: 'setSend', id: 's', level: 0.3 })).toEqual(['t1', 't3'])
    expect(touched({ op: 'addConnection', from: { node: 'a', portIndex: 0 }, to: { node: 'b', portIndex: 0 }, signalKind: 'Audio' })).toEqual(['t1', 't2'])
    expect(touched({ op: 'setMaster', gain: 0.9 })).toEqual(['master'])
  })

  it('finds what was removed, which only the state before knows', () => {
    expect(touched({ op: 'removeClip', id: 'c' })).toEqual(['t1'])
    expect(touched({ op: 'removeNode', id: 'b' })).toEqual(['t2'])
    d.apply([{ op: 'removeSend', id: 's' }])
    expect(touched({ op: 'removeTrack', id: 't3' })).toEqual(['t3'])
    expect(edited.at(-1).tracks).toEqual([{ id: 't3', label: 'Room' }])
  })

  it('finds what was added under an id the model chose', () => {
    d.apply([{ op: 'addTrack', label: 'Lead' }])
    expect(edited.at(-1).tracks.map(t => t.label)).toEqual(['Lead'])
  })

  it('names both ends of a move', () => {
    expect(touched({ op: 'moveNodeToTrack', id: 'a', track: 't3' })).toEqual(['t1', 't3'])
  })

  it('names none for the transport', () => {
    expect(touched({ op: 'setTransport', loopStart: 0, loopEnd: 8 })).toEqual([])
  })
})
