// src/host/Flac.js
//
// Encode rendered audio as FLAC (RFC 9639): the same samples as a WAV of that bit depth, in fewer bytes. Nothing is lost and nothing is
// installed, since it is arithmetic on whole numbers.
//
// Each block of 4096 frames is predicted from the samples just before, and what is written is how far out the prediction was, in a Rice code,
// which is short for small numbers. Two channels are written as they are or as their middle and difference, whichever is shorter.
import { md5 } from './Md5.js'
import { rounding } from './Wav.js'

const BLOCK = 4096
const MOST_ORDER = 12
// Bits of a predictor's coefficients, and the most that they can be shifted back by.
const PRECISION = 14
const MOST_SHIFT = 15
const MOST_PARTITION_ORDER = 6
const RATES = { 88200: 1, 176400: 2, 192000: 3, 8000: 4, 16000: 5, 22050: 6, 24000: 7, 32000: 8, 44100: 9, 48000: 10, 96000: 11 }
const DEPTHS = { 16: 4, 24: 6 }
const FIXED = [[], [1], [2, -1], [3, -3, 1], [4, -6, 4, -1]]
// Blocks between two pauses: some hundredths of a second of work.
const STRETCH = 16
// Channel assignments past the plain ones: which two are written, as indexes of left, right, middle, side.
const STEREO = [{ code: 1, pair: [0, 1] }, { code: 8, pair: [0, 3] }, { code: 9, pair: [3, 1] }, { code: 10, pair: [2, 3] }]

const crcTable = (bits, polynomial) => Uint16Array.from({ length: 256 }, (_, n) => {
  let crc = n << (bits - 8)
  for (let k = 0; k < 8; k++) crc = crc & (1 << (bits - 1)) ? (crc << 1) ^ polynomial : crc << 1
  return crc & ((1 << bits) - 1)
})
const CRC8 = crcTable(8, 0x07)
const CRC16 = crcTable(16, 0x8005)

/** Bits, highest first, into a buffer that is known to be large enough. */
function bitWriter (size) {
  const bytes = new Uint8Array(size)
  let at = 0
  let kept = 0
  let count = 0
  function put (value, bits) {
    // What is kept is under 8 bits, so 24 more fit in a whole number.
    if (bits > 24) { put(Math.floor(value / 2 ** 24) & (2 ** (bits - 24) - 1), bits - 24); bits = 24 }
    kept = kept << bits | (value & (2 ** bits - 1))
    count += bits
    while (count >= 8) { count -= 8; bytes[at++] = kept >>> count }
    kept &= (1 << count) - 1
  }
  return {
    put,
    zeros (n) { for (; n > 24; n -= 24) put(0, 24); put(0, n) },
    fill () { if (count > 0) put(0, 8 - count) },
    restart () { at = 0 },
    written: () => bytes.subarray(0, at)
  }
}

const WINDOWS = new Map()
/** Flat in the middle and a cosine at each end, which is what predicts sound best here. */
function windowOf (length) {
  if (!WINDOWS.has(length)) {
    const edge = length / 4
    WINDOWS.set(length, Float64Array.from({ length }, (_, i) => {
      const near = Math.min(i, length - 1 - i)
      return near >= edge ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * (near + 0.5) / edge)
    }))
  }
  return WINDOWS.get(length)
}

const shaped = new Float64Array(BLOCK)

