// tests/web/PageStandIns.test.js
//
// The simple page and the reel page share the studio's modules and give them a stand-in for the parts of the studio page they do
// not have. A stand-in that lacks a method the shared code calls fails only when a person does the thing that calls it: opening a
// tune on the simple page threw "ctx.align?.fromSession is not a function" for as long as Sessions.js called it, since `?.` guards
// a missing object and not a missing method. Then "ctx.editors.endOpening is not a function" did the same, with a test here that read
// the `align` stand-in alone. So this reads every module a page shares, and every call in it.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const read = path => readFileSync(resolve(root, path), 'utf8')

const returned = source => {
  const body = source.match(/\n  return \{ ([^}]*) \}\n\}\s*$/)[1]
  return body.split(',').map(name => name.trim()).filter(Boolean).sort()
}

// Runtime.js makes the agent surface only for a page with a catalogue, and neither of these pages has one.
const AGENT_SURFACE = /\n    if \(ctx\.browser\) \{\n[\s\S]*?\n    \}/
const shared = path => read(path).replace(AGENT_SURFACE, '')

/** The app modules `page` loads and uses, by itself and through one another. */
function modulesOf (page) {
  const found = new Set()
  const visit = (text, folder) => {
    for (const [, names, name] of text.matchAll(/^import \{ ([^}]+) \} from '(\.\/[\w/]+\.js)'/gm)) {
      const path = `${folder}${name.slice(1)}`
      const used = names.split(', ').some(n => text.match(new RegExp(`\\b${n}\\b`, 'g')).length > 1)
      if (path.startsWith('web/app/') && used && !found.has(path)) { found.add(path); visit(shared(path), 'web/app') }
    }
  }
  visit(read(page), 'web')
  return [...found]
}

/** What shared code calls on parts of the context that `page` has not got: `part.method`, for a part it stands in for or leaves out. */
function lacking (page, extra = '') {
  const text = read(page)
  const literal = text.match(/\nconst ctx = \{\n([\s\S]*?)\n\}\n/)[1]
  const made = new Set([...text.matchAll(/\bctx\.(\w+) = /g)].map(m => m[1]))
  const wanted = new Set()
  for (const code of [...modulesOf(page).map(shared), extra]) {
    // Runtime.js fills in the ones that start as null, and gives them the real thing.
    for (const [, part] of code.matchAll(/\bctx\.(\w+) = /g)) made.add(part)
    for (const [, part, maybe, method] of code.matchAll(/\bctx\.(\w+)(\??)\.(\w+)\(/g)) wanted.add(`${part}${maybe}.${method}`)
  }
  return [...wanted].filter(call => {
    const [, part, maybe, method] = call.match(/^(\w+)(\??)\.(\w+)$/)
    if (made.has(part) || ['document', 'window'].includes(part)) return false
    const at = literal.match(new RegExp(`(?:^|\\n)  ${part}: \\{([\\s\\S]*?)(?: \\},?(?:\\n|$)|\\n  \\})`))
    // `?.` is enough for a part that is not there at all, and not for one that lacks the method.
    if (!at) return !maybe
    return !new RegExp(`\\b${method}(?: \\(|:)`).test(at[1])
  })
}

describe('the pages that share the studio\'s modules', () => {
  for (const page of ['web/simple.js', 'web/reel.js']) {
    it(`${page} has every method they call`, () => {
      expect(modulesOf(page)).toContain('web/app/Sessions.js')
      expect(read('web/app/Runtime.js')).toMatch(AGENT_SURFACE)
      expect(read(page)).not.toMatch(/\bbrowser: |ctx\.browser = /)
      expect(lacking(page)).toEqual([])
    })
    it(`${page} would be found out if it had not`, () => {
      expect(lacking(page, 'ctx.editors.somethingNew(); ctx.rack?.somethingElse(); ctx.nowhere.go(); ctx.nowhere?.go()')).toEqual(['editors.somethingNew', 'rack?.somethingElse', 'nowhere.go'])
    })
  }
})

describe('the pages that stand in for the studio\'s align setting', () => {
  const real = returned(read('web/app/Align.js'))

  it('found the real methods, so the rest is not vacuous', () => {
    expect(real).toEqual(['fromSession', 'mount', 'preferred', 'sync'])
  })

  for (const page of ['web/simple.js', 'web/reel.js']) {
    it(`${page} has every one the shared code calls, the ones that need a checkbox aside`, () => {
      const stand = read(page).match(/\n  align: \{([\s\S]*?)\n  \},/)[1]
      const names = [...stand.matchAll(/^    (\w+)(?: \(|:)/gm)].map(m => m[1]).sort()
      // mount wires the studio page's checkbox, and neither page has one.
      expect(names).toEqual(real.filter(name => name !== 'mount'))
    })
  }

  it('is called by what opens a session, which is why the stand-ins need it', () => {
    expect(read('web/app/Sessions.js')).toMatch(/ctx\.align\?\.fromSession\(\)/)
  })
})
