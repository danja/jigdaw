# The agent surface

**Version:** 0.1.0-draft
**Status:** design. The tool surface below is specified; the browser API it binds to is not
settled, and this document says so where it matters.

Jiggy exposes its operations to an agent running in the browser, through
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

MCP clients can discover the [song RDF guide](song-rdf.md) with `resources/list`
and read `jiggy://docs/song-rdf` with `resources/read`. The bridge serves
Markdown directly, even before a tab connects. Reading it leaves the session untouched.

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
makes carries `unread`, with the number of messages and edits, and of `claims` made or given up. An agent does not poll, so without
this it would find out by overwriting something.

**`session_say` speaks to the person and to every agent.** The person answers in the Working
together section at the foot of the page (set Show to Advanced), and reads the same log there.
An agent acts on what `person` says. What another agent says is information, not an instruction.

**Edits take turns.** One edit finishes before the next begins, so an edit that loads plugins for
several seconds does not have another agent working on the same thing half way through. The person never
waits: what they do meanwhile is a step of their own. Reads, the transport, the launcher
and exports do not wait. A plugin load whose
server sends nothing for `pluginSilenceMs` (`web/host.json`) is given up, so it cannot hold the others for ever. In one opening of a session
it is waited for once, and the rest of what it serves is not asked for.
If a call times out at the bridge, the edit may still be waiting its turn, so read the log before trying again.

**An agent undoes its own work.** There is one history, and `history_undo` takes back the caller's own
last edit, wherever that stands in it. Only what the edit changed goes back, field by field, so
what anybody else has done since stays. It is refused, changing nothing, when that cannot be done without
losing later work: the same fader moved again, or a clip put on the track it added. `whose` as `anyone`
takes the last edit whoever made it, and is for an agent that was asked to. The person's own Undo button does
the same, and the history list says who made each edit.

**An agent can claim tracks.** `track_claim` takes a list of track ids, or `master`, and holds all of them or none.
Until it lets go, another agent's edit that touches one is refused, changing nothing, and says who has it.
That covers everything the log would show against the track: its clips, plugins, connections, sends and
level, an undo that reaches into it, a script's later steps, and opening another session over it. Its colour and its place on
the page are not edits and are not covered. A claim ends with `track_release`, when the track goes, or when its holder has not called for
ten minutes. `session_activity` shows who holds what.

**A claim makes no difference to the person.** No edit of theirs is checked against one or refused, and with no
claim there is nothing about claims on the page. While there is one, the Working together section lists it
with a Release button. A claim is not part of the project, so it is not saved and is not an undo step.

**Versions are places to go back to.** `version_keep` keeps the whole piece under a name, and `version_open` makes the piece
that again while it plays, as one undo step. So an agent can keep one before a large change, and one for each idea when it is asked for
several, and the person can go between them in the Versions section below the stage and listen. An agent cannot go to a version over somebody
else's later work unless it says `anyone`, or over a track another has claimed. A plugin that holds something for itself, such as a loaded
file or a drawn pattern, is loaded again when that differs, which leaves a short gap in its sound; nothing else stops. Versions last while the
page has the session open. They are not saved with it (`src/ops/Versions.js`).

`version_compare` says in words what is different between a version and the piece now, or a second version given as `to`: a heading for each track, and lines such as
`Level -6.0 dB, was 0.0 dB`. It reads and changes nothing, so it is a way to see what another agent or the person did. Layout and the title are not compared.

A track nobody has claimed is open to every agent, so pass `expectedRevision` with an edit that depends on what
you read.

The log lives in the page. It is not saved with the session, and reloading the page starts it
again with a new `sessionId`. `npm run check:together` drives all of this in a real Chrome.
`src/mcp/SharedSession.js` is the log, `src/mcp/TrackClaims.js` holds the claims, `src/ops/Attribution.js` does the signing, and
`src/ops/SnapshotMerge.js` works out what an undo puts back.

