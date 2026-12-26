# Jiggy Agent Reference

Jig is a plugin format native to the web. A plugin is a dereferenceable IRI, fetching it is
installing it, and signal processing is usually WebAssembly: `jig:module` is optional, for a
plugin simple enough that its AudioWorklet processor is plain JavaScript. Jiggy is
a digital audio workstation in the browser and the format's testbed: it exists to hold the
format up rather than the other way round.

This file describes the tools and fixtures available in the Jiggy checkout. The specification
lives in [jig-spec](https://github.com/danja/jig-spec), and [Jig Essentials](https://github.com/danja/jig-essentials)
owns the essential plugin collection. Jiggy still carries local examples and validation tools
while their consumers migrate.

## Which task are you doing

To work on a session a person has open, perhaps with other agents, run `npm run mcp-bridge` and connect to
`http://127.0.0.1:8749/mcp?as=<your-name>`. Read [Several agents on one session](docs/webmcp.md#several-agents-on-one-session)
first: call `status`, claim the tracks you need with `track_claim` when another agent is there, and call `session_activity` whenever a
result carries `unread`. `npm run check:together` runs three agents and a person at once in a real Chrome.

To hear how a mix stands, use [levels_read](docs/webmcp.md#read-the-levels-while-it-plays) while it plays.
For a mix change, use [audio_compare and audio_preview](docs/webmcp.md#compare-a-fader-edit-before-applying-it)
in the studio. Compare a gain or grouped track channel edits over up to 120 seconds of audio
ending within the first 600 seconds. Check repeated baseline variation on the selected track and master before
interpreting the change. Apply the accepted changes through `graph_apply_changes` with
the measured revision as `expectedRevision`.

Run `npm run check:audio-comparison` with the configured bridge port free. Set `CHROME_BIN` to
the Chrome executable if it lives outside `/usr/bin/google-chrome`. This builds the app and runs
a separate MCP client against a fresh browser session, adjusting a tone to a target level and
checking audition, undo, a stale preview and a muted track. It also checks that a random-phase
generator varies between renders, records it alongside a synthetic live MediaStream and checks
that both recordings replay identically. No microphone is needed.

| You are | Read, in this order | Check your work with |
|---|---|---|
| Writing a plugin | `docs/for-plugin-authors.md`, then `docs/plugin-profiles.md` and `docs/host-plugin-contract.md` section 3. Copy a plugin from `plugins/` that is close to yours; `plugins/boost/` is the smallest in C++ and `plugins/tremolo/` has no WebAssembly. For your own look without code, add a skin (`docs/svg-skins.md`) | `npm run validate -- <profile.ttl>`, then `npm run check-plugin -- <IRI>` |
| Writing a host, or adding DAW support | `docs/for-hosts.md`, then `docs/host-plugin-contract.md`, `docs/messaging.md` and `docs/latency.md`. `src/` is Jiggy, a working example | `examples/reference-profile.ttl` must load and `examples/counterexample-*.ttl` must each be refused |
| Making a native host | the above, then `docs/module-abi.md` and `native/jigdaw-adapter/README.md` | the plugins in `plugins/` that declare a portable ABI |

Where a guide and the contract disagree, the contract governs. Where the contract and
`vocabs/jigdaw.ttl` disagree, the vocabulary is the defect.

Three rules cause most of the failures:

- **Never write a `jig:integrity` digest by hand.** Generate the profile from the built files
  (`bin/write-profile.js`), or every rebuild silently breaks the plugin.
- **Nothing in `process()` allocates, touches the network or storage, or grows WebAssembly
  memory.** A processor that is not ready outputs silence rather than throwing.
- **Plugin code is untrusted.** A host loads a plugin's interface in a sandboxed frame on another
  origin, never into its own document, and a failed load leaves the previous graph playing.

Working in this repository itself, `AGENTS.md` holds the conventions and `/new-plugin`
(`.claude/commands/new-plugin.md`) scaffolds a plugin. `npm test` runs everything.

## Resources

| Resource | Location | Purpose |
|---|---|---|
| Delivery vocabulary | `vocabs/jigdaw.ttl` | `jig:` terms: modules, processors, user interfaces, integrity, host capabilities, port shape. Namespace `http://purl.org/stuff/jigdaw/` |
| Shapes | `vocabs/shapes.ttl` | SHACL Core. Every profile is validated against these before it is stored |
| Normative contract | `docs/host-plugin-contract.md` | What a host guarantees and what a plugin must do. RFC 2119 |
| Message protocol | `docs/messaging.md` | The wire format between host, processor and user interface |
| Latency | `docs/latency.md` | Compensation, and what happens in a graph with feedback |
| Song RDF | [Quick guide](docs/song-rdf.md) | Jiggy session example and Valis song handoff |
| Project format | `docs/project-format.md` | The session graph: nodes, connections, settings, transport |
| Agent surface | `docs/webmcp.md` | The WebMCP tool surface |
| Namespace | `docs/namespace.md` | What `http://purl.org/stuff/jigdaw/` serves, and how terms resolve |
| Profile format | `docs/plugin-profiles.md` | How to write a profile, and how it extends the published one |
| Plugin author guide | `docs/for-plugin-authors.md` | Profile, processor, WebAssembly, digests, publishing, and a checklist |
| Host guide | `docs/for-hosts.md` | The load sequence, capability negotiation, and what will bite you |
| Skins | `docs/svg-skins.md` | A plugin interface as SVG artwork and RDF bindings, with no code. The host builds it from an allowlist of nodes and never inserts the file |
| Collections | `docs/plugin-collections.md` | Publishing a list of plugins at one URL |
| Nested plugins | `docs/nested-plugins.md` | A plugin made of other plugins. Optional for a host |
| Worked plugins | `plugins/<name>/profile.ttl`, `plugins/index.json` | The real profiles, generated from their builds, and a generated index of them |
| Architecture | `docs/architecture.md` | Layers, boundaries, and the decisions behind them |
| Bundles | `docs/plugin-bundles.md` | A plugin as a file, its provenance record, and the signature over it |
| Module ABI | `docs/module-abi.md` | The optional WebAssembly ABI, for a host with no JavaScript |
| Web Audio Modules | `docs/wam.md` | Packaging a plugin for a WAM 2.0 host, and why the reverse does not work |
| Worked example | `examples/reference-profile.ttl` | A complete profile that validates |
| Worked project | `examples/session-project.ttl` | A complete session that validates |
| Worked provenance | `examples/reference-provenance.ttl` | A complete bundle provenance record that validates |
| Counterexamples | `examples/counterexample-*.ttl` | One per format. Each violates every constraint once, and none may validate |

## Vocabularies

Jiggy writes mainly in `trn:`, `jig:` and `lv2:`, and which statement belongs to which matters. The rest are supporting.

| Prefix | IRI | Used for |
|---|---|---|
| `trn:` | `http://purl.org/stuff/transmissions/` | what the plugin is musically: roles, signal types, routing |
| `jig:` | `http://purl.org/stuff/jigdaw/` | what it takes to run it in a browser |
| `lv2:` / `units:` | `http://lv2plug.in/ns/…` | parameters, ranges, units |
| `pu:` | `http://purl.org/stuff/plugin-universe/` | catalogue metadata: licence, category |
| `prov:` / `dcterms:` / `foaf:` | standard | provenance, metadata, homepages |
| `sec:` | `https://w3id.org/security#` | Data Integrity proofs and Multikey, for a signed bundle |

`trn:` is defined in the transmission repository's `vocabs/profile.ttl` and published at
[plugin-universe.com/ns](https://plugin-universe.com/ns). A term general enough to belong to
it is proposed upstream rather than forked into `jig:`.

## A plugin in one request

```sh
curl -H "Accept: text/turtle" https://strandz.it/jigdaw/plugins/pulse/
```

The response is the profile. It says what the plugin is, and links to its WebAssembly
module, its AudioWorklet processor and its user interface, each with a Subresource Integrity
digest. There is no registry and no install step distinct from having fetched it.

The profile and every resource it names must be served with `Access-Control-Allow-Origin`.
`AudioWorklet.addModule()` fetches cross-origin in CORS mode, so a response without the
header is unreadable rather than merely untrusted.

## Minimal profile

```turtle
@base <https://example.org/plugins/cascade/> .
@prefix jig:  <http://purl.org/stuff/jigdaw/> .
@prefix trn:  <http://purl.org/stuff/transmissions/> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix foaf: <http://xmlns.com/foaf/0.1/> .

<>  a jig:WebPlugin , trn:PluginProfile ;
    rdfs:label "Cascade" ;
    rdfs:comment "A Schroeder plate reverb." ;
    foaf:homepage <> ;
    trn:role trn:AudioEffect ;
    trn:accepts trn:Audio ;
    trn:produces trn:Audio ;
    jig:audioOutputs 1 ;
    jig:outputChannels 2 ;
    jig:processor <#processor> .

<#processor>
    a jig:Processor ;
    jig:location <cascade-processor.js> ;
    jig:registeredName "cascade" ;
    jig:integrity "sha384-REPLACE" .
```

`sha384-REPLACE` is a placeholder and fails validation. A real digest is
`printf 'sha384-%s\n' "$(openssl dgst -sha384 -binary cascade-processor.js | openssl base64 -A)"`,
and it is generated by the build, never typed. A profile with no `jig:module` validates with a
warning, which is correct for a plugin whose processing is plain JavaScript. A plugin with
parameters declares each as an `lv2:port`; see `examples/reference-profile.ttl`.

`jig:WebPlugin` is a subclass of `trn:PluginProfile`, so an existing catalogue profile
becomes loadable by adding statements rather than by being rewritten, and a profile that
describes a native-only plugin stays valid.

## Validating

```sh
rapper -i turtle -c examples/reference-profile.ttl   # syntax, needs raptor
npm run validate -- examples/reference-profile.ttl   # shapes, exits non-zero on violation
npm run check-plugin -- <IRI>                        # renders it headless: does it make sound
npm run check-realtime -- plugins/<name>             # does process() allocate, by pattern
```

`vocabs/shapes.ttl` is SHACL Core and deliberately contains no `sh:sparql`, because
`rdf-validate-shacl` throws on such a constraint rather than skipping it.

## Related catalogues

[plugin-universe.com](https://plugin-universe.com) holds a large, growing catalogue of plugins
under CC0, with a public read-only SPARQL endpoint at
`sparql.plugin-universe.com/public/query` and a public MCP endpoint at
`mcp.plugin-universe.com/mcp`, faceted on `accepts` and `produces`. Jig extends its profile
format rather than competing with it.
