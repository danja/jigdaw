// web/app/Compare.js
//
// What is different between the open project and a session on disk or a version kept, in words (src/ui/ProjectDifferences.js): "Compare with a
// saved file" and each Compare in the Versions section, and the agents' version_compare. A file is read and not opened: nothing in it is loaded or
// played, and the open project stays as it is.
import { parseText } from '../../src/rdf/parse.js'
import { readProject } from '../../src/rdf/ProjectReader.js'
import { Project } from '../../src/model/Project.js'
import { readZip } from '../../src/host/Zip.js'
import { unpackSession } from '../../src/host/SessionArchive.js'
import { encodeState } from '../../src/host/StateCodec.js'
import { formatValue } from '../../src/ui/PortText.js'
import { projectDifferences } from '../../src/ui/ProjectDifferences.js'
import { pluginName } from './LoadProgress.js'

/** A saved session as a snapshot with its info, and the IRI it goes by. Throws with the reason when it is not a session. */
export async function readSaved (bytes, base) {
  const turtle = bytes[0] === 0x50 && bytes[1] === 0x4b ? unpackSession(await readZip(bytes)).turtle : new TextDecoder().decode(bytes)
  const { iri, changes, info } = readProject(await parseText(turtle, base))
  const project = new Project()
  project.apply(changes)
  return { iri, snapshot: { ...project.snapshot(), info } }
}

/** What a plugin keeps for itself is text in the file, which may be written in another order and mean the same. */
const readable = snapshot => ({ ...snapshot, nodes: snapshot.nodes.map(n => ({ ...n, state: n.state == null ? null : JSON.parse(n.state) })) })

export function createCompare (ctx) {
  const { document, $, log } = ctx

  /** One parameter in the words its profile has for it, or by its symbol when the plugin is not loaded here. */
  function parameter (node, symbol) {
    const port = ctx.dispatcher.engineNode(node.id)?.profile?.ports?.find(p => p.symbol === symbol)
    if (!port) return { name: symbol, text: String, initial: undefined }
    return {
      name: port.name ?? symbol,
      text: value => port.scalePoints?.find(p => p.value === value)?.label ?? formatValue(port, value),
      initial: port.defaultValue ?? undefined
    }
  }

  const differences = (was, now) => projectDifferences(readable(was), readable(now), { pluginName, parameter })

  /** The open project as a save would have it. */
  async function openNow (d) {
    // The model does not know what a running plugin holds.
    const states = new Map(await Promise.all(d.project.nodes.map(async ({ id, state }) => [id, encodeState(await d.getNodeState(id)) ?? state ?? null])))
    const open = d.project.snapshot()
    return { ...open, info: d.project.info, nodes: open.nodes.map(n => ({ ...n, state: states.get(n.id) ?? null })) }
  }

  /** `{ groups, stranger }`: the differences of the open project from these bytes, and whether the file is from another project. */
  async function compare (bytes) {
    const d = await ctx.runtime.ensureRunning()
    const { iri, snapshot } = await readSaved(bytes, document.baseURI)
    return { groups: differences(snapshot, await openNow(d)), stranger: new URL('./', iri).href !== ctx.media.base }
  }

  /** The differences of the open project, or of the version `to`, from a version. The title and notes are in no version, so they are not compared. */
  async function compareVersion (id, { to = null } = {}) {
    const d = await ctx.runtime.ensureRunning()
    const kept = wanted => {
      const version = d.versions.get(wanted)
      if (!version) throw new Error(`no such version: ${wanted}`)
      return { ...version, snapshot: { ...version.snapshot, info: d.project.info } }
    }
    const was = kept(id)
    const now = to === null ? { name: null, snapshot: await openNow(d) } : kept(to)
    return { was: was.name, now: now.name, groups: differences(was.snapshot, now.snapshot) }
  }

  /** `kind` is what it was compared with, 'file' or 'version', and `from` the id of the button that asked, to go back to. */
  function show (name, { groups, stranger = false }, { kind, from }) {
    const make = (tag, properties = {}, ...children) => {
      const made = Object.assign(document.createElement(tag), properties)
      made.append(...children)
      return made
    }
    const left = kind === 'file' ? 'The layout is not compared.' : 'The layout and the title are not compared.'
    const count = groups.reduce((sum, g) => sum + g.lines.length, 0)
    const close = make('button', { type: 'button', textContent: 'Close', onclick: () => dialog.close() })
    // The focus can go here, so that a long list is scrolled with the keys.
    const scroll = make('div', { className: 'sound-scroll', tabIndex: 0 }, ...groups.map(({ heading, lines }) =>
      make('section', {}, make('h3', { textContent: heading }), make('ul', {}, ...lines.map(textContent => make('li', { textContent }))))))
    scroll.setAttribute('role', 'region')
    scroll.setAttribute('aria-label', 'Differences')
    const dialog = make('dialog', { className: 'chooser', id: 'compare-dialog' },
      make('h2', { id: 'compare-title', textContent: `Compared with ${name}` }),
      make('p', {
        className: 'note',
        textContent: count === 0
          ? `Nothing is different. ${left}`
          : `${count} difference${count === 1 ? '' : 's'}. This is what the open project has, and what the ${kind} has after “was”. ${left}`
      }),
      ...(stranger ? [make('p', { className: 'note', textContent: 'The file is from another project, so tracks and plugins are matched only by their place in each and may have nothing to do with one another.' })] : []),
      ...(count === 0 ? [] : [scroll]),
      make('div', { className: 'consent-buttons' }, close))
    dialog.setAttribute('aria-labelledby', 'compare-title')
    dialog.addEventListener('close', () => { dialog.remove(); (document.getElementById(from) ?? $('versions-name')).focus() }, { once: true })
    document.body.append(dialog)
    dialog.showModal()
    close.focus()
  }

  function mount () {
    $('versions-compare').addEventListener('click', () => $('comparefile').click())
    $('comparefile').addEventListener('change', async event => {
      const file = event.target.files?.[0]
      if (!file) return
      event.target.value = ''
      const status = $('versions-status')
      status.textContent = `Comparing with ${file.name}…`
      try {
        const found = await compare(new Uint8Array(await file.arrayBuffer()))
        status.textContent = ''
        show(file.name, found, { kind: 'file', from: 'versions-compare' })
      } catch (error) {
        status.textContent = `${file.name} cannot be compared: ${error.message}`
        log(`${file.name}: ${error.message}`, 'error')
      }
    })
  }

  /** A version's own Compare button. */
  async function showVersion (id, from) {
    const found = await compareVersion(id)
    show(found.was, found, { kind: 'version', from })
  }

  return { compare, compareVersion, showVersion, mount }
}
