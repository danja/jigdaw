// bin/screenshot.js
//
// Capture a window, or the whole screen, to .screenshots/ (ignored by git), for comparing
// Jiggy with a reference DAW. X11 only: it finds windows with xdotool and captures with
// ImageMagick's import. Prints the path of every file written.
//
//   node bin/screenshot.js reaper [label]      the main REAPER window
//   node bin/screenshot.js jiggy [label]       a Chrome window whose title contains Jiggy
//   node bin/screenshot.js --name <regex> [label]   every visible window whose title matches
//   node bin/screenshot.js --screen [label]    the whole screen

import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isMain } from './is-main.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const OUT_DIR = join(ROOT, '.screenshots')

export const TARGETS = Object.freeze({
  reaper: ' - REAPER v',
  jiggy: 'Jiggy'
})

const USAGE = 'usage: node bin/screenshot.js (reaper|jiggy|--name <regex>|--screen) [label]'

export function parseArgs (argv) {
  const [first, ...rest] = argv
  if (first === '--screen') return { screen: true, label: rest[0] ?? 'screen' }
  if (first === '--name') {
    if (!rest[0]) throw new Error(USAGE)
    return { pattern: rest[0], label: rest[1] ?? 'window' }
  }
  if (first in TARGETS) return { pattern: TARGETS[first], label: rest[0] ?? first }
  throw new Error(USAGE)
}

export function fileName (label, date, index) {
  const stamp = date.toISOString().replace(/[:.]/g, '-').replace(/Z$/, '')
  const safe = label.replace(/[^A-Za-z0-9_-]+/g, '-')
  return `${stamp}-${safe}${index === undefined ? '' : `-${index}`}.png`
}

function windowIds (pattern) {
  try {
    return execFileSync('xdotool', ['search', '--onlyvisible', '--name', pattern], { encoding: 'utf8' })
      .split('\n').filter(Boolean)
  } catch {
    // xdotool exits 1 when nothing matches
    return []
  }
}

export function capture ({ screen, pattern, label }, date = new Date()) {
  mkdirSync(OUT_DIR, { recursive: true })
  if (screen) {
    const file = join(OUT_DIR, fileName(label, date))
    execFileSync('import', ['-window', 'root', file])
    return [file]
  }
  const ids = windowIds(pattern)
  if (ids.length === 0) throw new Error(`no visible window title matches ${JSON.stringify(pattern)}`)
  return ids.map((id, i) => {
    const file = join(OUT_DIR, fileName(label, date, ids.length > 1 ? i + 1 : undefined))
    execFileSync('import', ['-window', id, file])
    return file
  })
}

if (isMain(import.meta.url)) {
  try {
    for (const file of capture(parseArgs(process.argv.slice(2)))) console.log(relative(process.cwd(), file))
  } catch (e) {
    console.error(e.message)
    process.exit(1)
  }
}
