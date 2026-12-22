// tests/mcp/ActorName.test.js
import { describe, it, expect } from 'vitest'
import { chosenName, introducedName, returnedName, PERSON, CHAT, BROWSER_AGENT } from '../../src/mcp/ActorName.js'

describe('a name a person chose', () => {
  it('is kept as it was typed', () => {
    for (const name of ['drums', 'Mix_2', 'claude.bass']) expect(chosenName(name)).toBe(name)
  })

  it('is refused, not altered, when it cannot be used', () => {
    for (const name of ['', ' drums', 'two words', 'a\r\nb', 'é', 'x'.repeat(41), null]) expect(() => chosenName(name), String(name)).toThrow(/agent name is/)
  })

  it('cannot be the person, in any case, or another name Jiggy uses', () => {
    for (const name of [PERSON, 'Person', CHAT, BROWSER_AGENT]) expect(() => chosenName(name), name).toThrow(/taken by Jiggy/)
  })
})

describe('a client\'s own introduction', () => {
  it('becomes a name fit for a header, told apart by its suffix', () => {
    expect(introducedName('claude-code', '3f2a')).toBe('claude-code-3f2a')
    expect(introducedName('Some Client (beta)\r\nX: y', '3f2a')).toMatch(/^[A-Za-z0-9._-]+-3f2a$/)
    expect(introducedName(undefined, '3f2a')).toBe('agent-3f2a')
    expect(introducedName('x'.repeat(90), '3f2a')).toHaveLength(40)
  })

  it('is recognised when it comes back, and nothing else is', () => {
    expect(returnedName(introducedName('person', '3f2a'))).toBe('person-3f2a')
    for (const text of [undefined, '', PERSON, 'PERSON', 'a b', 'x'.repeat(41)]) expect(returnedName(text), String(text)).toBeNull()
  })
})
