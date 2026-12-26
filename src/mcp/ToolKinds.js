// src/mcp/ToolKinds.js
//
// What kind of thing each agent tool does, for the three places that have to know: Chat, which asks a person before
// anything but a read (web/app/Agent.js); the bridge, which tells an MCP client which tools are reads; and the shared
// session, which runs edits one at a time (src/mcp/SharedSession.js).
//
// A tool in neither list is an edit. So a new tool that nobody thought about is reviewed, queued and not called a read,
// which is the mistake that costs nothing. tests/mcp/ToolKinds.test.js holds both lists to the tools that exist.

/** Changes nothing that anybody else can see or hear, apart from audio_preview, which plays in the page and is asked for. */
export const READ_ONLY = new Set([
  'status', 'project_get', 'plugins_search', 'plugin_describe', 'plugin_validate_chain',
  'revision_wait', 'session_activity', 'version_list', 'version_compare', 'audio_list', 'chain_list', 'diagnostics', 'launcher_state', 'levels_read', 'audio_measure', 'audio_compare', 'audio_preview'
])

/**
 * Not a read, and not an edit to the project either: it plays, stops, downloads, fetches or speaks. It must not wait behind
 * somebody's slow plugin load, transport_panic above all.
 */
export const IMMEDIATE = new Set([
  'transport_play', 'transport_stop', 'transport_panic', 'launcher_launch', 'launcher_stop',
  'audio_export_mix', 'audio_export_several', 'audio_export_stems', 'collection_open', 'composite_pack', 'session_say',
  'track_claim', 'track_release'
])

/** Whether a tool edits the project, and so takes its turn. */
export const isEdit = name => !READ_ONLY.has(name) && !IMMEDIATE.has(name)
