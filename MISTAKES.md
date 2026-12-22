# Mistakes

What happened, root cause, prevention. Newest first. A lesson that applies beyond its one
instance is promoted to [CLAUDE.md](CLAUDE.md) ("Lessons kept from the mistakes log") and its
entry is removed from here; a fix held by a test alone is dropped. Cleared on 2026-10-12 from a
346 line file, and everything it held is in CLAUDE.md.

## An undo step held whatever happened while it ran (2026-12-22)

A group was recorded by switching recording off for everybody until it ended. Loading a plugin takes seconds, so a fader
the person moved meanwhile became part of the agent's step, and an edit made while a trial sound loaded was not recorded at all. Undo
also restored whole snapshots, so no step could come out from under another. State that belongs to one caller was kept in
one place for all of them. The step now travels with the call: `grouped` and `withoutRecording` hand fn the dispatcher to
work through. The fakes in the web tests handed back nothing and so passed with the wrong one in use; they now refuse it.

## An MCP master plugin received no mix

The studio added a master input after loading its first effect. The MCP path used
the raw loader, which added the node without connecting incoming tracks. A −6 dB
parameter edit therefore made no difference to the WAV. The dispatcher now has a
shared master insertion option. The song trial measures two master effects in the
exported signal.

## Recovery skipped sessions with only audio tracks

The autosave guard counted plugin nodes to decide if a session was empty. After printing
tracks to audio and removing the plugins, unsaved recordings no longer got a recovery
copy. The guard now also checks tracks. The recovery test exercises a session with tracks
and zero plugins.

## Pulling Jiggy removed nginx includes (2026-12-22)

The Jiggy pull removed two nginx configuration files still included by the live server and the
vocabulary files they served. The running nginx workers kept serving Jiggy, but the vocabulary
returned 404 and the Jig Essentials installer stopped at `nginx -t`. Install the snippets under
`/etc/nginx/snippets` and the vocabulary under `/var/www/jig-vocab` so checkout changes cannot
remove them. Test nginx after changing its includes or their targets.

## Mirror installer stopped at the nginx include (2026-12-22)

The staged installer used `include` as an awk variable. Gawk reserves that name, so activation
stopped before the new routes went live. Use `snippet_line` and exercise the awk command against
a sample server block before uploading a new release. `bash -n` only checks the shell syntax.

## Editing the master chain lost its input (2026-12-21)

Adding a second master effect tried to read a track label for the master. Moving or removing
the first effect also left the mix pointing at the old first node or at nothing. The master has
its own label and its input is implicit. Test the input after each edit on both a track and the master.

## The Essentials snapshot went stale (2026-12-21)

I copied plugin files into Jiggy when the public origin returned 404. The source checkout changed while
the copy stayed put. The collection now publishes its own index and Jiggy compares profile digests before
offering an update. The directory tests use host fixtures and consume the published index format.

## A colour stripe put every lane 4px right of the ruler (2026-12-19)

**What happened.** The track colour was drawn as `border-left: 4px` on each timeline row. The ruler, the loop row, the
playhead and Fit all place themselves from the header width alone (`--head`), so every clip sat 4px right of its beat on the
ruler, a click on the ruler or a loop drawn there was a sixth of a beat off at the default zoom, and Fit overflowed by the same
4px. 1538 interface tests passed throughout; it was found by measuring `getBoundingClientRect` of a lane and the ruler in Chrome
while checking Fit at phone width.

**Root cause.** Several boxes kept in line by one shared value, and a decoration added width to one of them. The failure CLAUDE.md
names first (two places that must agree, with nothing connecting them), in CSS, where there is no layout in a test to notice.

**Prevention.** The stripe is an inset shadow in the sticky header, which takes no width. `tests/web/TrackStripe.test.js` refuses
a left border, margin or padding on any rule for a track row or its body, mutation tested by putting the border back. A layout
check in Chrome measures alignment, not only whether a control is on screen.

## An offline AudioParam that applied everything at once hid a read-back bug (2026-12-19)

