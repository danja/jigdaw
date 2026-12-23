// tests/ui/Markdown.test.js
//
// A reply is written by a model that may have read anything, so half of this is what must not come out of it.
import { describe, it, expect } from 'vitest'
import { parseHTML } from 'linkedom'
import { createMarkdown } from '../../src/ui/Markdown.js'

function draw (text) {
  const { document } = parseHTML('<!doctype html><body></body>')
  const view = createMarkdown(document).view()
  document.body.append(view.element)
  view.update(text)
  return view
}
const html = text => draw(text).element.innerHTML

describe('Markdown in a reply', () => {
  it('draws the marks a model uses', () => {
    expect(html('**Bold**, *soft*, ~~gone~~ and `code <b>`')).toBe('<p><strong>Bold</strong>, <em>soft</em>, <del>gone</del> and <code>code &lt;b&gt;</code></p>')
    expect(html('one\ntwo')).toBe('<p>one<br>two</p>')
    expect(html('> said\n\n---')).toBe('<blockquote><p>said</p></blockquote><hr>')
    expect(html('```js\na < b\n```')).toBe('<pre><code>a &lt; b</code></pre>')
  })

  it('puts a reply\'s headings under the heading of the panel', () => {
    expect(html('# One\n\n###### Six')).toBe('<h3>One</h3><h6>Six</h6>')
  })

  it('draws lists, inside one another, from the number they start at and with their boxes', () => {
    expect(html('3. a\n4. b\n   - c')).toBe('<ol start="3"><li>a</li><li>b<ul><li>c</li></ul></li></ol>')
    expect(html('1. a')).toBe('<ol><li>a</li></ol>')
    const { element } = draw('- [x] kept\n- [ ] not yet')
    expect([...element.querySelectorAll('[role=img]')].map(e => e.getAttribute('aria-label'))).toEqual(['Done', 'Not done'])
  })

  it('draws a table with its headings and alignment, in a box the keyboard can scroll', () => {
    const { element } = draw('| Track | Gain |\n|---|--:|\n| **Bass** | 0.5<br>quiet |')
    expect(element.querySelector('.md-table').getAttribute('tabindex')).toBe('0')
    expect([...element.querySelectorAll('th')].map(th => [th.textContent, th.getAttribute('scope')])).toEqual([['Track', 'col'], ['Gain', 'col']])
    expect([...element.querySelectorAll('td')].map(td => td.innerHTML)).toEqual(['<strong>Bass</strong>', '0.5<br>quiet'])
    expect(element.querySelectorAll('td')[1].className).toBe('align-right')
  })

  it('reads character references, and leaves one that names nothing', () => {
    expect(draw('R&amp;B &#9835; &#x266B; &nosuch; &#99999999;').element.textContent).toBe('R&B ♫ ♫ &nosuch; &#99999999;')
    expect(draw('&#1114112;').element.textContent).toBe('&#1114112;')
  })

  it('shows HTML as the characters it is made of', () => {
    const { element } = draw('<script>alert(1)</script>\n\nhi <img src=x onerror=alert(1)> there')
    expect(element.querySelectorAll('script, img')).toHaveLength(0)
    expect(element.textContent).toContain('<script>alert(1)</script>')
    expect(element.textContent).toContain('<img src=x onerror=alert(1)>')
  })

  it('links to the web and to mail, in a new tab that is told nothing, and to nowhere else', () => {
    const a = draw('[docs](https://example.org/a)').element.querySelector('a')
    expect([a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel')]).toEqual(['https://example.org/a', '_blank', 'noopener noreferrer'])
    expect(draw('[m](mailto:a@example.org)').element.querySelectorAll('a')).toHaveLength(1)
    for (const address of ['javascript:alert(1)', 'data:text/html,x', 'blob:https://x/y', '/relative']) {
      const { element } = draw(`[press](${address})`)
      expect(element.querySelectorAll('a'), address).toHaveLength(0)
      expect(element.textContent, address).toBe('press')
    }
  })

  it('never fetches an image: it is a link to press', () => {
    const { element } = draw('![a graph](https://example.org/g.png?secret=1)')
    expect(element.querySelectorAll('img')).toHaveLength(0)
    expect(element.querySelector('a').textContent).toBe('Image: a graph')
  })

  it('draws again only from the first block that changed, as a reply arrives', () => {
    const view = draw('# Title\n\nFirst **part')
    const [title, first] = view.element.childNodes
    view.update('# Title\n\nFirst **part**\n\n- a')
    expect(view.element.childNodes[0]).toBe(title)
    expect(view.element.childNodes[1]).not.toBe(first)
    expect(view.element.innerHTML).toBe('<h3>Title</h3><p>First <strong>part</strong></p><ul><li>a</li></ul>')
    view.update('short')
    expect(view.element.innerHTML).toBe('<p>short</p>')
  })

  it('makes a link of one whose address comes at the end of the reply', () => {
    const view = draw('See [it][1].')
    view.update('See [it][1].\n\n[1]: https://example.org/')
    expect(view.element.querySelector('a').getAttribute('href')).toBe('https://example.org/')
  })
})
