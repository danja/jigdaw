// tests/host/Flac.test.js
//
// What is asked of a FLAC file is that it holds the samples of the WAV of the same mix, and is smaller. bin/check-export.js has Chrome read one.
import { describe, it, expect } from 'vitest'
import { encodeFlac } from '../../src/host/Flac.js'
import { encodeWav } from '../../src/host/Wav.js'
import { readFlac } from '../../src/testing/FlacReader.js'

const N = 4096 * 2 + 777
const make = (f, length = N) => Float32Array.from({ length }, (_, i) => f(i))
function random () {
  let seed = 7
  return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return 2 * seed / 0x7fffffff - 1 }
}
const noise = level => { const next = random(); return make(() => level * next()) }
const tone = (hz, level = 0.5) => make(i => level * Math.sin(2 * Math.PI * hz * i / 48000))
/** Two sounds at once and a little noise, which is nearer to music than a sine. */
const chord = (a, b) => { const next = random(); return make(i => 0.3 * Math.sin(i * a) + 0.2 * Math.sin(i * b) + 0.001 * next()) }

/** The whole numbers in a WAV, by channel. */
function samplesOf (wav, count, bits) {
  const data = Buffer.from(wav.buffer, 44)
  const width = bits / 8
  return Array.from({ length: count }, (_, c) => Array.from({ length: Math.floor(data.length / (width * count)) }, (_, i) => data.readIntLE((i * count + c) * width, width)))
}

async function same (channels, options = {}, rate = 48000) {
  const flac = await encodeFlac(channels, rate, options)
  const read = readFlac(flac)
  const bits = options.bits ?? 16
  const wav = encodeWav(channels, rate, options)
  expect([read.sampleRate, read.bits, read.frames]).toEqual([rate, bits, channels[0].length])
  expect(read.channels).toEqual(samplesOf(wav, channels.length, bits))
  return { ...read, ratio: flac.length / wav.length }
}

describe('encodeFlac', () => {
  it.each([{ bits: 16 }, { bits: 24 }, { bits: 16, dither: true }])('holds the samples of the WAV in fewer bytes: %o', async options => {
    const { ratio, kinds } = await same([chord(0.03, 0.09), chord(0.03, 0.05)], options)
    expect(ratio).toBeLessThan(0.7)
    expect(kinds.predicted).toBeGreaterThan(0)
  })

  it('writes each way of putting two channels together, and gives both back', async () => {
    const loud = noise(0.5)
    const quiet = make((next => () => 0.001 * next())(random()))
    const hum = tone(300)
    const rough = make(i => quiet[(i * 7) % N])
    const written = async channels => Object.keys((await same(channels)).kinds).find(k => k.startsWith('stereo'))
    // The left or the right with the difference, whichever is smaller, and the middle with it where both have the same noise on a tone.
    expect(await written([loud, loud.map((x, i) => x + quiet[i])])).toBe('stereo 8')
    expect(await written([loud, loud.map(x => x * 0.95)])).toBe('stereo 9')
    expect(await written([hum.map((x, i) => x + quiet[i]), hum.map((x, i) => x + rough[i])])).toBe('stereo 10')
    const apart = await same([tone(300), noise(0.2)])
    expect(Object.keys(apart.kinds).some(k => k.startsWith('stereo'))).toBe(false)
  })

  it.each([16, 24])('is never much larger than the WAV, even of noise at full scale, at %i bits', async bits => {
    const { ratio, kinds } = await same([noise(1), noise(1).reverse()], { bits })
    expect(ratio).toBeLessThan(1.01)
    expect(kinds.verbatim).toBeGreaterThan(0)
  })

  it('holds the widest difference there is between two channels, and cuts peaks off as the WAV does', async () => {
    for (const bits of [16, 24]) {
      await same([make(i => i % 2 ? 1 : -1), make(i => i % 2 ? -1 : 1)], { bits })
      await same([make(i => 3 * Math.sin(i / 9)), make(i => -3 * Math.sin(i / 9))], { bits })
    }
  })

  it('takes a few bytes for silence, and holds a click in it', async () => {
    const { ratio, kinds } = await same([make(() => 0), make(() => 0)])
    expect(ratio).toBeLessThan(0.01)
    expect(kinds.constant).toBe(6)
    await same([make(i => i === 5000 ? 1 : 0)], { bits: 24 })
  })

  it.each([0, 1, 2, 4, 5, 13, 4095, 4096, 4097])('holds a file of %i samples', async length => {
    await same([make(i => Math.sin(i / 5) / 2, length)])
    await same([make(i => Math.sin(i / 5) / 2, length), make(i => Math.cos(i / 5) / 2, length)], { bits: 24 })
  })

  it('counts its blocks past the first 128, where the number takes two bytes', async () => {
    await same([make(() => 0.25, 4096 * 195)])
  })

  it('holds noise of every size, whatever length of code suits it', async () => {
    // Half as loud again and again, so that every parameter is the largest of a block once, with the one that 4 bits keep for something else.
    for (let level = 1; level > 2 ** -23; level /= 2) await same([noise(level).subarray(0, 4096)], { bits: 24 })
  })

  it('says a rate that has no code of its own', async () => { await same([tone(300)], {}, 12345) })

  it('refuses what it cannot write', async () => {
    await expect(encodeFlac([tone(1)], 48000, { bits: 32 })).rejects.toThrow(/16 or 24 bits: 32/)
    await expect(encodeFlac([], 48000)).rejects.toThrow(/one or two channels: 0/)
    await expect(encodeFlac([tone(1), new Float32Array(4)], 48000)).rejects.toThrow(/same length/)
  })

  it('lets the page go on while it works, and stops when it is cancelled', async () => {
    const long = [make(i => Math.sin(i / 20) / 2, 4096 * 60)]
    const controller = new AbortController()
    let turns = 0
    let done = false
    const count = () => { turns++; if (!done) setImmediate(count) }
    setImmediate(count)
    await encodeFlac(long, 48000)
    done = true
    expect(turns).toBeGreaterThan(1)
    const stopped = encodeFlac(long, 48000, { signal: controller.signal })
    controller.abort()
    await expect(stopped).rejects.toThrow(/abort/i)
  })
})
