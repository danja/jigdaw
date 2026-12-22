# Desktop Jiggy and an agent that can check its work

The first development target is a question an agent should be able to answer after an edit.
“Did the bass get louder in the chorus, and did the mix start clipping?” Build that check with
the existing browser and MCP bridge before packaging a desktop application or writing a chat UI.
The same check can catch regressions while developing Jiggy.

## What runs today

[Jiggy](https://strandz.it/jiggy/) runs in a browser. The [app package](deployment.md#the-app-as-a-zip)
includes the DAW, plugin resources and a local HTTP server. Platform archives also include
Node and the server dependencies. The optional [MCP bridge](webmcp.md) lets a local client drive one paired tab over
Streamable HTTP. The tab owns the session and audio engine. Closing it ends the live session.

The phases below are proposed work. Each should leave the ordinary hosted DAW usable on its own.

## 1. Let an agent render, compare and revise

Start with an external LLM client and the development bridge. Give the agent a short passage, a
track and an audible goal. For example, bring the bass up by 3 dB over eight bars while keeping
the master sample peak below 0 dBFS.

1. Read the project revision, resolve the bars through the tempo map and record the signal
   points to measure. For this task use the bass after its fader and the master after its effects.
2. Render the passage offline from a snapshot. Apply a candidate edit to a copy through the
   dispatcher. Render again with the same sample rate, start state, lead-in and tail policy.
   Keep both previews available for listening while the live project plays.
3. Measure the actual samples. Return the range, frame count, peak and RMS in dBFS, silent
   spans and counts of non-finite samples and samples reaching full scale for each signal.
   A missing tap or failed render is an error. A captured buffer of zeros is evidence of silence.
4. Compare the results with the stated goal. A compressor on the master might absorb the
   extra level. Report the measured change on each signal and make another attempt within a
   caller-supplied limit. Stop on success, cancellation, no improvement or an exhausted budget.
5. Offer the two previews, the proposed changes and the measurements. Apply the accepted
   changes as one undoable edit against the original revision. If the song has changed,
   ask for a fresh comparison. Discarding a candidate leaves the live project alone.

Use the existing bounce path and share the analysis code between MCP and offline tests. Run
analysis outside the audio callback. Pass preview handles and compact results through MCP.
An audio-capable model can also audition a selected preview when the user permits sending it.
Keep judgments such as “the bass masks the vocal” separate from measured level changes.

For the first test use a known tone, a gain change, an unchanged control and a muted track
beside another audible track. The master alone would miss the muted track. Repeat the baseline
for generators whose state cannot be reproduced. Report variation when it could account for
the difference. A live-only input needs a recorded take before it can be compared this way.

## 2. Ship a local server and launcher

Package the Node runtime, HTTP server, browser assets and optional MCP bridge for Linux,
macOS and Windows. A launcher starts the server on loopback, waits for readiness and opens
the default browser. A second launch should find the running instance. Give the user a way
to stop it and recover a saved session after a browser crash.

Keep the bridge opt-in. Bundle its SDK with the desktop distribution, retain pairing and
origin checks, and show which client and project are connected. Reject calls for a closed or
replaced session. Keep project media and preferences outside the installation directory.
Test upgrades with an existing library and saved plugin IRIs. Keep the browser launcher
for this phase. A dedicated window would make app and tab lifecycle easier to control,
but a desktop shell would also make Jiggy responsible for distributing browser updates.
Revisit Electron if the browser blocks a specific device workflow, or if a dedicated
window or automatic updates become release requirements. Test the device workflow on
each supported OS before choosing a shell.

## 3. Cover a complete session through MCP

Track, clip, routing and transport edits already use the dispatcher. The browser
also offers comparison, preview and stem ZIP export through the same MCP surface.
The same surface can save through the paired browser and open inline Turtle or a
small session ZIP. A client can wait for a revision change and, after pairing again,
use the session ID and current revision to decide when to reread the project.

Compare the [DAW features](jiggy-features.md) with the tools an MCP client can discover.
Exercise opening a project, finding a plugin, editing notes and routing, auditioning a range,
saving, reopening and exporting stems. Include selection, transport position, metering,
revision notifications and grouped edits. Return the failing operation and a useful reason
when a request fails. An agent should be able to tell which edits took effect after a disconnect.

## 4. Add application services, starting with Freesound

Jiggy can act as an MCP server for a DAW client and as an MCP client for other services.
The local server manages service discovery, credentials, permissions, timeouts and cancellation.
Describe each service by IRI, capabilities and tool descriptions. Keep network and filesystem
work outside the real-time graph. A service failure should leave playback running.

The first service searches [Freesound](https://freesound.org/), shows the author and licence,
previews a sound and downloads a chosen file into the local library. Give the imported file a
stable address usable by the browser. The existing `clip_add_audio` operation stores a reference,
so preserve the bytes when packing a portable project. Retain the source IRI, attribution,
licence and digest with the media. Test reopening offline and moving the project to another machine.

Develop the first service in Jiggy. Move independently distributable services to a separate
repository if the interface settles. [jig-spec](https://github.com/danja/jig-spec) owns the
audio plugin contract and [Jig Essentials](https://github.com/danja/jig-essentials) owns the plugins.

## 5. Put chat beside Script

In Advanced view, Chat uses llama.cpp or Basalt and the studio's existing tools.
Jiggy defaults to Basalt at `127.0.0.1:8081` with the `glimmer` model.
The tab explains what gets sent and shows the project's name and starting revision when a
turn begins. The transcript shows each tool call and result. Stop chat cancels the model
request and prevents new tool calls. An edit that already ran stays in the project.

Chat shows proposed edits and file actions before running them. Hear before and
Hear after play the latest measured comparison. Use Apply or Skip to decide on
the proposed call. If the project changes during review, ask for a new proposal.
Use the studio Undo button after applying an edit.

Enable **Include selection and time range** to attach the displayed context snapshot
to a prompt. It includes the project title and revision, selected item IDs and the
current time selection in beats. It also indicates whether looping is enabled.
The option starts off, and the context itself contains no note bodies or audio.

Chat displays reply text as it arrives. It waits for the model to finish the
response before it can run any tool call in that response. An interrupted or
incomplete reply leaves the displayed text but does not run its pending calls.
The adapter reads the Chat Completions stream and assembles tool-call arguments and IDs.
[llama.cpp server documentation](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md#post-v1chatcompletions-openai-compatible-chat-completions-api)

Keep provider credentials in the local service and make project-linked history optional.

An end-to-end request might be “Find a rimshot, put it on the offbeats, then play me the
chorus with and without it.” The user can hear the change before keeping it.

## 6. Let a remote band work on one song

Several agents and one person can already share a session on one machine
([webmcp.md](webmcp.md#several-agents-on-one-session)): names, one log, turns and an undo that keeps to its own.
The steps below take that to several machines, and each member's name and messages go with it.

Use the [collaboration design](collaboration.md) for a band of three or four. Each player
has a local project replica and audio engine. Exchange edits through the room and transfer
recorded takes and samples separately. A guitarist can upload a take while the drummer edits
the next verse. Keep monitoring and transport local unless the players opt into following a leader.
Playing together in real time over the network would require a separate latency design.

Give each person and agent an identity and room permissions. Keep the local MCP bridge on
loopback. An agent can audition a private mix while the band works. Recheck its source revision
before sharing the change and follow the room's undo policy. Test concurrent edits, missing
media and a reconnect during an agent render. Every member should converge on the same song
and be able to save an ordinary [Jiggy session](project-format.md).