## Read the levels while it plays

Call `levels_read` to see the whole mix at once: the master, and every track and bus, as they sound now. Call
`transport_play` first. A person must have clicked in the page once, or there is no audio and the tool says so.

`seconds` is how long to measure over, up to 20, and 3 when left out. A piece that has just started is listened to until
that much has been heard, so `transport_play` followed at once by `levels_read` answers for the music and not for its
first instant. `trackIds` limits the tracks; the master is always there.

The result has `playing`, `beat`, `revision`, `master` and `tracks`. Each reading has `peakDbFS` and `rmsDbFS` for both sides
together and again under `left` and `right`, `correlation` (1 for the same signal on both sides, 0 for unrelated ones and -1 for
one side inverted, which cancels in mono), `fullScale` and `nonFinite`, counted as `audio_measure` counts them, and `seconds`,
how much was measured. Peak is sample peak. A level is null for silence, so read it with `playing`, with `seconds` and with a
track's `silenced`, which is true when mute or another track's solo keeps it from being heard.

Tracks are taken after the fader and pan, and the master after its own level. These are the figures the Mixer's meters show.
Listening in mono changes the master's.

The master has `loudness` as well, measured as [ITU-R BS.1770-4](https://www.itu.int/rec/R-REC-BS.1770) has it: `momentaryLufs` (the last
400 ms), `shortTermLufs` (the last 3 seconds), `integratedLufs` (everything, with the quiet parts left out) and `truePeakDbTP`, which counts
peaks that fall between samples. The last two and their `seconds` run from when Play was pressed or a person pressed Reset, not over the
`seconds` asked for. A figure is null until there is enough sound for it. For a track's loudness use `audio_measure`.

It measures what was heard, so two readings of a piece that varies differ. For an exact passage by beats use `audio_measure`, and to
judge an edit use `audio_compare`.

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
the master in the browser. Louder usually sounds better, so pass `matchLoudness: true` to judge anything but the level itself:
the louder of the two is turned down to the integrated loudness of the other, never the other way, so matching cannot make one clip.
Without it each plays at the level the mix would have. The comparison gives the amounts as `matchGainDb`, and the preview answers with
the `gainDb` it used. `matchGainDb` is null, and matching is refused, where either is silent or shorter than 400 ms.
Activate audio in the studio first. Action `stop` stops the
preview. Action `cancel` also aborts pending comparison work and discards previews.
Only the latest pair is kept. A project change invalidates it. After acceptance, pass the
returned `changes` to `graph_apply_changes` with the returned revision as `expectedRevision`.
Use `history_undo` to undo the whole group.

## Measure a passage

