// src/host/PluginLoader.js
//
// Contract section 3.1, in order, aborting at the first failure.
//
// Every dependency is injected. That is not testing ceremony: it is what lets
// the same loader run against a real AudioContext in a browser and against
// fakes in a suite, so the ordering this file exists to enforce is actually
// exercised rather than asserted about.
import { kindOf, readProfile } from '../rdf/ProfileReader.js'
import { verifyIntegrity } from './Integrity.js'
import { negotiate, explainMissing, detectCapabilities } from './Capabilities.js'
import { LoadError, CompositeFound, ForeignFound, STEPS } from './LoadError.js'
import { isComposite, readComposite, compositeProfile } from '../rdf/CompositeReader.js'
import { instantiate } from './Instantiate.js'

const PROFILE_ACCEPT = 'text/turtle, application/ld+json;q=0.9'

// What is likely wrong when a fetch fails outright. A server that went quiet has said nothing about its headers (PatientFetch.js).
const hint = (cause, what) => (cause?.name === 'TimeoutError' ? '' : `. If ${what} is on another origin, it must be served with Access-Control-Allow-Origin.`)

const mayStore = response => !/\bno-store\b/i.test(response.headers?.get('cache-control'))

export class PluginLoader {
  #fetch
  #directory
  #sources = new WeakMap()
  #parse
  #validator
  #capabilities
  #validate
  #processorUrlFor

  /**
   * @param fetch       fetch implementation
   * @param parse       (text, baseIRI) => Promise<dataset>
   * @param validator   ShapeValidator, or null to skip shape validation
   * @param capabilities Set of capability IRIs this host offers
   * @param validate    bytes => boolean, a cheap check before posting
   */
  constructor ({
    // Bound, not taken by reference. A browser's fetch must be called with the
    // window as its receiver and throws "Illegal invocation" otherwise, while
    // node's does not care. So a detached reference passes every test here and
    // fails on the first real page load.
    fetch = (...args) => globalThis.fetch(...args),
    parse,
    validator = null,
    capabilities = detectCapabilities(),
    validate = bytes => WebAssembly.validate(bytes),
    directory = null,
    processorUrl = null
  } = {}) {
    if (typeof fetch !== 'function') throw new Error('PluginLoader needs a fetch implementation')
    if (typeof parse !== 'function') throw new Error('PluginLoader needs a parse function')
    this.#directory = directory
    this.#fetch = fetch
    this.#parse = parse
    this.#validator = validator
    this.#capabilities = capabilities
    this.#validate = validate
    this.#processorUrlFor = processorUrl
  }

  /**
   * Contract section 3.1 steps 1 and 2 for a plugin of either kind, as a listing needs them: the profile, and whether
   * this host can run it, with no code fetched. A composite is read as its own profile and its own `trn:requires`; the
   * members are checked when it is loaded, as nested-plugins.md section 6 says, and a collection of forty racks does not
   * fetch forty trees to draw a list.
   */
  async loadListing (iri) {
    const dataset = await this.fetchDataset(iri)
    if (!isComposite(dataset)) return this.profileFrom(dataset, iri)
    let profile
    try {
      profile = compositeProfile(readComposite(dataset))
    } catch (cause) {
      throw new LoadError(STEPS.parseProfile, cause.message, { cause, iri })
    }
    return { profile, granted: this.checkCapabilities(profile, iri) }
  }

  /** Steps 1 to 3: fetch, parse, validate, and check capabilities. */
  async loadProfile (iri) {
    const dataset = await this.fetchDataset(iri)
    // A composite has no module or processor, so it is not read as a plugin. Section 14 of the contract.
    if (isComposite(dataset)) throw new CompositeFound(iri, dataset)
    return this.profileFrom(dataset, iri)
  }

  /**
   * Steps 1 to 3 up to the capability check: fetch, parse and validate. Split out so a composite plugin, which
   * reads differently, goes through the same fetch and validation as any plugin (docs/nested-plugins.md).
   */
  async fetchDataset (iri) {
    const pinned = await this.#directory?.pinned?.(iri)
    if (pinned) return this.#parseDataset(iri, pinned.text, true, pinned)
    let response
    let text
    try {
      response = await this.#fetch(iri, { headers: { accept: PROFILE_ACCEPT } })
      if (response.ok) text = await response.text()
    } catch (cause) {
      const saved = await this.#directory?.read(iri)
      if (saved) return this.#parseDataset(iri, saved.text, true)
      // Report what actually happened, then the likely cause. Asserting the
      // cause outright was wrong: this message blamed a missing
      // Access-Control-Allow-Origin on a request that was same-origin, while
      // the real fault was a detached fetch throwing a TypeError, and the
      // message sent the reader to look at nginx.
      throw new LoadError(STEPS.fetchProfile,
        `could not fetch ${iri}: ${cause?.message ?? cause}${hint(cause, 'the profile')}`,
        { cause, iri })
    }
    if (!response.ok) {
      throw new LoadError(STEPS.fetchProfile, `${iri} returned ${response.status}`, { iri })
    }

    return this.#parseDataset(iri, text, mayStore(response))
  }

