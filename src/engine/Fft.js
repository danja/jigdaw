// src/engine/Fft.js

/** An in-place FFT of `re` and `im`, whose length is a power of two. */
export function fft (re, im) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]] }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const step = -2 * Math.PI / size
    for (let k = 0; k < size / 2; k++) {
      const c = Math.cos(step * k); const s = Math.sin(step * k)
      for (let i = k; i < n; i += size) {
        const j = i + size / 2
        const x = re[j] * c - im[j] * s; const y = re[j] * s + im[j] * c
        re[j] = re[i] - x; im[j] = im[i] - y
        re[i] += x; im[i] += y
      }
    }
  }
}