/** The predictor of the best order for these samples, as `{ coefficients, shift }` in whole numbers, or null where there is none. */
function predictorOf (samples, bits) {
  const n = samples.length
  const most = Math.min(MOST_ORDER, n - 1)
  if (most < 1) return null
  const window = windowOf(n)
  for (let i = 0; i < n; i++) shaped[i] = samples[i] * window[i]
  const correlation = new Float64Array(most + 1)
  for (let lag = 0; lag <= most; lag++) {
    let sum = 0
    for (let i = lag; i < n; i++) sum += shaped[i] * shaped[i - lag]
    correlation[lag] = sum
  }
  // Levinson and Durbin's recursion: the predictor of each order from the one before, and the error it leaves.
  let predictor = []
  let error = correlation[0]
  let best = null
  for (let order = 1; order <= most && error > 0; order++) {
    let reflection = correlation[order]
    for (let j = 0; j < order - 1; j++) reflection -= predictor[j] * correlation[order - 1 - j]
    reflection /= error
    predictor = [...predictor.map((c, j) => c - reflection * predictor[order - 2 - j]), reflection]
    error *= 1 - reflection * reflection
    const cost = Math.max(0, 0.5 * Math.log2(Math.max(error, 0) / n)) * (n - order) + order * (bits + PRECISION)
    if (Number.isFinite(cost) && (best === null || cost < best.cost)) best = { cost, predictor }
  }
  if (best === null) return null
  const largest = Math.max(...best.predictor.map(Math.abs))
  const limit = 2 ** (PRECISION - 1)
  const shift = Math.min(MOST_SHIFT, PRECISION - 2 - Math.floor(Math.log2(largest)))
  if (!(shift >= 0)) return null
  // What rounding takes from one coefficient is given to the next.
  let owed = 0
  const coefficients = best.predictor.map(c => {
    owed += c * 2 ** shift
    const whole = Math.max(-limit, Math.min(limit - 1, Math.round(owed)))
    owed -= whole
    return whole
  })
  return { coefficients, shift }
}

/** How far each sample is from its prediction, or null if one is too far for the format. */
function residualOf (samples, coefficients, shift) {
  const order = coefficients.length
  const n = samples.length
  const residual = new Int32Array(n - order)
  const scale = 2 ** -shift
  for (let i = order; i < n; i++) {
    let sum = 0
    for (let j = 0; j < order; j++) sum += coefficients[j] * samples[i - 1 - j]
    const away = samples[i] - Math.floor(sum * scale)
    if (away >= 0x3fffffff || away <= -0x3fffffff) return null
    residual[i - order] = away
  }
  return residual
}

/** Signed numbers as unsigned ones, small for small: 0, -1, 1, -2, 2. */
const folded = residual => residual.map(r => r >= 0 ? 2 * r : -2 * r - 1)

/** The bits that `count` numbers adding up to `sum` take at most, and the length of the plain part of each that makes it least. */
function rice (sum, count) {
  let parameter = 0
  while (parameter < 30 && count * 2 ** (parameter + 1) < sum) parameter++
  const cost = k => count * (k + 1) + sum / 2 ** k
  while (parameter > 0 && cost(parameter - 1) < cost(parameter)) parameter--
  return { parameter, cost: cost(parameter) }
}

/** The residual as Rice codes, cut into 2 ** `partitionOrder` parts that each have their own parameter. `cost` is in bits and not under what it takes. */
function coded (residual, order, blockLength) {
  const values = folded(residual)
  let most = 0
  while (most < MOST_PARTITION_ORDER && blockLength % 2 ** (most + 1) === 0 && blockLength / 2 ** (most + 1) > order) most++
  const part = blockLength / 2 ** most
  let sums = new Float64Array(2 ** most)
  for (let i = 0; i < values.length; i++) sums[Math.floor((i + order) / part)] += values[i]
  let best = null
  for (let partitionOrder = most; ; partitionOrder--) {
    const length = blockLength / 2 ** partitionOrder
    const parts = Array.from(sums, (sum, i) => rice(sum, i === 0 ? length - order : length))
    const cost = parts.reduce((total, p) => total + p.cost + 5, 6)
    if (best === null || cost < best.cost) best = { values, partitionOrder, parameters: parts.map(p => p.parameter), cost }
    if (partitionOrder === 0) return best
    const whole = new Float64Array(sums.length / 2)
    for (let i = 0; i < whole.length; i++) whole[i] = sums[2 * i] + sums[2 * i + 1]
    sums = whole
  }
}

