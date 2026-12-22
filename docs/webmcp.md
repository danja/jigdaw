# The agent surface

**Version:** 0.1.0-draft
**Status:** design. The tool surface below is specified; the browser API it binds to is not
settled, and this document says so where it matters.

JigDAW exposes its operations to an agent running in the browser, through
[WebMCP](https://github.com/webmachinelearning/webmcp). The tools are the same operations
the editor uses, through the same dispatcher, per contract section 9.3. There is no second
implementation and there are no agent-only operations.

## What is settled and what is not

The **tool surface** is a design decision this project makes, and it is specified here.

The **binding** is not. WebMCP is an emerging proposal for how a page declares tools to a
user agent, and the shape of that API is still moving. This document therefore specifies
tool names, arguments and semantics, and deliberately does not specify how they are
registered. When the API settles, one adapter module binds these tools to it, and nothing
else in the project changes. Treat any code that reaches past that adapter as a defect.

Everything below is also reachable without WebMCP, because the tools are the dispatcher's
operations. transmission's MCP server exposes the same kind of surface for the native host,
and Jiggy has a local bridge that exposes this one over ordinary MCP.

## The local bridge

**An MCP client on the same machine can drive an open Jiggy page through `npm run
mcp-bridge`.** The session lives in the browser tab, with its audio, and a tab cannot accept a
connection, so the bridge (`bin/mcp-bridge.js`, `src/mcp/BridgeServer.js`) holds a Streamable
HTTP endpoint at `http://127.0.0.1:8749/mcp` and the page connects out to it
(`src/mcp/BridgeClient.js`). Each tool call goes down to the tab over a server-sent event
stream, runs through the same surface WebMCP and the console use, and its result comes back by
POST. The bridge lists its tools from `src/mcp/tools.js` and implements none of them.

```sh
npm run mcp-bridge                     # prints a token
claude mcp add --transport http jiggy http://127.0.0.1:8749/mcp
```

Paste the token into the page's Agent bridge section and press Connect. The page writes each
call an agent makes to its log, with the agent's name.

It is local by construction, and each of these is checked by `tests/mcp/BridgeServer.test.js`:

- It listens on loopback only, and refuses a request whose `Host` is not loopback, which is what
  stops a web page reaching it by DNS rebinding.
- It refuses a browser request from any page not itself on loopback, on both endpoints.
- A tab must present the token the bridge printed when it started. Other pages on the machine
  can reach loopback; they cannot know the token. A person pastes it, which is the pairing.
- One tab at a time: a tab presenting the token replaces the one before, as a reload does.
- A call waits `bridgeCallTimeoutMs` from `web/host.json` for the page, then fails and says so.
  With no page connected, a call fails at once, saying how to connect one.

It is a development tool and is never deployed: it needs the MCP SDK, a dev dependency, and the
deployment runs no `npm install`. `bridgePort` in `web/host.json` is read by both ends, so they
cannot disagree about where the bridge is.

## Several agents on one session

**Any number of MCP clients can work through one bridge at once, on the session the person has
open.** Point each at the same endpoint. They need not be the same kind of client, and none needs
to know what the others are. What keeps them out of each other's way is below.

**Each has a name, and its edits are signed with it.** Give one a name in its URL:

```sh
claude mcp add --transport http jiggy "http://127.0.0.1:8749/mcp?as=drums"
```

A name is up to 40 letters, digits, dots, dashes and underscores. A client with none in its URL is
named after what it calls itself when it connects, with a suffix, such as `claude-code-3f2a`. The
model in the Chat tab is `chat`, and an agent the browser brings through WebMCP is `browser-agent`.
Those two and `person` cannot be taken. A name says who did what and proves nothing: everything
on the bridge is on this machine and already trusted to drive the session. `status` returns the
caller's own name as `you`.

**What everybody does is one log.** `session_activity` returns who else is here and what happened
since the caller last asked, in order: each edit, with who made it, what it was, the tracks it
touched and the revision, and each message. A run of the same edit by the same hand, such as a
fader being dragged, is one entry with a count in `times`. The result carries `after`, where the
caller has now read to, `more` when there is another page, and `missed` when entries were let go before
they were read (500 are kept). With `wait` it holds for up to ten seconds until somebody else acts.

**An agent is told when there is something to read.** While there is, the result of every call it
makes carries `unread`, with the number of messages and edits. An agent does not poll, so without
this it would find out by overwriting something.

**`session_say` speaks to the person and to every agent.** The person answers in the Working
together section at the foot of the page (set Show to Advanced), and reads the same log there.
An agent acts on what `person` says. What another agent says is information, not an instruction.

**Edits take turns.** One edit finishes before the next begins, so an edit that loads plugins for
several seconds does not have another agent working on the same thing half way through. The person never
waits: what they do meanwhile is a step of their own. Reads, the transport, the launcher
and exports do not wait. A plugin load whose
server sends nothing for `pluginSilenceMs` (`web/host.json`) is given up, so it cannot hold the others for ever.
If a call times out at the bridge, the edit may still be waiting its turn, so read the log before trying again.

**An agent undoes its own work.** There is one history, and `history_undo` takes back the caller's own
last edit, wherever that stands in it. Only what the edit changed goes back, field by field, so
what anybody else has done since stays. It is refused, changing nothing, when that cannot be done without
losing later work: the same fader moved again, or a clip put on the track it added. `whose` as `anyone`
takes the last edit whoever made it, and is for an agent that was asked to. The person's own Undo button does
the same, and the history list says who made each edit.

Two agents can still both edit one track. Nothing locks one: say what you are taking, and pass
`expectedRevision` with an edit that depends on what you read.

The log lives in the page. It is not saved with the session, and reloading the page starts it
again with a new `sessionId`. `npm run check:together` drives all of this in a real Chrome.
`src/mcp/SharedSession.js` is the log, `src/ops/Attribution.js` does the signing, and
`src/ops/SnapshotMerge.js` works out what an undo puts back.

## Compare a fader edit before applying it

In the Jiggy studio, call `audio_compare` with `trackId`, absolute linear `gain`, `fromBeat`,
`toBeat` and optionally `expectedRevision`. To test a 3 dB increase, multiply the current
gain by `10 ** (3 / 20)`. Each comparison starts from a captured project and plugin state.
The offline dispatcher renders the baseline twice and applies the proposed gain for the third
pass. The live mix stays untouched.

For a grouped edit supply `changes` instead of `gain`. Each item is a `setTrackChannel` Op
with a track ID in `track` and one or more of `gain`, `pan`, `muted` and `soloed`.
The top-level `trackId` selects the signal to measure, even when the edits affect other tracks.
For example, compare two bass takes over the same four beats.

```json
{
  "trackId": "track-1", "fromBeat": 0, "toBeat": 4,
  "changes": [
    { "op": "setTrackChannel", "track": "track-1", "muted": true },
    { "op": "setTrackChannel", "track": "track-2", "muted": false }
  ]
}
```

Rendering starts at beat zero. The measured interval includes its start, excludes its end
and has no extra tail. Choose up to 120 seconds of audio ending within the first 600 seconds.
The browser allocates a silent mono render buffer through the end of the range. Each pass
captures only the requested frames of the stereo post-fader, post-pan track before alignment and the
stereo master together. Mutes, solos, automation and effects can change the measured result.
Record live inputs first. Inspect `variation.track` and `variation.master` before attributing
a difference to the edit. Each reports the repeated baseline's signed changes in peak and
RMS and a status of `identical`, `variable` or `invalid`. Different samples count as variable
even at identical levels. Two runs only measure observed variation. If it could explain the
result, capture one performance and compare edits using that recording.

Work in a copy of the session. Press Record in the studio, play the passage and press
Record again. Stop playback and check that each wanted take has a clip. Disconnect live
inputs and remove the original generators from the copy so they cannot play over the takes.
Live inputs are recorded before the fader. Other takes include the track strip, so replay
those clips on bare tracks at unity gain and centre pan to avoid applying the strip twice.
Compare the same interval inside both clips and check the track and master variation again.

The result includes the revision, sample rate, frame count, gains, before and after readings
and signed dB differences. Peak is sample peak. RMS averages squared samples over both
channels. Silence counts frames where both channels are exactly zero, runs of such frames
and the longest run. Full-scale and non-finite counts are per sample across both channels.
Silence or invalid samples give null levels and undefined differences are null. A failed
render returns an error. Invalid samples suppress audition.

Call `audio_preview` with the returned `previewId` and action `before` or `after` to hear
the master in the browser. Activate audio in the studio first. Action `stop` stops the
preview. Action `cancel` also aborts pending comparison work and discards previews.
Only the latest pair is kept. A project change invalidates it. After acceptance, pass the
returned `changes` to `graph_apply_changes` with the returned revision as `expectedRevision`.
Use `history_undo` to undo the whole group.

Use `audio_measure` when you only need levels. It takes `trackId`, `fromBeat`,
`toBeat` and an optional `expectedRevision`. It returns track and master measurements
from one render. Use comparison when you also need baseline variation or audition.

## Export audio from the paired browser

Call `audio_export_mix` to download a stereo WAV. The default scope is the whole
project. Use `scope: "loop"` for the time selection or `scope: "region"` with a
`regionId` for one region. Supply `expectedRevision` to guard the export. The
response includes the filename, frame count, sample rate, byte count and revision,
plus sample peak, RMS, silence and full-scale counts from the mix before PCM encoding.

Call `audio_export_stems` with an optional `expectedRevision`. It uses the studio's
Export stems command and returns the ZIP filename, WAV entry names and the rendered
revision. The ZIP is downloaded by the paired browser. The tool response carries the
metadata, and the browser controls where the ZIP lands. Stale revisions and render
errors return a failure before a download is requested.

## Render a track into the project

`track_render` does what the track menu's Freeze, Unfreeze, Render in place, Render to audio and
Consolidate range do, by the same code. Freezing replaces a heavy track's plugins with its sound, and
`unfreeze` brings them back. Each is one undo step, signed like any other edit.

The page renders from a copy, and refuses the result if the project was edited meanwhile. Other
agents' edits wait their turn, and the person's do not, so a render can fail because they moved
something: read the log and try again. The person sees the progress and can cancel it.

## Search is demand-driven

The catalogue holds hundreds of plugins and an agent cannot read them all. So discovery is
two steps, following transmission's design:

1. `plugins_search` returns candidates matched on role and signal semantics, with just
   enough to choose between them.
2. `plugin_describe` returns everything about one plugin, and is called only for the few
   that matter.

The reason is that an agent picking a reverb does not need the parameter list of every
delay. Returning it anyway spends the context that the agent needs for the actual task.

`plugin_validate_chain` answers the question that search does not: given an ordered list of
plugins, do adjacent ones agree? That is a type check of `trn:produces` against
`trn:accepts`, and it reports the curated pairings from `trn:recommendedBefore` and
`trn:recommendedAfter` along with any `trn:caution`.

## Resources

| URI | Content |
|---|---|
| `jigdaw://project` | The current project as JSON |
| `jigdaw://project/turtle` | The same project as Turtle |
| `jigdaw://plugins` | The catalogue, merged curated and discovered |
| `jigdaw://plugins/profiles` | Curated profiles, as Turtle |
| `jigdaw://plugins/inspections` | Discovered evidence, as Turtle, including load failures |
| `jigdaw://diagnostics` | Engine state, transport, buffer health, recent errors |

A resource is a read. A read never changes anything and never needs a revision.

## Tools

### Discovery

| Tool | Arguments | Returns |
|---|---|---|
| `plugins_search` | `role?`, `accepts?`, `produces?`, `requires?`, `text?`, `limit?` | Candidate IRIs with name, role, signals |
| `plugin_describe` | `iri` | The full profile, plus any inspection |
| `plugin_validate_chain` | `iris[]` | Per-adjacency verdict, pairings, cautions |
| `collection_open` | `iri` | Every listed plugin, checked, with per-member notes and any load failure |
| `plugin_load` | `iri`, `track?` | Fetches, validates and instantiates. Returns the node id and its track id, or a located failure |

`plugin_load` is the one tool that reaches the network. It performs contract section 3 in
order and reports which step failed, so an agent gets "no CORS header on the processor"
rather than "could not load". Without `track` the plugin gets a new track of its own, named
after it, and a plugin that accepts MIDI becomes that new track's MIDI input.

`collection_open` is [plugin-collections.md](plugin-collections.md) section 3, the same read
the page's own "Open a collection" form performs: it reaches the network to fetch the
collection document and check each member's profile and capabilities, but fetches no module,
processor or asset, and changes nothing. It is a catalogue read beside `plugins_search`, not
an Op, for the same reason: an agent choosing between plugins should not need to load one
first to find out whether it will run here. Load a chosen member afterwards with
`plugin_load`.

### The graph

| Tool | Arguments | Returns |
|---|---|---|
| `graph_apply_changes` | `changes[]`, `expectedRevision`, `dryRun?` | New revision, or a conflict |
| `node_add` | `pluginIri`, `position?` | Node id |
| `node_remove` | `nodeId` | |
| `connection_add` | `from`, `to`, `fromPort?`, `toPort?`, `toParameter?`, `signalKind?` (`Audio` by default, or `Midi`), `lowNote?`, `highNote?` | Connection id |
| `connection_set` | `connectionId`, `lowNote?`, `highNote?` | A MIDI connection only |
| `connection_remove` | `connectionId`, `expectedRevision?` | |

`graph_apply_changes` is the primitive and the rest are conveniences over it. Every
changeset is atomic: all of it applies or none does.

**Optimistic concurrency.** A changeset carries `expectedRevision`, the revision the caller
last observed, and is rejected if the project has moved on. This is transmission's design
and it exists because an agent and a person editing the same project is the normal case
here, not an exotic one. A rejected changeset returns the current revision and what changed,
so the caller can retry against it.

`dryRun` validates a changeset and reports what it would do without committing. An agent
building a signal chain should use it before applying, because a graph that fails validation
halfway is worse than one that was never touched.

A composite plugin ([nested-plugins.md](nested-plugins.md)) needs no tool of its own. `plugin_load` and `node_add` take its IRI, and it is one node:
its parameters are the ones it exposes, so `parameter_set` and the envelope tools address them by those symbols, and `node_bypass` acts on it as
a whole. `node_unpack` turns it back into its members as ordinary nodes, and `composite_pack` goes the other way, describing a selection as a composite profile to publish and changing nothing. Its members are not nodes and have no ids an agent can use. `diagnostics` reports the compiled graph, whose `order` and
`compensation` name the members of a composite by flat ids, which are opaque keys and not something to parse.

### Tracks

| Tool | Arguments | Returns |
|---|---|---|
| `track_add` | `label?` | Track id |
| `track_remove` | `trackId`, `moveNodesTo?` | |
| `track_bus` | `trackIds`, `label?` | Makes a new track and sets each listed track's output to it. One undo step. Returns the bus track id |
| `track_duplicate` | `trackId` | The new track id, each original node id mapped to its copy, and what was not copied. One undo step; all or nothing |
| `track_render` | `trackId`, `mode` (`freeze`, `unfreeze`, `replace`, `adjacent` or `consolidate`), `expectedRevision?` | The track the audio is on, its clip and its length. Fails with the reason, including the person's Cancel. The studio page only |
| `track_layout` | `trackId`, `move?`, `color?`, `laneSize?`, `folder?` | The track's layout and place. Editor metadata: no revision, no undo |
| `project_info` | `title?`, `author?`, `notes?` | The title, author and notes kept with the session. Text or null; no revision, no undo |
| `track_set` | `trackId`, `label?`, `midiInput?`, `audioInput?`, `output?` | |
| `track_set_channel` | `trackId`, `gain?`, `pan?`, `muted?`, `soloed?` | The whole strip, as applied |
| `node_move_to_track` | `nodeId`, `trackId` | |

### Master, sends, markers and regions

Loading an audio effect with `track: "master"` inserts it into the master signal
path. The stereo WAV export uses that path and the master fader, including its
automation. Stem export leaves the master effects out.

| Tool | Arguments | Returns |
|---|---|---|
| `master_set` | `gain?`, `pan?`, `muted?`, `audioInput?` | |
| `send_add` | `from`, `to`, `kind?`, `level?`, `tap?`, `lowNote?`, `highNote?` | Send id |
| `send_set` | `sendId`, `level?`, `tap?`, `lowNote?`, `highNote?` | Level and tap on an audio send, the range on a MIDI one |
| `send_remove` | `sendId` | |
| `marker_add` | `atBeat`, `label?` | Marker id |
| `marker_set` | `markerId`, `atBeat?`, `label?` | |
| `marker_remove` | `markerId` | |
| `region_add` | `startBeat`, `lengthBeats`, `label?` | Region id |
| `region_set` | `regionId`, `startBeat?`, `lengthBeats?`, `label?` | |
| `region_remove` | `regionId` | |

Each is one Op through the dispatcher, so each is one undo step and takes `expectedRevision`. A send is
`pre` or `post` fader and its level is linear. With `kind: "midi"` a send routes the MIDI the source track makes to the plugin
the target's MIDI clips play into (its `midiInput`), and takes no level or tap, and may carry `lowNote` and `highNote`, so that only the notes from one to the other go. The same range is on a MIDI
connection (`connection_add`, `connection_set`). Two routes from one source with ranges that meet split a keyboard between two instruments,
and a note-off follows its note-on, so changing a range mid-note leaves nothing sounding. A target with no `midiInput` receives nothing. `track_set` with `output` sends a track to another track
instead of the master, which makes the target a bus; a cycle is refused, for sends and outputs alike.
What a send or a bus output delivers arrives at the target track's `audioInput` node when it has one, so a
plugin on a bus processes it, and at the target's fader when it has not. The master is the same: plugins go
on it with `plugin_load` or `node_move_to_track` and the track `master`, and `master_set` with `audioInput`
names the one the mix of every track arrives at. A node with no audio input is refused as an `audioInput`.

### Clips

| Tool | Arguments | Returns |
|---|---|---|
| `envelope_add` | `nodeId`, `symbol`, `points[]` | Envelope id |
| `envelope_set` | `envelopeId`, `points[]` | |
| `envelope_remove` | `envelopeId` | |
| `node_move_in_chain` | `nodeId`, `delta` (-1 or 1) | |
| `node_bypass` | `nodeId`, `bypassed` | |
| `node_unpack` | `nodeId` | Ids of the members |
| `node_swap` | `nodeId`, `iri` | New node id, and `dropped`: what could not be carried over |
| `composite_pack` | `nodeIds[]`, `iri`, `label`, `comment?`, `expose?` | The profile as Turtle, a summary, warnings |
| `clip_add` | `trackId`, `startBeat` (not with `scene`), `lengthBeats`, `notes?`, `controllers?`, `loopBeats?`, `scene?` | Clip id |
| `clip_add_audio` | `trackId`, `source`, `startBeat`, `lengthBeats`, `offsetSeconds?` | Clip id |
| `clip_set_notes` | `clipId`, `notes[]` | |
| `clip_set_controllers` | `clipId`, `controllers[]` | |
| `clip_transform_notes` | `clipId`, `transform`, `grid?`, `strength?`, `ends?`, `semitones?`, `factor?`, `axis?`, `timing?`, `velocity?`, `seed?`, `indices?` | |
| `clip_euclidean` | `clipId`, `pitch`, `pulses`, `steps`, `rotation?`, `stepBeats?`, `velocity?`, `lengthBeats?` | Lay a Euclidean rhythm into a MIDI clip, replacing notes at that pitch |
| `clip_move` | `clipId`, `startBeat?`, `lengthBeats?`, `trackId?` | |
| `clip_set` | `clipId`, `muted?`, `locked?`, `fadeInBeats?`, `fadeOutBeats?`, `loopBeats?`, `scene?`, `startBeat?`, `color?`, `label?` | Revision and the clip |
| `clip_split` | `clipId`, `atBeat` | Both clip ids |
| `clip_duplicate` | `clipId`, `startBeat?`, `trackId?` | Clip id |
| `clip_trim` | `clipId`, `from?`, `to?` | |
| `clip_copy_to` | `clipIds[]`, `startBeat`, `trackId?`, `cut?` | The new clip ids |
| `clip_remove` | `clipId` | |

A note is `{ startBeat, lengthBeats, pitch, velocity }`, its start counted from the clip's. A controller event is
`{ atBeat, controller, value }`: `controller` is a MIDI controller number 0 to 127 (value 0 to 127) or `"pitchBend"` (value -8192 to
8191, zero the wheel at rest), and it holds until the next event for that controller. `clip_set_controllers` replaces them all at once,
like `clip_set_notes`; one controller has at most one event at a beat.
`clip_set_notes` replaces every note at once, so a phrase is one edit and one undo. `clip_transform_notes` is the same
one edit made from a rule: `quantize`, `transpose`, `scaleVelocity`, `reverse`, `invert`, `humanize` (which needs a whole `seed`, so the same call gives the same notes), `legato` (each note held until the next starts), `strum` (each chord rolled, `spread` beats apart, `direction` up or down) or `fitScale` (moves each note to the nearest pitch of `scale` in `root`, 0 for C to 11 for B), over all the notes or those at `indices`.
It is refused whole if any note would leave its range. A MIDI clip
plays into its track's MIDI input and into nothing on a track with none. An audio clip names its
file by absolute IRI and plays into the track's audio input, or straight to its fader.

A track is a mixer strip and a line of the arrangement, per
[project-format.md](project-format.md) "Tracks". Every plugin is on exactly one, and whatever
a track's chain produces reaches its fader before the master. `track_remove` is refused while
plugins are on the track unless `moveNodesTo` says where they go, so removing a track never
removes plugins as a side effect. `track_set` names the node a track's MIDI clips play into, and the node its audio clips, sends and bus
outputs arrive at, and refuses one that is not on that track.

### Parameters and transport

| Tool | Arguments | Returns |
|---|---|---|
| `parameter_set` | `nodeId`, `symbol`, `value`, `atFrame?` | |
| `parameters_set_batch` | `settings[]` | |
| `parameter_reset` | `nodeId`, `symbol` | `value`, the default now held |
| `parameter_trigger` | `nodeId`, `symbol` | `pressed`; no revision, since a press of a trigger port (a meter's Reset) changes nothing in the session. Refused for a setting, and `parameter_set` is refused for a trigger |
| `history_undo` | `whose?` (`mine` or `anyone`) | The caller's own last edit, or with `anyone` the last there is. Refused where that would lose somebody's later work, with `kind`. `revision`, `canUndo`, `canRedo`, `history` (`done` oldest first and `undone` next redo first, each edit in words) |
| `history_redo` | `whose?` | `revision`, `canUndo`, `canRedo`, `history` |
| `script_run` | `source`, `dryRun?`, `now?` | `swapped`, or the `plan` for a dry run, or the `errors` with their lines |
| `transport_play` | `fromBeat?` | Starts there; without it, at the loop's start when a loop is on, else at the beginning |
| `transport_stop` | | |
| `transport_panic` | | All notes off and all sound off to every plugin; the transport keeps running |
| `launcher_launch` | `clipId` or `scene` | Launch a clip launcher slot, or every slot in a scene, at the next launch boundary; starts the transport if it is stopped. Changes no revision |
| `launcher_stop` | `trackId?` | Stop the slot playing on a track, or every slot, at the next launch boundary |
| `launcher_quantise` | `quantise?` | Read or set the launch quantisation: none, beat, bar, 2bars or 4bars |
| `launcher_state` | | Each slot's state (stopped, queued, playing, stopping), with its scene and track |
| `transport_configure` | `tempo?`, `timeSignature?`, `loop?`, `position?` | |

`script_run` runs a Reel script, [livecoding.md](livecoding.md). It is the same operations the other tools
perform, checked as a whole first: a script with an error changes nothing and the errors come back with their line
numbers, and `dryRun` returns what the script would do without doing it.

Parameters are addressed by `lv2:symbol`, never by index. An index is a property of a
build; a symbol is a property of the plugin, and contract section 5.1 requires it to be
stable across versions.

`parameters_set_batch` exists because setting twenty parameters as twenty calls is twenty
round trips and twenty revisions.

### Project and diagnostics

| Tool | Arguments | Returns |
|---|---|---|
| `project_get` | | The project and its revision |
| `project_new` | | |
| `project_open` | `source`, `format?`, `expectedRevision` | Revision and plugin counts |
| `project_save` | `expectedRevision` | Filename, format, media count and revision |
| `status` | | Session ID, revision, track, node and clip counts, transport, whether anything is failing |
| `revision_wait` | `sessionId`, `revision` | Latest session ID and revision, with a `changed` flag |
| `session_activity` | `after?`, `wait?` | Who else is here, and the edits and messages since the caller last asked |
| `session_say` | `text` | A message to the person and every other agent |
| `diagnostics` | | Engine detail, including the last error per node |

Use the revision from `status` for project file operations. Saving requests a download
in the paired browser and keeps its recovery copy. Opening replaces the current project.
Pass inline Turtle as `source`, or send the base64 contents of a ZIP saved by Jiggy with
`format` set to `zip-base64`. The source is limited to 2,097,152 characters. Use the
studio file picker for larger projects or ZIPs with deflated entries. A plugin that fails
to load is reported as an error with the loaded and total counts and the resulting revision.

Use the cursor from `status` to call `revision_wait`. It returns when the revision
changes, or after ten seconds with `changed: false`. An older cursor returns immediately,
including a cursor from a different tab or dispatcher. A revision covers project edits.
Transport motion, selection and other editor state do not advance it. The response
provides the current revision rather than a history of individual edits, which `session_activity` gives.

If the page disconnects during a call, the bridge reports that the outcome is unknown.
After pairing again, read `status`. If `sessionId` is the same, `session_activity` with `after: 0` lists
the edits signed with your name. If it is not, the page was reloaded: inspect `project_get`
to determine whether your edit took effect.

`status` is deliberately small and cheap. An agent should call it before making changes,
which is transmission's instruction to its own clients and the reason its server states it
in the server description rather than hoping.

## Errors are located

A tool failure names what failed, where, and what would fix it. A validation failure carries
the focus node and the constraint. A load failure carries the step from contract section 3.
A conflict carries both revisions.

An agent cannot inspect a stack trace or read a log. The error message is the entire
interface to the failure, so a message that says only that something went wrong has failed
twice.

## What agents must not be able to do

The tool surface is not a general capability. An agent using it MUST NOT be able to:

- reach a plugin's user interface frame, or any origin, directly;
- bypass profile validation or integrity verification when loading a plugin;
- read or write host storage or credentials;
- construct an audio node other than through `plugin_load`.

Those are not omissions to be filled in later. A tool that offered any of them would
undo the isolation that contract sections 3.2, 9.1 and 11 exist to create, and an agent
acting on a profile fetched from an arbitrary origin is exactly the situation they were
written for.

## Open

- Whether a changeset can span a plugin load. Loading reaches the network and can fail
  slowly, which does not sit well inside an atomic operation. Probably load first, then
  apply, with the node id as the join.
- Whether `jigdaw://plugins` should federate to the catalogue live or serve only what the
  local store holds. See `docs/architecture.md`.

## A worked example

[examples/songs/glass-hours.js](../examples/songs/glass-hours.js) is a 40 bar piece for six instrument tracks, a reverb return and a glue
compressor on the master, made through these tools: `plugin_load` for each instrument and effect, `track_set` to say what plays into what,
`clip_add` for the music, `send_add` and `master_set` for the routing, `envelope_add` for the movement, and `marker_add` and `region_add` for the
sections. It was then balanced by playing it and reading the meters, and the script writes the same file the page held. It is the quickest way to
see what a whole session looks like in these operations.