  async #parseDataset (iri, text, cacheable, pinned) {
    await this.#directory?.checkProfile?.(iri, text)
    let dataset
    try {
      // The syntax is determined by looking at the content, not by trusting the
      // media type: a .ttl served as text/plain is what most static hosts and
      // GitHub's raw view return. Contract section 1.2.
      dataset = await this.#parse(text, iri)
    } catch (cause) {
      throw new LoadError(STEPS.parseProfile, `${iri} is not parseable RDF: ${cause.message}`, { cause, iri })
    }

    if (this.#validator) {
      const report = await this.#validator.validate(dataset)
      if (!report.conforms) {
        const first = report.violations[0]
        throw new LoadError(STEPS.validateProfile,
          `${iri} is not a valid profile: ${first.message} (at ${first.focusNode}${first.path ? ` ${first.path}` : ''})`,
          { iri })
      }
    }

    if (cacheable && this.#directory) this.#sources.set(dataset, { iri, text, pinned })
    return dataset
  }

  /** Read a fetched profile and check its capabilities before any code is fetched. Contract section 2.1. */
  profileFrom (dataset, iri) {
    if (kindOf(dataset) === 'foreign') throw new ForeignFound(iri)

    let profile
    try {
      profile = readProfile(dataset, { baseIRI: iri })
      if (this.#sources.has(dataset)) this.#sources.set(profile, this.#sources.get(dataset))
    } catch (cause) {
      throw new LoadError(STEPS.parseProfile, cause.message, { cause, iri })
    }

    return { profile, granted: this.checkCapabilities(profile, iri) }
  }

  /**
   * Contract section 2.1, evaluated BEFORE any code is fetched. Takes anything with `requires`, so a
   * composite, which has no module, is checked by the same rule as a plugin. Returns what is granted.
   */
  checkCapabilities (profile, iri) {
    const negotiation = negotiate(profile, this.#capabilities)
    if (!negotiation.satisfied) {
      throw new LoadError(STEPS.capabilities, explainMissing(profile, negotiation.missing), { iri })
    }
    return negotiation.granted
  }

  /** Steps 4 and 5 for one resource: fetch it and verify its digest. */
  async fetchVerified (resource, { kind, onResponse }) {
    if (!resource?.location) {
      throw new LoadError(STEPS.fetchResource, `the profile declares no location for its ${kind}`)
    }

    let response
    let bytes
    try {
      response = await this.#fetch(resource.location)
      if (response.ok) bytes = new Uint8Array(await response.arrayBuffer())
    } catch (cause) {
      throw new LoadError(STEPS.fetchResource,
        `could not fetch the ${kind} at ${resource.location}: ${cause?.message ?? cause}${hint(cause, 'it')}`,
        { cause })
    }
    if (!response.ok) {
      throw new LoadError(STEPS.fetchResource, `the ${kind} at ${resource.location} returned ${response.status}`)
    }

    onResponse?.(response)

    try {
      await verifyIntegrity(bytes, resource.integrity)
    } catch (cause) {
      // There is no continue-anyway path. Contract section 3.2.
      throw new LoadError(STEPS.integrity, `the ${kind} at ${resource.location} failed verification: ${cause.message}`, { cause })
    }

    return bytes
  }

  /**
   * Steps 4 to 8. Returns a connected-ready AudioWorkletNode.
   *
   * The node is NOT connected to anything here. Contract section 3.1 forbids
   * connecting before ready, and this returns after ready, so the caller
   * connects. Doing it here would take the decision away from the graph.
   *
   * The work lives in Instantiate.js, which knows nothing about RDF so that a
   * caller holding an already-resolved profile can use it without pulling a
   * Turtle parser into a browser bundle. This stays the front door.
   */
  async instantiate (profile, granted, context, { AudioWorkletNode = globalThis.AudioWorkletNode, state = null } = {}) {
    const source = this.#sources.get(profile)
    const saved = source && (source.pinned ?? await this.#directory.read(source.iri))
    const update = source && saved?.text !== source.text
    let cacheable = true
    const resources = new Map()
    const result = await instantiate(profile, granted, context, {
      fetchVerified: async (resource, options) => {
        if (!source) return this.fetchVerified(resource, options)
        const held = saved?.resources.get(resource.location)
        let bytes
        if (held && held.integrity === resource.integrity) {
          bytes = held.bytes
          await verifyIntegrity(bytes, resource.integrity)
        } else {
          bytes = await this.fetchVerified(resource, {
            ...options, onResponse: response => { cacheable &&= mayStore(response) }
          })
        }
        // The worklet can take ownership of the original buffer.
        if (update && cacheable) resources.set(resource.location, { integrity: resource.integrity, bytes: bytes.slice() })
        return bytes
      },
      AudioWorkletNode,
      validate: this.#validate,
      processorUrl: this.#processorUrlFor,
      state
    })
    if (update && cacheable) await this.#directory.install(source.iri, profile, { text: source.text, resources })
    return result
  }
}

export { LoadError, STEPS }