/** The shortest way found to write one channel of a block. */
function subframeOf (samples, bits) {
  const n = samples.length
  if (samples.every(s => s === samples[0])) return { kind: 'constant', samples, bits, cost: 8 + bits }
  let best = { kind: 'verbatim', samples, bits, cost: 8 + n * bits }
  const consider = (kind, coefficients, shift, extra) => {
    const order = coefficients.length
    const residual = residualOf(samples, coefficients, shift)
    if (residual === null) return
    const code = coded(residual, order, n)
    const cost = 8 + order * bits + extra + code.cost
    if (cost < best.cost) best = { kind, samples, bits, coefficients, shift, code, cost }
  }
  const predictor = predictorOf(samples, bits)
  if (predictor) consider('predicted', predictor.coefficients, predictor.shift, 9 + PRECISION * predictor.coefficients.length)
  // Of the ready-made predictors, the one that leaves least, which saying only its number makes cheap.
  const left = FIXED.map(() => 0)
  for (let i = 4; i < n; i++) {
    const a = samples[i]; const b = samples[i - 1]; const c = samples[i - 2]; const d = samples[i - 3]; const e = samples[i - 4]
    left[0] += Math.abs(a); left[1] += Math.abs(a - b); left[2] += Math.abs(a - 2 * b + c)
    left[3] += Math.abs(a - 3 * b + 3 * c - d); left[4] += Math.abs(a - 4 * b + 6 * c - 4 * d + e)
  }
  consider('fixed', FIXED[n > 4 ? left.indexOf(Math.min(...left)) : 0], 0, 0)
  return best
}

function writeSubframe (out, { kind, samples, bits, coefficients, shift, code }) {
  const order = coefficients?.length ?? 0
  out.put({ constant: 0, verbatim: 1, fixed: 8 + order, predicted: 31 + order }[kind] << 1, 8)
  if (kind === 'constant') { out.put(samples[0], bits); return }
  if (kind === 'verbatim') { for (const sample of samples) out.put(sample, bits); return }
  for (let i = 0; i < order; i++) out.put(samples[i], bits)
  if (kind === 'predicted') {
    out.put(PRECISION - 1, 4)
    out.put(shift, 5)
    for (const c of coefficients) out.put(c, PRECISION)
  }
  // Parameters of up to 14 fit in 4 bits, and otherwise all of them take 5.
  const { values, partitionOrder, parameters } = code
  const wide = parameters.some(p => p > 14)
  out.put(wide ? 1 : 0, 2)
  out.put(partitionOrder, 4)
  const length = samples.length / 2 ** partitionOrder
  let at = 0
  parameters.forEach((parameter, i) => {
    out.put(parameter, wide ? 5 : 4)
    for (const end = (i + 1) * length - order; at < end; at++) {
      const value = values[at]
      out.zeros(value >>> parameter)
      out.put(1, 1)
      out.put(value, parameter)
    }
  })
}

/** A block's number in as many bytes as it needs, as UTF-8 writes a character. */
function putNumber (out, number) {
  if (number < 0x80) { out.put(number, 8); return }
  let more = 1
  while (number >= 2 ** (6 + 5 * more)) more++
  out.put((0xff << (7 - more) & 0xff) | Math.floor(number / 2 ** (6 * more)), 8)
  for (let i = more - 1; i >= 0; i--) out.put(0x80 | (Math.floor(number / 2 ** (6 * i)) & 0x3f), 8)
}

function writeFrame (out, { number, length, sampleRate, bits, assignment, subframes }) {
  out.restart()
  out.put(0xfff8, 16)
  out.put(length === BLOCK ? 12 : 7, 4)
  // A rate with no code of its own is read from the start of the file.
  out.put(RATES[sampleRate] ?? 0, 4)
  out.put(assignment, 4)
  out.put(DEPTHS[bits] << 1, 4)
  putNumber(out, number)
  if (length !== BLOCK) out.put(length - 1, 16)
  out.put(out.written().reduce((crc, byte) => CRC8[crc ^ byte], 0), 8)
  for (const subframe of subframes) writeSubframe(out, subframe)
  out.fill()
  out.put(out.written().reduce((crc, byte) => (crc << 8 & 0xffff) ^ CRC16[crc >> 8 ^ byte], 0), 16)
  return out.written().slice()
}

