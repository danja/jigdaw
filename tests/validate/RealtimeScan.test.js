// tests/validate/RealtimeScan.test.js
import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { allocatingLines } from '../../src/validate/RealtimeScan.js'

const root = resolve(import.meta.dirname, '../..')
const processor = body => `class P extends AudioWorkletProcessor {\n  process (inputs, outputs, parameters) {\n${body}\n    return true\n  }\n\n  helper (x) {\n    const made = [x]\n    return made\n  }\n}\n`
const texts = source => allocatingLines(source).map(h => h.text)

describe('the real-time scan', () => {
  it('flags the pattern that was copied into 23 processors', () => {
    expect(texts(processor('    for (const [name, index] of Object.entries(PARAM_INDEX)) {}')))
      .toEqual(['for (const [name, index] of Object.entries(PARAM_INDEX)) {}'])
  })

  it('flags each construct that allocates on sight', () => {
    for (const line of ['const a = []', 'const o = { a: 1 }', 'const o = {', 'f(x => x)', 'g(...rest)',
      'const s = `x`', 'JSON.stringify(x)', 'new Float32Array(4)', 'Uint8Array.of(1, 2)', 'xs.map(f)']) {
      // An opening brace is closed on the next line, as it would be in real code.
      const body = line.endsWith('{') ? `    ${line}\n    }` : `    ${line}`
      expect(texts(processor(body)), line).toEqual([line])
    }
  })

  it('follows the methods process() calls, and only those', () => {
    expect(texts(processor('    this.helper(1)'))).toEqual(['const made = [x]'])
    expect(texts(processor('    const y = 1'))).toEqual([])
  })

  it('ignores what is only in a comment', () => {
    expect(texts(processor('    // const a = []'))).toEqual([])
  })

  it('says when there is no process() to read', () => {
    expect(allocatingLines('class P {}')).toBeNull()
  })

  it('runs as a command that fails naming the line', () => {
    const dir = mkdtempSync(join(tmpdir(), 'realtime-'))
    try {
      writeFileSync(join(dir, 'bad-processor.js'), processor('    const a = []'))
      let output = ''
      let status = 0
      try {
        execFileSync('node', [join(root, 'bin/check-realtime.js'), dir], { encoding: 'utf8' })
      } catch (error) {
        status = error.status
        output = error.stdout
      }
      expect(status).toBe(1)
      expect(output).toMatch(/bad-processor\.js:\d+ in process\(\): const a = \[\]/)
      writeFileSync(join(dir, 'bad-processor.js'), processor('    const y = 1'))
      expect(execFileSync('node', [join(root, 'bin/check-realtime.js'), dir], { encoding: 'utf8' })).toMatch(/^ok /)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
