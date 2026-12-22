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

/** One pass keeps the master and the post-fader tap on the same performance. */
export function connectComparison (context, master, track) {
  const merged = context.createChannelMerger(4)
  for (const [offset, tap] of [[0, master], [2, track]]) {
    const stereo = context.createGain()
    stereo.channelCount = 2
    stereo.channelCountMode = 'explicit'
    const split = context.createChannelSplitter(2)
    tap.connect(stereo)
    stereo.connect(split)
    split.connect(merged, 0, offset)
    split.connect(merged, 1, offset + 1)
  }
  merged.connect(context.destination)
}
