// src/engine/TrackCapture.js

/** Put stereo audio on the first two render channels and the input count on the third. */
export async function connectTrackCapture (context, tap, moduleUrl, WorkletNode) {
  await context.audioWorklet.addModule(moduleUrl)
  const layout = new WorkletNode(context, 'jigdaw-capture-layout', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
    channelCountMode: 'max'
  })
  const speakers = context.createGain()
  speakers.channelCount = 2
  speakers.channelCountMode = 'explicit'
  speakers.channelInterpretation = 'speakers'
  const split = context.createChannelSplitter(2)
  const merged = context.createChannelMerger(3)
  tap.connect(speakers)
  speakers.connect(split)
  split.connect(merged, 0, 0)
  split.connect(merged, 1, 1)
  tap.connect(layout)
  layout.connect(merged, 0, 2)
  merged.connect(context.destination)
}

/** Decode the captured audio channels. A silent span does not constrain the layout. */
export function readTrackCapture (buffer, { start = 0, end = buffer.length } = {}) {
  const left = buffer.getChannelData(0)
  const right = buffer.getChannelData(1)
  const counts = buffer.getChannelData(2)
  let mono = false
  let stereo = false
  for (let frame = start; frame < end; frame++) {
    if (left[frame] === 0 && right[frame] === 0) continue
    if (counts[frame] === 1) mono = true
    else if (counts[frame] >= 2) stereo = true
    else throw new Error('The rendered channel layout could not be read.')
    if (mono && stereo) throw new Error('This render changes between mono and stereo. Render those sections separately to preserve their panning.')
  }
  const channels = mono ? [left] : [left, right]
  return {
    numberOfChannels: channels.length,
    sampleRate: buffer.sampleRate,
    length: buffer.length,
    duration: buffer.duration,
    getChannelData (channel) {
      if (!Number.isInteger(channel) || channel < 0 || channel >= channels.length) {
        throw new RangeError(`No captured channel ${channel}`)
      }
      return channels[channel]
    }
  }
}

/**
 * Keep a stretch of several signals from one pass, so that all of them are the same performance. Resolves with a function that
 * gives the capture once the render is done: a buffer of two channels for each of `taps`, in their order.
 */
export async function captureRanges (context, taps, range, moduleUrl, WorkletNode) {
  await context.audioWorklet.addModule(moduleUrl)
  const capture = new WorkletNode(context, 'jigdaw-range-capture', {
    numberOfInputs: taps.length,
    numberOfOutputs: 1,
    outputChannelCount: [1],
    channelCount: 2,
    channelCountMode: 'explicit',
    processorOptions: range
  })
  taps.forEach((tap, input) => tap.connect(capture, 0, input))
  capture.connect(context.destination)
  const result = new Promise(resolve => {
    capture.port.onmessage = ({ data }) => resolve(data)
    capture.onprocessorerror = () => resolve(null)
  })
  return async () => {
    let timer
    try {
      const channels = await Promise.race([result, new Promise(resolve => { timer = setTimeout(resolve, 3000, null) })])
      if (!channels) throw new Error('The render did not deliver the requested audio')
      return {
        numberOfChannels: 2 * taps.length,
        sampleRate: context.sampleRate,
        length: range.end - range.start,
        getChannelData: channel => channels[channel]
      }
    } finally {
      clearTimeout(timer)
      capture.port.close()
    }
  }
}
