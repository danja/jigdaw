// tests/bin/screenshot.test.js
import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileName, parseArgs, TARGETS } from '../../bin/screenshot.js'

describe('bin/screenshot.js', () => {
  it('names a known target, a pattern or the screen', () => {
    expect(parseArgs(['reaper'])).toEqual({ pattern: TARGETS.reaper, label: 'reaper' })
    expect(parseArgs(['jiggy', 'mixer'])).toEqual({ pattern: TARGETS.jiggy, label: 'mixer' })
    expect(parseArgs(['--name', 'FX: '])).toEqual({ pattern: 'FX: ', label: 'window' })
    expect(parseArgs(['--screen'])).toEqual({ screen: true, label: 'screen' })
  })

  it('refuses no target, an unknown one and a --name with no pattern', () => {
    expect(() => parseArgs([])).toThrow(/usage/)
    expect(() => parseArgs(['ableton'])).toThrow(/usage/)
    expect(() => parseArgs(['--name'])).toThrow(/usage/)
  })

  it('makes a sortable file name safe for any label', () => {
    const d = new Date('2026-12-19T10:20:30.456Z')
    expect(fileName('mixer view', d)).toBe('2026-12-19T10-20-30-456-mixer-view.png')
    expect(fileName('../x', d, 2)).toBe('2026-12-19T10-20-30-456--x-2.png')
  })

  it('exits non-zero with the usage line when run with no target', () => {
    const r = spawnSync('node', ['bin/screenshot.js'], { encoding: 'utf8' })
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/usage/)
  })

  it('writes into a folder .gitignore names', () => {
    expect(readFileSync('.gitignore', 'utf8').split('\n')).toContain('.screenshots/')
  })
})