**What happened.** `OfflineParam` in `src/testing/OfflineHost.js` applied every `setValueAtTime` immediately, whatever its time,
and the offline clock never moved from 0. A WAM host calling `setParameterValues` then `getParameterValues` was told the new value
in every test, and in Chrome is told the old one until a quantum renders (measured). A trigger press offline looked right however
it was timed, and the first browser measurement found it read in two quanta.

**Root cause.** A fake more permissive than the real thing, the failure CLAUDE.md names; this one was in the clock, not the port.

**Prevention.** The fake keeps a timeline read once per quantum, the clock advances, a node starts on it, and it refuses a negative
time and a non-finite value. `tests/testing/OfflineHost.test.js` holds it, mutation tested both ways.

## A test wrote a file into the tree and a guard read it after it was gone (2026-12-19)

**What happened.** "uses no em dashes" failed about one full run in four. The cause was not an em dash: `tests/server/cors.test.js`
published a key at `web/keys/route-test.ttl` for its length, and the guard, walking untracked files, listed it and then read it
after it was removed (`ENOENT`, reported under the em dash test's name).

**Root cause.** A test's scratch file inside the repository, which every tree-walking guard sees.

**Prevention.** `bin/serve.js` reads keys from `JIGDAW_KEYS_DIR` when set, and the test publishes into a temporary folder. When a
flaky guard fails, keep the run's whole output and read the error before rerunning: the summary line named the wrong thing.

## A `--help` flag that was not one regrew 69 tracked files (2026-10-26)

**What happened.** Looking for the options of `bin/build-gallery.js`, `node bin/build-gallery.js --help` ran the whole build: it
retook all 35 screenshots and rewrote every panel page and `web/gallery.html`.

**Root cause.** The script parses only `--shots`, `--no-shots`, `--width` and `--height`, and runs on any arguments. Asking a
generator for help is running it.

**Prevention.** Read a script's header for its options before running it with a guess. The regeneration was due anyway (the new
plugin needed its shot), so nothing was lost, but it was not chosen.

## 2026-10-26: Add in the chooser failed before anything had been heard

**What happened.** Pressing Add in the Add a track chooser, as the first thing done in a fresh page, failed with "Cannot read properties of null (reading
'grouped')". Hear first, then Add, worked, which is the order every earlier check used.

**Root cause.** `ctx.dispatcher` does not exist until the first thing that needs sound asks for it (`ctx.runtime.ensureRunning()`). Add, now run as one
undo group, used `ctx.dispatcher` directly, where it used to reach it through `loadPlugin`, which started the engine itself. The test stand-in gave the
code a dispatcher from the start, a stand-in more permissive than the page.

**Prevention.** The stand-in's dispatcher is null until `ensureRunning` is called, as in the page, and a test adds before hearing; removing the call
fails four tests. Found by a real click on a freshly loaded page, which is the first step a person takes.

## 2026-10-26: A pad set only one of its two controls

**What happened.** The new Feel pad moved the across control and left the up control where it was. Every unit test passed, including ones that
dragged the pad and checked both values. A real drag in Chrome set density to 0.9 and left variation at 0.35.

**Root cause.** The pad sent the across value, then read its own state to send the up value. In the page, sending the first value makes the
rack redraw, and a redraw pushes every port's last value back through `panel.update()`, including the up port's old one, so the pad's state was
overwritten between the two sends. The tests used an `onChange` that did nothing, a stand-in more permissive than the real one, which never
redraws (CLAUDE.md, "a fake more permissive than the real thing").

**Prevention.** Both values are worked out before either is sent, and `tests/ui/Pad.test.js` has an `onSet` that pushes old values back the way
the rack does; reverting the fix fails exactly that test. Checked with a real drag. Any widget that sets two things at once should be tried against
a host that echoes, since the echo is where the second write goes wrong.

## 2026-10-26: The first track's name field said "Track 0"

**What happened.** The track editor in the dock showed "Track 0" as the placeholder of the first track's name field, while its heading said "Track 1". Found
by looking at the page after building the start screen, not by a test.