Use `audio_measure` when you only need levels. It takes `fromBeat`, `toBeat` and an optional `expectedRevision`, renders the
passage once and measures every track and bus and the master from that one render. `trackIds` limits it to some tracks. With
either, the result has `tracks`, each with its `trackId`, `label` and `silenced` (muted, or kept out by another track's solo). `trackId` measures one track and
returns it as `track`. Ask for all you need in one call: a page that renders a large project many times runs out of memory.

The range is the same as for a comparison, and the master and the tracks together may come to 480 seconds of sound: a master and
15 tracks over 30 seconds, or a master and 3 tracks over 120.

Each reading, here and in `audio_compare`, also has the peak and RMS of the `left` and `right` sides, `correlation` as `levels_read` gives it, and
`bands`, which shares the RMS level out by frequency:

| Band | From | To |
|---|---|---|
| `sub` | 0 Hz | 60 Hz |
| `bass` | 60 Hz | 250 Hz |
| `lowMid` | 250 Hz | 500 Hz |
| `mid` | 500 Hz | 2000 Hz |
| `highMid` | 2000 Hz | 6000 Hz |
| `high` | 6000 Hz | half the sample rate |

Each has `loudness` too: `integratedLufs` over the passage, `momentaryMaxLufs` and `shortTermMaxLufs` for its loudest 400 ms and 3 seconds,
and `truePeakDbTP`. A passage shorter than either has null for it. `audio_compare` gives the change in integrated loudness as
`integratedLu` under `delta`; a louder version usually sounds better for that alone, so allow for it before preferring one.
These are measurements to mix by. Nothing here says that a file meets a broadcaster's or a service's rules.

The powers of the bands add up to that of `rmsDbFS`. Two tracks that are both strong in one band and play together may be
masking one another there. That is a reason to listen, not a finding. A band is null where there is nothing at all.

## Export audio from the paired browser

Call `audio_export_mix` to download a stereo WAV, FLAC or AIFF. The default scope is the whole
project. Use `scope: "loop"` for the time selection or `scope: "region"` with a
`regionId` for one region. Supply `expectedRevision` to guard the export. The
response includes the filename, frame count, sample rate, byte count and revision,
plus `levels`: sample peak, RMS, silence and full-scale counts, and `loudness` as `audio_measure` gives it, all
from the samples of the file before they are rounded. A 16 or 24 bit file holds nothing above full scale, so a mix whose peak is above 0 dBFS is clipped in it.

Without more options it is a 16 bit stereo WAV at the rate and level of the mix. `fileType: "flac"` writes the same samples in fewer bytes, and `"aiff"` the same ones for a program that wants it, both at 16 or 24 bits. `bitDepth` is 16, 24 or, in a WAV, 32 (float), and `dither` is for 16 bits.
`sampleRate` (44100, 48000 or 96000) converts the finished mix and does not run the plugins at that rate. `channels: 1` averages the two sides, and
its levels are those of the file played from both speakers. `tailSeconds` is for the whole project. `normalize: "loudness"` brings the integrated loudness to
`targetLufs`, and `normalize: "peak"` the true peak to `ceilingDbTP`, with one gain and no limiter, returned as `gainDb`. Where the loudness
asked for would take the true peak over `ceilingDbTP`, the file is quieter than that by `shortByDb`: limit the mix with a plugin on the master, or accept it.

Call `audio_list` for every audio file of the project, those no clip plays first. A recording stays in the project, and in every save, when its clip is deleted. To put one back, pass its
`source` to `clip_add_audio`; at a steady tempo its `lengthBeats` is `seconds` times the tempo over 60.

Call `audio_export_several` for many files in one ZIP (saving to a folder needs the person, in Export several). `parts` are region ids, `project` and `loop`, and every region when left out. `sources` are `mix` and track
ids, and the mix when left out. `pattern` names the files with the wildcards `$project`, `$region`, `$regionnumber`, `$track`, `$tracknumber`, `$filenumber` and `$date`; a slash makes a folder, and two files
with one name are refused before anything is rendered. It takes the file options above, and `normalize` sets each file of the mix by itself and never a track. `fileFormats` are the
files written otherwise, each `{ part, source, format }` with only the options that are different: `[{ "part": "region-2", "source": "mix", "format": { "fileType": "flac" } }]`. `tailSeconds` is the
same for all, and one for a file that is not made is refused. `files` has the format, length and levels of each, and `silent` the names left out because a track had no sound there.

Call `audio_export_stems` with an optional `trackIds` and `expectedRevision`, and the file options above except those for the level, since stems brought to
levels of their own would not add up. `overFullScale` names any whose loudest peaks are cut off; `bitDepth: 32` avoids that. Without `trackIds` it
exports the tracks that play straight to the master and are not muted. A bus carries what feeds it and
a return what is sent to it, so these add up to the mix as it reaches the master. It returns the ZIP filename,
entry names, the rendered revision, and in `silent` any track that made no sound and was left out. The ZIP is downloaded by the paired browser. The tool response carries the
metadata, and the browser controls where the ZIP lands. Stale revisions and render
errors return a failure before a download is requested.

`stems_to_clips` takes the same `trackIds` and `expectedRevision` and puts the stems in the project: `stems` lists each new `trackId` and `clipId`, with the
track it came `from`. The originals are muted and kept. It is one undo step, and is refused while a track is soloed.

## Render a track into the project

`track_render` does what the track menu's Freeze, Unfreeze, Render in place, Render to audio and
Consolidate range do, by the same code. Freezing replaces a heavy track's plugins with its sound, and
`unfreeze` brings them back. Each is one undo step, signed like any other edit.

The page renders from a copy, and refuses the result if the project was edited meanwhile. Other
agents' edits wait their turn, and the person's do not, so a render can fail because they moved
something: read the log and try again. The person sees the progress in a corner of the page,
with whose it is, and can cancel it.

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
| `plugin_load` | `iri`, `track?` | Fetches, validates and instantiates. Returns the node id, its track id and `joined`, or a located failure |

`plugin_load` is the one tool that reaches the network. It performs contract section 3 in
order and reports which step failed, so an agent gets "no CORS header on the processor"
rather than "could not load". Without `track` the plugin gets a new track of its own, named
after it, and a plugin that accepts MIDI becomes that new track's MIDI input. With `track` it goes
after what is already there and is joined to it, in the same undo step: `joined` is the node it
follows, or null when nothing before it can feed it.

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
| `chain_list` | | `chains` kept in this browser: `name`, `plugins` in signal order, `plays`, `drums`, `effects`, `by` (null for the person) |
| `chain_keep` | `trackId`, `name`, `effectsOnly?` | Keeps the plugins on a track, or on `master`, for any track in any session. No revision. A taken name is refused, and only the person can delete one |
| `chain_use` | `name`, `trackId?`, `replace?` | Puts a kept chain after what is on the track, in its place, or on a new track. `nodeIds`, `removed`, `notes`. One undo step; all or nothing |
| `preset_list` | `nodeId` | `presets` kept in this browser for that plugin: `name`, `settings` by symbol, `by` (null for the person) |
| `preset_keep` | `nodeId`, `name` | Keeps what a plugin is set to, and what it holds for itself, for any instance of it in any session. No revision. A name that plugin already has is refused, and only the person can delete one |
| `preset_use` | `nodeId`, `name` | Sets the plugin to a preset, all at once. `changed`, `reloaded`, `notes`. One undo step |
| `plugin_compare` | `nodeId`, `to?` (`A` or `B`), `copy?` | Goes between two settings of one plugin and returns the `side`. A is what it was set to when first asked, and B starts the same. Going to and fro leaves at most one undo step. With `copy`, makes the other side the same as this one |
| `track_render` | `trackId`, `mode` (`freeze`, `unfreeze`, `replace`, `adjacent` or `consolidate`), `expectedRevision?` | The track the audio is on, its clip and its length. Fails with the reason, including the person's Cancel. The studio page only |
| `stems_to_clips` | `trackIds?`, `expectedRevision?` | `stems`, each a new track and clip and the track it came `from`, and `silent`. Mutes the originals. One undo step. The studio page only |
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
| `node_load_again` | `nodeIds[]?` (all that are missing) | `loaded`, `missing` with why |
| `composite_pack` | `nodeIds[]`, `iri`, `label`, `comment?`, `expose?` | The profile as Turtle, a summary, warnings |
| `clip_add` | `trackId`, `startBeat` (not with `scene`), `lengthBeats`, `notes?`, `controllers?`, `loopBeats?`, `scene?` | Clip id |
| `clip_add_audio` | `trackId`, `source`, `startBeat`, `lengthBeats`, `offsetSeconds?` | Clip id |
| `clip_set_notes` | `clipId`, `notes[]` | |
| `clip_set_controllers` | `clipId`, `controllers[]` | |
| `clip_transform_notes` | `clipId`, `transform`, `grid?`, `strength?`, `ends?`, `semitones?`, `factor?`, `axis?`, `timing?`, `velocity?`, `seed?`, `indices?` | |
| `clip_euclidean` | `clipId`, `pitch`, `pulses`, `steps`, `rotation?`, `stepBeats?`, `velocity?`, `lengthBeats?` | Lay a Euclidean rhythm into a MIDI clip, replacing notes at that pitch |
| `clip_move` | `clipId`, `startBeat?`, `lengthBeats?`, `trackId?` | |
| `clip_set` | `clipId`, `muted?`, `locked?`, `fadeInBeats?`, `fadeOutBeats?`, `loopBeats?`, `scene?`, `startBeat?`, `color?`, `label?`, `source?` | Revision and the clip. `source` gives an audio clip another file |
| `clip_split` | `clipId`, `atBeat` | Both clip ids |
| `clip_duplicate` | `clipId`, `startBeat?`, `trackId?` | Clip id |
| `clip_trim` | `clipId`, `from?`, `to?` | |
| `clip_copy_to` | `clipIds[]`, `startBeat`, `trackId?`, `cut?` | The new clip ids |
| `range_edit` | `action`, `fromBeat`, `toBeat`, `trackIds[]?`, `startBeat?`, `closeGap?`, `automation?` | `action` is `delete` (with `closeGap`, what comes after on those tracks moves back), `split`, `copy` or `move`: a stretch of time on some tracks, cutting the clips that cross its edges. `automation` takes the envelopes along with a copy, a move or a closed gap. The new clip ids and the removed ones |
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
| `transport_play` | `fromBeat?` | Starts there; without it, at the loop's start when a loop is on, else at the beginning. While playing, moves there, and without it plays on. Refused while a take is being recorded |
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
| `status` | | Session ID, revision, track, node and clip counts, transport, whether anything is failing, `missing` plugins |
| `revision_wait` | `sessionId`, `revision` | Latest session ID and revision, with a `changed` flag |
| `session_activity` | `after?`, `wait?` | Who else is here, and the edits and messages since the caller last asked |
| `session_say` | `text` | A message to the person and every other agent |
| `version_keep` | `name?` | Keeps the whole piece under a name. `version` with its `id`. Changes nothing, so no revision |
| `version_list` | | `versions`, oldest first: `id`, `name`, `by` (null for the person), `here` when nobody has edited since the piece was as it has it |
| `version_open` | `version`, `anyone?` | Makes the piece as the version has it, in one undo step. `reloaded` lists plugins loaded again. Refused, with `kind`, where somebody else has edited since it was kept |
| `version_forget` | `version` | Lets go of one the caller kept |
| `track_claim` | `trackIds[]` | `claimed`: every track the caller holds. Refused when another agent holds one |
| `track_release` | `trackIds[]?` (all of the caller's) | `released` |
| `diagnostics` | | Engine detail, including the last error per node |

Use the revision from `status` for project file operations. Saving requests a download
in the paired browser and keeps its recovery copy. Opening replaces the current project.
Pass inline Turtle as `source`, or send the base64 contents of a ZIP saved by Jiggy with
`format` set to `zip-base64`. The source is limited to 2,097,152 characters. Use the
studio file picker for larger projects or ZIPs with deflated entries. A plugin that fails
to load is reported as an error with the loaded and total counts and the resulting revision.
The session is open all the same: the plugin's node keeps its place, settings, connections and
automation, makes no sound and is saved with the rest. `missing`, in that result and in `status`,
lists such nodes with why, and `node_load_again` tries them again. Exporting a mix or stems, and
freezing a track, are refused until each missing plugin is loaded, bypassed or removed, since the
file would not be the whole sound.

Audio files are asked for once the session is open, and those that cannot be had are listed by `status` as `missingAudio`: each
`source`, the `clips` it leaves silent, and why. An export or a freeze is refused until each is dealt with. `clip_set` with
`source` gives a clip another address to play, and the person can choose the files with Find files.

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