/** Let the page do what waits. A message and not a timer, which a browser holds back in a page out of sight. */
const pause = () => new Promise(resolve => {
  const { port1, port2 } = new MessageChannel()
  port1.onmessage = () => { port1.close(); resolve() }
  port2.postMessage(null)
})

/**
 * Encode one or two channels of the same length (Float32Array, -1..1) as a FLAC file of 16 or 24 bits, returned as a Uint8Array. The samples
 * are rounded as `encodeWav` rounds them, so the two files hold the same sound. It takes a second or so for each minute at worst, so it stops
 * now and then for the page to go on, and for good when `signal` says so.
 */
export async function encodeFlac (channels, sampleRate, { bits = 16, dither = false, signal } = {}) {
  if (channels.length !== 1 && channels.length !== 2) throw new Error(`encodeFlac writes one or two channels: ${channels.length}`)
  const frames = channels[0].length
  if (channels.some(c => c.length !== frames)) throw new Error('every channel must be the same length')
  const round = rounding({ bits, dither })
  const width = bits / 8
  const digest = md5()
  const out = bitWriter(64 + channels.length * (BLOCK * (width + 1) + 64))
  const pieces = []
  let shortest = Infinity
  let longest = 0
  for (let start = 0; start < frames; start += BLOCK) {
    if (start > 0 && start / BLOCK % STRETCH === 0) await pause()
    signal?.throwIfAborted()
    const length = Math.min(BLOCK, frames - start)
    const whole = channels.map(() => new Int32Array(length))
    const plain = new Uint8Array(length * channels.length * width)
    for (let i = 0, at = 0; i < length; i++) {
      for (let c = 0; c < channels.length; c++) {
        const sample = whole[c][i] = round(channels[c][start + i])
        for (let b = 0; b < width; b++) plain[at++] = sample >> 8 * b
      }
    }
    digest.update(plain)
    let assignment = 0
    let subframes
    if (channels.length === 1) subframes = [subframeOf(whole[0], bits)]
    else {
      const [left, right] = whole
      // The middle drops half a step, which the difference being odd gives back.
      const ways = [subframeOf(left, bits), subframeOf(right, bits), subframeOf(left.map((l, i) => l + right[i] >> 1), bits), subframeOf(left.map((l, i) => l - right[i]), bits + 1)]
      const cost = ({ pair: [a, b] }) => ways[a].cost + ways[b].cost
      const best = STEREO.reduce((a, b) => cost(b) < cost(a) ? b : a)
      assignment = best.code
      subframes = best.pair.map(i => ways[i])
    }
    const piece = writeFrame(out, { number: start / BLOCK, length, sampleRate, bits, assignment, subframes })
    shortest = Math.min(shortest, piece.length)
    longest = Math.max(longest, piece.length)
    pieces.push(piece)
  }

  const head = bitWriter(42)
  head.put(0x664c6143, 32) // fLaC
  head.put(0x80, 8) // The one block of facts, and the last.
  head.put(34, 24)
  head.put(BLOCK, 16)
  head.put(BLOCK, 16)
  head.put(frames === 0 ? 0 : shortest, 24)
  head.put(longest, 24)
  head.put(sampleRate, 20)
  head.put(channels.length - 1, 3)
  head.put(bits - 1, 5)
  head.put(Math.floor(frames / 2 ** 32), 4)
  head.put(frames, 32)
  for (const byte of digest.digest()) head.put(byte, 8)
  const file = new Uint8Array(42 + pieces.reduce((sum, p) => sum + p.length, 0))
  file.set(head.written())
  let at = 42
  for (const piece of pieces) { file.set(piece, at); at += piece.length }
  return file
}
