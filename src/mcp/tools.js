// src/mcp/tools.js
//
// The agent surface, as specified in docs/webmcp.md.
//
// These are the dispatcher's operations, not a second implementation of them.
// architecture.md: the editor and the agent surface are thin adapters over one
// dispatcher, because two implementations of "add a connection" diverge and the
// first sign is usually an undo that half works.
//
// Nothing here knows how a tool is registered with a user agent. That binding
// is not settled and lives in adapter.js, so when the API moves one file
// changes and this one does not.
//
// The tools are written in groups under src/mcp/tools/, and this file puts them together in the order the
// documentation lists them. It is the front door: callers import createTools, compact and expand from here.
import { compactTerm as compact, expandTerm as expand } from '../catalogue/facets.js'
import { sessionTools } from './tools/sessionTools.js'
import { trackTools } from './tools/trackTools.js'
import { arrangementTools } from './tools/arrangementTools.js'
import { clipTools } from './tools/clipTools.js'
import { graphTools } from './tools/graphTools.js'
import { audioTools } from './tools/audioTools.js'
import { performanceTools } from './tools/performanceTools.js'
import { projectFileTools } from './tools/projectFileTools.js'
import { revisionTools } from './tools/revisionTools.js'
import { sharedTools } from './tools/sharedTools.js'
import { versionTools } from './tools/versionTools.js'
import { chainTools } from './tools/chainTools.js'
import { presetTools } from './tools/presetTools.js'

/**
 * Build the tool list.
 *
 * `catalogue` may be null, in which case the discovery tools report that
 * searching is unavailable rather than being silently absent. A tool that
 * vanishes is harder for an agent to reason about than one that explains
 * itself.
 *
 * `by` is the name of the agent these tools are for, and null for the person's own console and scripts. Its edits are signed
 * by the dispatcher it is handed (src/ops/Attribution.js); the name is needed here for what is not an edit.
 */
export function createTools ({ dispatcher, projectFiles = null, comparison = null, readLevels = null, listAudio = null, compareVersion = null, missingAudio = null, exportStems = null, stemsToClips = null, exportMix = null, exportBatch = null, renderTrack = null, catalogue = null, loadPlugin = null, openCollection = null, chains = null, presets = null, onPlay = null, onStop = null, onPanic = null, launcher = null, reel = null, shared = null, by = null }) {
  if (!dispatcher) throw new Error('the tool surface needs a dispatcher')

  const revisions = revisionTools(dispatcher, shared)
  return [
    ...sessionTools({ dispatcher, catalogue, loadPlugin, openCollection, cursor: revisions.cursor, missingAudio, by }),
    revisions.tool,
    ...sharedTools({ shared, by }),
    ...versionTools({ dispatcher, compareVersion, by }),
    ...projectFileTools(dispatcher, projectFiles, by),
    ...trackTools({ dispatcher }),
    ...chainTools({ dispatcher, chains, by }),
    ...presetTools({ dispatcher, presets, by }),
    ...arrangementTools({ dispatcher }),
    ...clipTools({ dispatcher }),
    ...graphTools({ dispatcher }),
    ...audioTools({ dispatcher, comparison, readLevels, listAudio, exportStems, stemsToClips, exportMix, exportBatch, renderTrack, by }),
    ...performanceTools({ dispatcher, onPlay, onStop, onPanic, launcher, reel, by })
  ]
}

export { compact, expand }
