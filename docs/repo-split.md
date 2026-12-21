# Repo split plan (spec vs Jiggy)

Status: proposal, 2026-12-21. Decision needed before any git moves (see TODO "Repo split shape").

## Why

The repository currently carries two products with different audiences and lifecycles:

- **Jig specification**: normative docs (`docs/host-plugin-contract.md` and companions), vocabulary (`vocabs/`), examples, SHACL shapes, validation code, and the small reference host/CLI used to prove the format. This should be stable, citable, and easy for other hosts/plugin authors to depend on.
- **Jiggy**: the browser DAW host (`web/`, `src/engine/`, `src/ui/`, `src/ops/`, `src/model/` etc.), worked plugins (`plugins/`), native adapter (`native/`), gallery, presets, PWA, deploy for strandz.it.

Keeping them together makes the spec harder to point at and makes Jiggy changes look like spec churn.

## Recommended shape (A)

Rename nothing first. Create a new spec-focused repo and extract the spec surface; keep this repo as Jiggy.

Reason: this repo contains the large working tree, CI history, issues/mental model, plugin corpus, and deploy wiring. Extracting the smaller spec surface is lower risk than moving the whole host.

Proposed spec repo contents (initial cut):

- `docs/` spec + guides that define the format (contract, profiles, messaging, latency, module-abi, bundles, collections, project-format, namespace, webmcp, plugin-ui/html-skins/svg-skins only where normative; host-author guide stays but is marked as guide)
- `vocabs/`, `examples/`, `sparql/` (if spec-owned)
- `src/rdf/`, `src/validate/` and minimal parse/shape utilities
- `bin/validate.js`, `bin/check-plugin.js` (and only the support they need)
- `tests/rdf/`, `tests/validate/`, spec-doc checks
- `package.json` with a clear name (`@jigdaw/spec` or similar, decided), exports for vocab/validation helpers
- `AGENTS.md`/README focused on the spec

Stays in Jiggy repo:

- `web/`, `src/engine/`, `src/host/`, `src/ui/`, `src/ops/`, `src/model/`, `src/mcp/`, `src/catalogue/`, `src/testing/`
- `plugins/` (or only demo plugins; `jig-essentials` remains the publishable essentials collection)
- `native/`, `bin/serve.js`, `bin/host.js`, gallery/build/app scripts, deploy
- Jiggy docs (`jiggy-features`, `learning-curve`, `key-bindings`, PWA, deployment runbook) or moved under a jiggy docs area

## Dependencies after split

- Jiggy depends on the spec package for `Vocabulary.js`, profile/shape validation, and canonicalisation.
- Spec repo has no dependency on web host code.
- `jig-essentials` depends on spec validation/profile reader (it already expects adjacent `jigdaw`).

## Mechanical steps (after decision)

1. Pick names/URLs: repo names, npm package name, GitHub Pages URL, strandz.it paths.
2. Inventory imports of `src/rdf/*` and `src/validate/*` from host code; make those the package boundary.
3. Create spec repo with extracted history if desired (`git filter-repo` is a person action) or a clean cut with preserved licence/authors.
4. Publish spec package / pin Jiggy to it.
5. Move/redirect docs site: keep old GitHub Pages URL working or add redirects.
6. Update cross-links: README, docs index, plugin-universe pages, jig-essentials README/CI, strandz.it links.
7. Update deploy scripts and CI in both repos.
8. Run full validation: `npm test`, `npm run validate` on examples/profiles, docs build, and a real plugin load.

## Risks / checks

- Do not break existing plugin profile IRIs or vocabulary IRIs (`purl.org/stuff/jigdaw/`, hyperdata vocab URL).
- The docs build currently includes catalogue/gallery from `plugins/index.json` and `web/gallery/shots`; that is Jiggy-owned and must stay with Jiggy or be fed as data.
- `bin/check-plugin.js`/validators are used by plugin authors; keep a stable CLI entry point.
- Avoid git operations until the maintainer approves the split route.
