// src/engine/ClipPlayer.js
//
// Audio clips, played with the platform's own AudioBufferSourceNode. Message
// thread only: decoding, fetching and starting a source all happen here, and
// nothing touches process(). The scheduler says when; this says what.
//
// A source is decoded once and kept, by IRI, however many clips play it: a
// session is a description, and one file placed ten times is one file. A
// source that fails to load is remembered as failed, with the reason, so a
// clip that cannot play is reported once and the rest of the session plays.

export class ClipPlayer {
  #context
  #fetchBytes
  #buffers = new Map()
  #loading = new Map()
  #failures = new Map()
  #peaks = new Map()
  #playing = new Set()

  /**
   * - `context`: the AudioContext, which decodes and plays.
   * - `fetchBytes(iri)`: the file's bytes as an ArrayBuffer. The page gives it
   *   a function that looks in the session's own media first, then the network.
   */
  constructor ({ context, fetchBytes }) {
    if (!context || typeof fetchBytes !== 'function') throw new Error('ClipPlayer needs a context and fetchBytes')
    this.#context = context
    this.#fetchBytes = fetchBytes
  }

  /** The decoded audio, or null while it loads or if it failed. */
  buffer (iri) { return this.#buffers.get(iri) ?? null }

  /** Why a source could not be loaded, or null. */
  failure (iri) { return this.#failures.get(iri) ?? null }

  /**
   * Decode a source, once. Resolves with the AudioBuffer, or with null if it
   * cannot be had, in which case failure(iri) says why. Never rejects: one
   * missing file is one silent clip, not a session that will not play.
   */
  load (iri) {
    if (this.#buffers.has(iri)) return Promise.resolve(this.#buffers.get(iri))
    if (this.#loading.has(iri)) return this.#loading.get(iri)
    // Not when it was let go of while it was read.
    const wanted = () => this.#loading.get(iri) === loading
    const loading = (async () => {
      try {
        // Asked for a moment later, so that even one refused at once finds `loading` set.
        const bytes = await Promise.resolve().then(() => this.#fetchBytes(iri))
        const buffer = await this.#context.decodeAudioData(bytes)
        if (wanted()) {
          this.#buffers.set(iri, buffer)
          this.#failures.delete(iri)
        }
        return buffer
      } catch (error) {
        if (wanted()) this.#failures.set(iri, error)
        return null
      } finally {
        if (wanted()) this.#loading.delete(iri)
      }
    })()
    this.#loading.set(iri, loading)
    return loading
  }

  /**
   * The loudest sample in each of `count` equal stretches of the first
   * channel, for drawing a waveform. Computed once per source and count.
   */
  peaks (iri, count) {
    const buffer = this.buffer(iri)
    if (!buffer || !(count > 0)) return null
    const key = `${count} ${iri}`
    if (this.#peaks.has(key)) return this.#peaks.get(key)
    const data = buffer.getChannelData(0)
    const out = new Float32Array(count)
    const per = data.length / count
    for (let i = 0; i < count; i++) {
      let peak = 0
      const end = Math.min(data.length, Math.floor((i + 1) * per))
      for (let j = Math.floor(i * per); j < end; j++) {
        const v = Math.abs(data[j])
        if (v > peak) peak = v
      }
      out[i] = peak
    }
    this.#peaks.set(key, out)
    return out
  }

  /** Let go of the decoded audio of every source but these. One that is asked for again is read again. */
  keepOnly (iris) {
    const kept = new Set(iris)
    for (const held of [this.#buffers, this.#loading, this.#failures]) for (const iri of [...held.keys()]) if (!kept.has(iri)) held.delete(iri)
    for (const key of [...this.#peaks.keys()]) if (!kept.has(key.slice(key.indexOf(' ') + 1))) this.#peaks.delete(key)
  }

  /**
   * Start a source at `when` (context seconds), `offset` seconds into the
   * file, for `duration` seconds, into `destination`. Returns false, and
   * starts nothing, when the source is not loaded. `part`, `{ from, to }` in
   * seconds of the clip, plays only that stretch, with the fades still drawn
   * along the whole clip.
   */
  start ({ iri, when, offset, duration, destination, fadeIn = 0, fadeOut = 0, part = { from: 0, to: duration } }) {
    if (!(part.from >= 0 && part.to <= duration && part.from < part.to)) throw new Error(`a part of a clip is inside it: ${part.from} to ${part.to} of ${duration}`)
    const buffer = this.buffer(iri)
    if (!buffer) return false
    const source = this.#context.createBufferSource()
    source.buffer = buffer
    let tail = source
    if (fadeIn > 0 || fadeOut > 0) {
      // Straight lines in level, from `when` (the clip's start) and to `when + duration` (its end), so a
      // start made late still lands on the same curve. The two are scaled to fit a short clip.
      const scale = fadeIn + fadeOut > duration ? duration / (fadeIn + fadeOut) : 1
      const inLength = fadeIn * scale
      const outLength = fadeOut * scale
      const shape = this.#context.createGain()
      const level = shape.gain
      level.setValueAtTime(inLength > 0 ? 0 : 1, when)
      if (inLength > 0) level.linearRampToValueAtTime(1, when + inLength)
      if (outLength > 0) {
        level.setValueAtTime(1, when + duration - outLength)
        level.linearRampToValueAtTime(0, when + duration)
      }
      source.connect(shape)
      tail = shape
    }
    tail.connect(destination)
    // Only `part` of the clip is played (a loop pass that begins inside it, or a seek). A start already in the past is
    // started now, at the point in the clip the clock has reached, rather than from its beginning late.
    const begin = Math.max(part.from, this.#context.currentTime - when)
    source.start(when + begin, offset + begin, Math.max(0, part.to - begin))
    this.#playing.add(source)
    source.onended = () => { this.#playing.delete(source); source.disconnect(); if (tail !== source) tail.disconnect() }
    return true
  }

  /** Stop everything this has started. */
  stopAll () {
    for (const source of this.#playing) {
      try { source.stop() } catch { /* never started, or already over */ }
      source.disconnect()
    }
    this.#playing.clear()
  }

  /** How many sources are playing or scheduled, for a caller that wants to know. */
  get active () { return this.#playing.size }
}
