// tests/ui/ChatLog.test.js
//
// The conversation as the steps of a turn draw it. linkedom has no layout, so the scroller's sizes are given to it.
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { createChatLog } from '../../src/ui/ChatLog.js'

function chat () {
  const { document } = parseHTML('<!doctype html><body><div id="scroll"><div id="log"></div></div></body>')
  const frames = []
  const scroller = { scrollTop: 0, scrollHeight: 1000, clientHeight: 100 }
  const element = document.getElementById('log')
  const log = createChatLog(document, { element, scroller, schedule: draw => frames.push(draw) })
  return { log, element, scroller, frames, frame: () => frames.splice(0).forEach(draw => draw()), of: selector => element.querySelector(selector) }
}

describe('the conversation', () => {
  it('shows what the person said as they typed it, and a reply as Markdown, each said to be whose it is', () => {
    const { log, element, of } = chat()
    log.step({ role: 'user', content: 'make it *loud*' })
    log.step({ role: 'assistant', content: 'It is **loud**.' })
    expect(of('.user').textContent).toBe('You: make it *loud*')
    expect(of('.assistant .visually-hidden').textContent).toBe('Reply: ')
    expect(of('.assistant strong').textContent).toBe('loud')
    expect(element.children).toHaveLength(2)
  })

  it('draws a reply as it arrives, once a frame, and marks it busy until it is all there', () => {
    const { log, frames, frame, of, element } = chat()
    log.step({ role: 'assistant_delta', content: 'It is **lo' })
    log.step({ role: 'assistant_delta', content: 'ud**' })
    expect(frames).toHaveLength(1)
    expect(of('.assistant').getAttribute('aria-busy')).toBe('true')
    frame()
    expect(of('.md').innerHTML).toBe('<p>It is <strong>loud</strong></p>')
    log.step({ role: 'assistant_delta', content: ' now' })
    log.step({ role: 'assistant', content: 'It is **loud** now' })
    expect(of('.md').textContent).toBe('It is loud now')
    expect(of('.assistant').hasAttribute('aria-busy')).toBe(false)
    frame()
    expect(element.querySelectorAll('.assistant')).toHaveLength(1)
    expect(of('.md').textContent).toBe('It is loud now')
  })

  it('keeps the reply as the server gave it whole, whatever frame was still waiting', () => {
    const { log, frame, of } = chat()
    log.step({ role: 'assistant_delta', content: 'half' })
    log.step({ role: 'assistant', content: 'the whole' })
    frame()
    expect(of('.md').textContent).toBe('the whole')
  })

  it('folds a tool call to a line that says what it was about, with all of it inside', () => {
    const { log, of } = chat()
    log.step({ role: 'tool_call', name: 'track_add', arguments: { label: 'Bass', deep: { a: 1 }, long: 'x'.repeat(80) } })
    expect(of('details').hasAttribute('open')).toBe(false)
    expect(of('.chat-call-state').textContent).toBe('Running')
    expect(of('.chat-call-about').textContent).toBe(`label: Bass, long: ${'x'.repeat(39)}…`)
    log.callState('Waiting for you')
    expect(of('.chat-call-state').textContent).toBe('Waiting for you')
    log.step({ role: 'tool_result', name: 'track_add', result: { ok: true, trackId: 't1' } })
    expect(of('.chat-call-state').textContent).toBe('Done')
    expect(of('details').className).toBe('chat-call done')
    expect(of('details').textContent).toContain('"a": 1')
    expect(of('details').textContent).toContain('"trackId": "t1"')
  })

  it('says on the line itself why a call was refused', () => {
    const { log, of } = chat()
    log.step({ role: 'tool_call', name: 'track_remove', arguments: { trackId: 't9' } })
    log.step({ role: 'tool_result', name: 'track_remove', result: { ok: false, error: 'no such track' } })
    expect(of('summary').textContent).toBe('Not donetrack_removeno such track')
    expect(of('details').className).toBe('chat-call failed')
  })

  it('leaves nothing looking as if it were still going when a turn is cut short', () => {
    const { log, of, frame } = chat()
    log.step({ role: 'assistant_delta', content: 'half a' })
    log.settle()
    frame()
    expect(of('.assistant').hasAttribute('aria-busy')).toBe(false)
    expect(of('.md').textContent).toBe('half a')
    log.step({ role: 'tool_call', name: 'status', arguments: {} })
    log.settle()
    expect(of('.chat-call-state').textContent).toBe('Stopped')
  })

  it('says so when the model answers with nothing', () => {
    const { log, of } = chat()
    log.step({ role: 'assistant', content: '' })
    expect(of('.chat-notice').textContent).toBe('The model sent an empty reply.')
    expect(of('.assistant')).toBe(null)
  })

  it('stays at the end while the person is there, leaves them alone when they have scrolled back, and shows what they send', () => {
    const { log, scroller } = chat()
    scroller.scrollTop = 890
    log.notice('one')
    expect(scroller.scrollTop).toBe(1000)
    scroller.scrollTop = 300
    log.notice('two')
    expect(scroller.scrollTop).toBe(300)
    log.step({ role: 'user', content: 'hi' })
    expect(scroller.scrollTop).toBe(1000)
  })

  it('is empty at the start and after it is cleared, and a frame that was waiting draws nothing', () => {
    const { log, element, frame } = chat()
    expect(log.empty).toBe(true)
    log.step({ role: 'assistant_delta', content: 'x' })
    expect(log.empty).toBe(false)
    log.clear()
    frame()
    expect(log.empty).toBe(true)
    expect(element.textContent).toBe('')
  })
})
