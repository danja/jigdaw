// tests/bin/jiggy-shot.test.js
import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { parseArgs } from '../../bin/jiggy-shot.js'

describe('bin/jiggy-shot.js', () => {
  it('defaults to a desktop-sized page labelled jiggy', () => {
    expect(parseArgs([])).toEqual({ width: 1920, height: 1008, label: 'jiggy' })
  })

  it('takes a preset, a tab, a size, a script and a label', () => {
    expect(parseArgs(['--preset', 'Glass Hours', '--tab', 'Mixer', '--width', '390', '--eval', 'x()', 'phone']))
      .toEqual({ preset: 'Glass Hours', tab: 'Mixer', width: 390, height: 1008, eval: 'x()', label: 'phone' })
  })

  it('refuses an unknown flag, a flag with no value and a size that is not pixels', () => {
    expect(() => parseArgs(['--zoom', '2'])).toThrow(/usage/)
    expect(() => parseArgs(['--tab'])).toThrow(/usage/)
    expect(() => parseArgs(['--width', 'wide'])).toThrow(/whole number/)
    expect(() => parseArgs(['--height', '10'])).toThrow(/at least 200/)
  })

  it('exits 1 with the usage line on a bad flag, before starting anything', () => {
    const r = spawnSync('node', ['bin/jiggy-shot.js', '--nope'], { encoding: 'utf8' })
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/usage/)
  })
})
