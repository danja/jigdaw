# Jig repositories

[Jiggy](https://github.com/danja/jiggy) owns the browser DAW, its app and user docs, presets, and host tests.
[jig-spec](https://github.com/danja/jig-spec) owns the specification, vocabulary, shapes, conformance examples,
and reusable format tools. [jig-essentials](https://github.com/danja/jig-essentials) owns the essential plugins,
their builds, profiles, manuals, and collection site.

## Migration order

1. jig-spec contains the contract, RDF examples, profile reader, SHACL validator and static docs build.
   Jig Essentials now uses jig-spec for profile reading and SHACL validation, and still uses Jiggy for
   catalogue generation, profile writing and host checks. Publish jig-spec before running the updated
   Jig Essentials release workflow.
2. Activate the strandz.it mirrors using the [deployment runbook](deployment.md). Enable and verify
   the jig-spec GitHub Pages workflow and publish the vocabulary artifacts. Pin consumers to a jig-spec
   release once one exists. The project writer currently imports Jiggy model code.
3. Extract the remaining shared tools. Compare the resulting profiles and catalogue with the published
   release before retiring plugin source and build copies in Jiggy. Keep fixtures where offline host
   tests need local resources.
4. Move the native adapter and reference tools out of Jiggy. Check Transmission's use of `jigdaw_core` before
   moving the native build entry point.
5. Update old documentation routes and downstream links, then remove the migration copies after their
   consumers and replacement pages pass checks.

## Public paths

| Site | strandz.it path | Deployment |
|---|---|---|
| Jig specification | `/jig-spec/` | Static documentation built from jig-spec |
| Jiggy | `/jiggy/` | Jiggy service behind nginx |
| Jig Essentials | `/jig-essentials/` | Static collection built from jig-essentials |

Stage and verify each release on hyperdata before installing it. Keep the existing `/jigdaw/` routes
reachable for saved projects and published plugin profiles. Preserve the vocabulary PURL
`http://purl.org/stuff/jigdaw/` and existing plugin IRIs across the move.