**Root cause.** `web/app/Dock.js` named the default by passing a copy of the track, `{ ...track, label: null }`, to a helper that finds the track's place with
`indexOf`. A copy is not in the list, so `indexOf` said -1 and the label was `Track ${-1 + 1}`. Every first track was affected, and nothing drew it into a test
because the dock's wiring has no unit test and the label helper was right for what it was given.

**Prevention.** The index is now taken from the track itself. The general point is the old one: a helper that locates a thing by identity is wrong for a copy of
it, and the wrong answer is a plausible one. Checked in Chrome, where it showed.

## 2026-10-24: Splitting a module left guards reading text that had moved

**What happened.** Seven large source files were split along their seams (the agent tools, the dispatcher, the project model, the engine, the
piano roll, the rack and the project reader), keeping each old module as the front door. The unit tests of behaviour stayed green. Five guards that
read source text failed: the tool count and the parity check read only `src/mcp/tools.js`, three checks on the page read `web/app/Rack.js` for
`drawSlot`, a Rec MIDI check wanted `ctx.midiRecord.capture(` in the file that now only calls the slot drawer, and the foreign-plugin mark was
looked for in a file that no longer drew it. One more slip was found only by the piano roll tests: a moved line still named `band`, not `g.band`.

**Root cause.** Each guard named the files it read, so it was exactly as wide as the list when it was written (CLAUDE.md, "a guard is only as
wide as the list it walks"). A move by search and replace of a closure's variables also leaves a bare name where an accessor belongs, and a
syntax check does not see it.

**Prevention.** The tools guards read `tests/mcp/toolsSource.js`, which walks `src/mcp/tools/`, and the tool count now also checks that the
declared names are the names `createTools` builds, so a group file left out of the front door fails. After a split, run the whole suite and then
the real page: a real drag in the roll and a launch were done in Chrome, and `/tmp`-style undefined-name scans of the moved files were run.

## 2026-10-22: A scale test passed only because the machine was slow

**What happened.** The test for snapping a dragged note pressed the same note twice and passed. Rerun on a
faster moment it failed: two presses on one note within 400 ms are a double click, which removes the note, so
nothing was sent.

**Root cause.** The roll reads the real clock for its double click window and the test did not inject one, so the
result depended on how long the first press took to render.

**Prevention.** A test of the roll that presses one note twice passes a `now` that moves on each read. It was run
three times to see it stay green.

## 2026-10-22: A roll gesture with no release committed beside the next one

**What happened.** Found in real Chrome while checking the rubber band. A press on the note roll listens for
`pointerup` on the document and nothing else. A press whose release never arrives (a touch ended by
`pointercancel`, a scripted drag that stopped early) stays listening, so the next gesture's single release
committed both: two identical notes at one start and pitch.

**Root cause.** Each gesture owned its listeners and removed them only on `pointerup`. No path existed for a
gesture that ends any other way.

**Prevention.** One `abandon` handle: a new press, `pointercancel`, `show` and `hide` drop the gesture in
progress without committing it. `tests/ui/PianoRoll.test.js` covers the cancel and the replaced press, and
fails with the abandon-on-press line removed.

## 2026-10-21: Add track threw in an empty session

**What happened.** The new `onAddTrack` in `web/app/Arrangement.js` called `edit()`, which reads
`ctx.dispatcher`. That is null until `ctx.runtime.ensureRunning()` has run, which is on the first plugin
load. Every other arrangement handler needs a track, so a dispatcher already exists; this was the first
reachable with none. Both clicks threw `Cannot read properties of null (reading 'apply')` and nothing
happened. 800 unit tests passed, because they hand the toolbar a recorded handler and never build the page.

**Root cause.** A handler wired into a page that can be in a state the others cannot: no session started.
Found by clicking it in Chrome on an empty page.

**Prevention.** A handler reachable with no tracks awaits `ensureRunning()` first. Nothing checks it, since
no test builds `createArrangement` with a null dispatcher; a click in a fresh page is the check.
