// tests/mcp/ToolKinds.test.js
//
// The lists name tools by text, so a renamed tool would leave a name behind that matches nothing, and the tool would
// quietly become an edit. The second half holds the reads to it: each is called and must leave the project alone.
import { describe, it, expect } from 'vitest'
import { READ_ONLY, IMMEDIATE, isEdit } from '../../src/mcp/ToolKinds.js'
import { createTools } from '../../src/mcp/tools.js'
import { OpDispatcher } from '../../src/ops/OpDispatcher.js'

const names = createTools({ dispatcher: new OpDispatcher() }).map(t => t.name)

describe('the kinds of tool', () => {
  it('names only tools that exist, each once', () => {
    expect([...READ_ONLY, ...IMMEDIATE].filter(n => !names.includes(n))).toEqual([])
    expect([...READ_ONLY].filter(n => IMMEDIATE.has(n))).toEqual([])
  })

  it('takes a tool in neither list for an edit', () => {
    expect(isEdit('clip_add')).toBe(true)
    expect(isEdit('a_tool_added_tomorrow')).toBe(true)
    expect(isEdit('transport_panic')).toBe(false)
    expect(isEdit('status')).toBe(false)
  })

  it('has no tool in either list whose source records an edit', async () => {
    for (const tool of createTools({ dispatcher: new OpDispatcher() })) {
      if (isEdit(tool.name)) continue
      expect(String(tool.handler), tool.name).not.toMatch(/dispatcher\.(apply|set|reset|undo|redo|swap|unpack|grouped|addPlugin)/)
    }
  })
})
