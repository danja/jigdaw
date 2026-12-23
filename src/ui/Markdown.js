// src/ui/Markdown.js
//
// Text a model wrote, as Markdown, drawn on the page. `marked` reads it and the elements are built here from a fixed list, one for each
// kind of token, so nothing in the text is ever parsed as HTML: a tag shows as the characters it is made of. A link goes only to the web
// or to a mail address, and an image is a link to itself, since fetching it would tell its server that the reply was read, and could
// carry whatever the model put in the address.
import { lexer } from 'marked'

const LINKS = new Set(['http:', 'https:', 'mailto:'])
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }
// The panel a reply is drawn in has an h2, so a reply's own first heading is an h3.
const HEADING_OFFSET = 2

/** marked leaves character references in text for the HTML it would write. */
function decode (text) {
  return text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (whole, hex, decimal, name) => {
    if (name) return ENTITIES[name] ?? whole
    const code = hex ? parseInt(hex, 16) : Number(decimal)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })
}

/** The address, where it is one a reply may link to, or null. */
function linkTo (href) {
  try {
    const url = new URL(href)
    return LINKS.has(url.protocol) ? url.href : null
  } catch { return null }
}

export function createMarkdown (document) {
  const make = (tag, ...children) => {
    const element = document.createElement(tag)
    element.append(...children)
    return element
  }

  function link (href, children) {
    const address = linkTo(href)
    if (!address) return make('span', ...children)
    const a = make('a', ...children)
    a.setAttribute('href', address)
    a.setAttribute('target', '_blank')
    a.setAttribute('rel', 'noopener noreferrer')
    return a
  }

  function checkbox (checked) {
    const box = make('span', checked ? '☑ ' : '☐ ')
    box.setAttribute('role', 'img')
    box.setAttribute('aria-label', checked ? 'Done' : 'Not done')
    return box
  }

  const inline = tokens => tokens.map(token => {
    switch (token.type) {
      case 'text': return token.tokens ? make('span', ...inline(token.tokens)) : decode(token.text)
      case 'escape': return token.text
      case 'strong': case 'em': case 'del': return make(token.type, ...inline(token.tokens))
      case 'codespan': return make('code', token.text)
      case 'br': return make('br')
      case 'link': return link(token.href, inline(token.tokens))
      case 'image': return link(token.href, [`Image: ${decode(token.text) || token.href}`])
      case 'checkbox': return checkbox(token.checked)
      // Models put <br> in table cells, where Markdown has no line break.
      case 'html': return /^<br\s*\/?>$/i.test(token.raw.trim()) ? make('br') : token.raw
      default: return token.raw
    }
  })

  function list (token) {
    const items = token.items.map(item => make('li', ...item.tokens.flatMap(t => (
      t.type === 'text' ? inline(t.tokens ?? [t]) : t.type === 'checkbox' ? [checkbox(t.checked)] : t.type === 'space' ? [] : [block(t)]
    ))))
    const element = make(token.ordered ? 'ol' : 'ul', ...items)
    if (token.ordered && token.start !== 1) element.setAttribute('start', String(token.start))
    return element
  }

  function table (token) {
    const row = (tag, cells) => make('tr', ...cells.map(cell => {
      const element = make(tag, ...inline(cell.tokens))
      if (tag === 'th') element.setAttribute('scope', 'col')
      if (cell.align) element.className = `align-${cell.align}`
      return element
    }))
    const wide = make('div', make('table', make('thead', row('th', token.header)), make('tbody', ...token.rows.map(cells => row('td', cells)))))
    // It scrolls inside itself where it is wider than the reply, so the keyboard has to be able to reach it.
    wide.className = 'md-table'
    wide.setAttribute('role', 'region')
    wide.setAttribute('aria-label', 'Table')
    wide.setAttribute('tabindex', '0')
    return wide
  }

  function block (token) {
    switch (token.type) {
      case 'heading': return make(`h${Math.min(6, token.depth + HEADING_OFFSET)}`, ...inline(token.tokens))
      case 'paragraph': return make('p', ...inline(token.tokens))
      case 'text': return make('p', ...inline(token.tokens ?? [token]))
      case 'code': return make('pre', make('code', token.text))
      case 'blockquote': return make('blockquote', ...blocksOf(token.tokens).map(block))
      case 'hr': return make('hr')
      case 'list': return list(token)
      case 'table': return table(token)
      default: return make('p', token.raw.trimEnd())
    }
  }

  const blocksOf = tokens => tokens.filter(token => token.type !== 'space' && token.type !== 'def')

  /**
   * An element whose text can be set again and again as a reply arrives. Only what changed is drawn again, from the first block that
   * did, so a long reply does not flicker and text chosen in an earlier paragraph stays chosen.
   */
  function view () {
    const element = make('div')
    element.className = 'md'
    let drawn = []
    return {
      element,
      update (text) {
        const blocks = blocksOf(lexer(text, { gfm: true, breaks: true }))
        const now = blocks.map(token => JSON.stringify(token))
        let same = 0
        while (same < drawn.length && drawn[same] === now[same]) same++
        while (element.childNodes.length > same) element.lastChild.remove()
        element.append(...blocks.slice(same).map(block))
        drawn = now
      }
    }
  }

  return { view }
}
