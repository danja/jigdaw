# Mistakes

What happened, root cause, prevention. Newest first. A lesson that applies beyond its one
instance is promoted to [CLAUDE.md](CLAUDE.md) ("Lessons kept from the mistakes log") and its
entry is removed from here; a fix held by a test alone is dropped. Cleared on 2026-10-12 from a
346 line file, and everything it held is in CLAUDE.md.

## 2026-12-26: A feedback loop that played could not be exported or opened again, and was silent in Firefox

A loop was accepted when its plugins said they held at least 128 frames. Three things were wrong with that. Latency inside a plugin is not a `DelayNode`, and Firefox is silent for
a loop without one, as the standard says; Chrome plays it, and only Chrome was ever tried. A plugin says a latency that depends on its settings only once it runs, so the copy an export
is made from, and a session just opened, had none yet and the loop was refused. And the refusal took every connection, clip and marker with it, since they are applied as one change.
The tests set the latency by hand before making the loop, which no real plugin does. Prevention: the engine puts a delay in every loop, what was accepted before is not judged again
when it is put back (`restoring` in `src/ops/OpDispatcher.js`), and `npm run check:alignment` exports a loop through a real plugin. A rule quoted from a standard is tried in more than one browser.

## 2026-12-26: A button half as tall as a thumb needs, reported as finished

Compare with a saved file was put in the Versions section 21 pixels high on a phone, where 44 is the rule, and `npm run check:versions`, which measures every button there, was
not run. The checks that were run measured the new dialog and not the button that opens it. It was found a round later, when the section was changed again. Prevention: before a change to the page is
called done, `grep -l '<id of the section>' bin/check-*.js` names the checks that look at that section, and all of them are run.

## 2026-12-26: A test failed one time in six, and the fake was at fault

`tests/testing/OfflineHost.test.js` now and then said `Unknown processor "probe"`. `OfflineHost.addModule` told two loads of one module apart by
the time in milliseconds, so two within one millisecond had one address, the second came from the cache and registered nothing. Any test that makes
several contexts could meet it. Now it counts the loads. Prevention: the test holds the clock still and loads three times. A failure that goes away on a second run
is looked into and not run again.

## Two exports of one piece could differ: the notes at beat zero raced the render (found 2026-12-26)

`tick(0)` posted the first notes to the plugins and `startRendering` was called at once. A render does not wait for messages, so the first blocks could be over before
the notes came: 1152 frames late in one render measured, and up to half of the renders of a piece differed from the first. Every later note is posted a lookahead ahead, so
only what is at beat zero was ever late, and a piece beginning on beat one gave ten equal renders of ten. No check rendered the same thing often: each had compared two. It was
found by a byte comparison that passed the first time and failed the second. Prevention: the render waits for an answer from the worklet's thread (`messagesDelivered` in
`src/engine/RenderPace.js`), and `npm run check:export` compares twelve renders. A comparison that fails now and then is a finding about the thing compared, not a flaky check.

## Ferrite began every render with a burst, and could not be rebuilt (found 2026-12-25)

Its amp model is settled on silence before it is heard, but the model writes its output into the buffer it was given, so from the second pass on it was
settled on its own output: the first few milliseconds were off by 0.087 at a signal of 0.4. Its own tests let it run before measuring. The one-line fix then
failed `check-wasm-abi`, and so did the old source: under a newer rustc, a bounds check in `jig_process` led through std's panic code to an allocator that can
grow memory. The committed module had passed because of the compiler that built it. Prevention: `tests/host/pluginStart.test.js` plays each plugin at once and again when settled, and
Ferrite has an allocator over a fixed block, with no `memory.grow` in the module for any compiler to leave a path to.

## Removed plugins kept their WebAssembly memory (found 2026-12-25)

The 125th plugin loaded in a page failed with "Cannot allocate Wasm memory", however many had been removed. messaging.md says `dispose` means release
everything. Most processors only went quiet, and ten did not answer it at all. Chrome frees a memory when nothing holds the exports or a
view of the buffer; returning false from `process()` does not do it. No test removed a plugin and looked at what was left. Prevention: `tests/host/pluginRelease.test.js`
walks every plugin with a module, and `npm run check:renders` swaps 200 of them in Chrome. Its first version called a method the engine does not
have and failed for that, which looked like the failure it was written to show: read why a new test is red.

## Opening a piece kept the last one's regions, tempo and master (found 2026-12-25)

Opening Harbour Lights over a piece with a region said "region already exists: region-1" and brought in no notes and no connections: only nodes and tracks
were cleared, and everything after the plugins is one change, refused whole. Without a clash it was quieter, and the last piece's markers, loop, tempo and
master automation played on under the new one. The check that reopened the song had opened it on a blank page. Prevention: what is cleared is worked out from
an empty project and not from a list, and `tests/ops/OpenProject.test.js` opens a piece over one that holds everything. Test opening over something.

## A page could render only a few times (found 2026-12-24, fixed 2026-12-25)

A piece of 25 plugins failed at its fourth render with "Cannot allocate Wasm memory", and memory was not what had run out. Chrome allows about 125
WebAssembly memories in a page, of 64 KB or of 6 MB alike, and keeps those of a finished `OfflineAudioContext`; waiting and collecting garbage were both
tried first and freed none. Prevention: a render runs in a frame that is removed after it, and `npm run check:renders` makes more renders than the limit
allows. When a limit is met, vary the size and the count apart before believing the error message.

## A recovery copy refused an agent's work (found 2026-12-24, fixed 2026-12-25)

It wrote what each plugin holds into the project, which moved the revision, so a measurement or export under way was refused as changed. Nothing had been
edited. Prevention: a copy goes from the plugins to the file (`tests/web/SessionPack.test.js`), and a read never moves the revision.

## Automation was drawn 18rem left of its clips (found 2026-12-25)

A point at bar 57 was under bar 54, and a click on the lane added one three bars late. The ruler, regions and clips start after the track headings
(`--head`) and `.envelope-body` did not; its grid was also fixed at 96px a bar whatever the zoom. The unit tests give the lane a rectangle at the page's
origin, so they could not see where it stood. Found in a screenshot of a whole song. Prevention: `npm run check:layout` measures a point against a clip at
the same beat, at two zooms and five widths, and clicks the lane there.

## `transport_play` answered ok and did not move (found 2026-12-25)

With `fromBeat` while already playing it returned early, so six sections of Harbour Lights were asked for and the first was measured six times. Now it moves,
or refuses while a take is recorded. Prevention: a tool that is given something to do and does not do it says so.

## The new track meters stayed dark in an opened session (found 2026-12-25)

They looked for tracks on the project's `changed` event. Opening a session holds the wiring until its last plugin has loaded and makes the strips then,
with no event after, so no track was measured until the next edit. The unit tests and `check:levels` added tracks one at a time and passed; a screenshot of
a preset playing showed it. Now the mix says when a strip is made or taken down (`Mixing.watchTracks`). Prevention: something that follows the audio
graph listens to the engine and not to the model, and a check of anything per track opens a whole piece as well as building one.

## Every level meter mixed to mono before it measured (found 2026-12-25)

**What happened.** The Mixer and transport meters read an `AnalyserNode`. A tone at 0.8 on the left alone read 0.4, one at 1.5 on
one side read 0.75 and lit no Clip button, and one with a side inverted read as silence. Measured in Chrome.

**Root cause.** `getFloatTimeDomainData` returns the input mixed down to one channel, as Web Audio specifies. The tests checked
that the analyser was connected, against a fake that had no samples to get wrong. Centred signals read correctly, so it looked right.

**Prevention.** Levels are measured on each side in a worklet (`src/engine/Metering.js`), whose tests run the real processor on
signals with unlike sides, and `npm run check:levels` holds the live figures to tones of known level and to an offline render.
`src/testing/OfflineHost.js` now honours an explicit input `channelCount`, which it had ignored.

## Nothing could be rendered in Firefox (found 2026-12-24)

Every render stops at each tick with `OfflineAudioContext.suspend()`, which Firefox 162 does not have, so the mix, stems, freezing, measuring and the video all failed there
with "context.suspend is not a function". Every browser check here drives Chrome. Now such a browser holds the render back with a processor (`src/engine/RenderPace.js`).
Prevention: check that a Web Audio call is in Firefox and Safari before building on it, and try a change to rendering in Firefox as well as Chrome.

## `npm audit fix --force` broke 1,547 tests (found 2026-12-24)

To clear an advisory about `domutils`, npm's suggested fix goes back to linkedom 0.0.2, from before it had `parseHTML`. The lockfile kept that, so each `npm ci`, which
`deploy.sh` begins with, put it back. Restored to 0.18.15. The advisory is about `getFeed()`, which nothing here calls, and linkedom is a development dependency. Prevention:
do not use `--force` here while the fix it offers is linkedom 0.0.2, and run `npm test` after any change to the lockfile.

## One press of a trigger button in fifteen did nothing (found 2026-12-23, from 2026-12-19)

`pulseParameter` began a press at `currentTime`, which is always on a quantum's start, and ended it on the next. Whether a quantum sees a value set
exactly at its start depends on how the division by the sample rate rounds, so Chrome read 6% of presses in no quantum and 7% in two. The
contract asked for this, and an earlier fix for presses seen twice (whole frames in place of added seconds) had moved the rounding and not removed
it. The offline test passed: `OfflineHost` computes its quantum starts with the same division, so there the two always agree. Found
by pressing JigLoop's Play a hundred times in Chrome. Prevention: a press starts half a quantum after a start, the engine test holds
both ends clear of one, and contract 5.6 says so. Try anything timed against the audio clock some hundreds of times in a browser, since once is not
evidence.

## Undoing "go to a version" unplugged a plugin (found 2026-12-23)

A plugin that holds something for itself, such as a sample, is taken out and loaded again to be given it back. Undo works out what the project should be a second time after that,
from the project as it then is, and by then the plugin's joins, its automation and the track's note input had gone with it, so they were taken for somebody's later edit and left out.
Going to the version was right, since that goes to a whole snapshot; only taking it back was wrong. The test for it used a plugin with nothing joined to it. Found by reading the
code before building presets on it, and shown by a test before it was mended (`UndoHistory.bring` puts back what its own unloading took). Prevention: a test that a thing survives
being taken out and put back has something attached to it.

## An agent's effects were not connected to anything (found 2026-12-23)

`plugin_load` with a `track` put the plugin on the track and joined it to nothing. The page joined it, in `web/app/Loading.js`, after the shared load: a
second implementation of an edit, which this repository rules out, and so one only a person got. The answer to the agent was `ok`, and the effect did nothing. The master
had been done properly, which is why the MCP trial songs, which put their effects there, did not find it. Found by building the same chain 33 times over MCP. Prevention: the
joining is in `src/ops/PluginLoading.js` for both, in the one undo step, and the tool says what it joined to. When the page does something after calling the
dispatcher, ask whether an agent gets it.

## A check called a limited sound clean, and then called it clipped (2026-12-23)

The first essentials check passed any peak under 0 dB, and a 16-bit file cannot show a higher one. Corrected to refuse a peak at full scale, it said four instruments clipped,
which they cannot: each ends in a soft limiter. What was wrong was how hard a chord was pressed into it, and only the same chord with Output turned down shows that. Prevention:
ask what the thing measured can say at its limit, and read the figures of a pass as well as of a failure.

## Three browser checks measured whatever page was built last (2026-12-23)

`check:visuals`, `check:layout` and `check:missing-audio` did not run `build:web` first, as the other checks do, so each tested the last bundle and not
the working tree. It came out because the new Export button was not in the old bundle; a change that broke something already there would have passed. Prevention: all
three build first now, and a new `check:` script that opens the page starts with `npm run build:web`.

## Three guards on versions of a piece guarded nothing, and one hid a real fault (2026-12-23)

Going to a version compared edges by `from.port`, a field that does not exist (it is `portIndex`), so two edges between the same plugins on different
ports were the same edge. The test for it passed: its own edit used the same wrong field, was refused by the model, and nothing looked at the
result. Two tests of claimed tracks passed with the check removed, since a later edit was refused for the same reason after half the work was
done. All three were found by breaking the guard. Prevention: a test asserts `ok` on the edits it makes to set the scene as well as on the one it
is about, and a test of a refusal gives the work something it could do first, so that stopping half way shows. Compare edges with
`connectionKey` (`src/model/ProjectRules.js`).

## The simple page and the Reel page could not open anything (found 2026-12-22, from 2026-12-19)

`Sessions.js` began to call `ctx.editors.beginOpening` and `endOpening`, and the two pages that share it have a stand-in for `editors` that had
neither, so opening any tune failed. `tests/web/PageStandIns.test.js` exists for this fault, and passed: it was written after the same thing
happened to `align` and read the `align` stand-in alone. No browser check opened a tune on either page. Prevention: the test now
reads every module those pages load and every call in them, which found a second missing method at once, and `npm run check:pages` opens every
tune and runs a script in Chrome. A guard written after a fault covers the kind of fault and not the one instance of it.

## A test rewrote a file that other tests were reading (2026-12-22)

`tests/bin/write-loops.test.js` ran the generator over `web/loops/index.json` itself, and once in many runs `tests/ui/LoopLibrary.test.js` read it
half written. The rule was already in CLAUDE.md for the documentation site ("suites must not build into one folder") and had been
applied to that generator alone. Prevention: the generator takes `LOOPS_OUT` and the test writes to a folder of its own.

## A button nobody could reach, clicked by its own browser check (2026-12-22)

The Visuals button was put in the More menu, which is drawn only when Show is on Advanced. The Chrome check pressed it with `element.click()`,
which works on a control that is not on the screen, so everything passed for a button no one in the Standard view could have found.
It came out only because the focus could not return to it. Prevention: the first press in a browser check, the one a person starts from, is a
pointer event at the control's own position, in the view the page opens in. `bin/check-visuals.js` does this.

## Bypassing the first plugin on the master silenced the piece (2026-12-22)

Bypass steps over a plugin by rewriting the connections into and out of it. What arrives at a track or the master from other tracks, and
a track's audio clips, reach their first plugin by `audioInput`, which is not a connection, so they went on being sent into a plugin
whose output had been taken away. The tests covered a plugin in the middle of a chain. Where a signal has two ways in, a rule about the
signal has to be tested on both. `npm run check:missing-plugin` measures it on a bus, on the master and with a clip.

## Saving a session after a plugin host was down lost the plugin (2026-12-22)

Opening dropped the node of a plugin that would not load, with its settings, joins and automation, and said so in one line. The next save
wrote what was left. A test asserted the dropping, since it was written from what the code did. A failure to fetch is about this
moment and not about the project, so it must not be written into it.

## Stems left out every track that played into a bus (2026-12-22)

A stem was made by muting every other track, which mutes the bus the track plays through, so it rendered silent and was left out of
the zip with a line in the log. A send's return was missing from the stems too. The tests fake the render, so they checked which tracks
were asked for and never what was heard, and the browser check exported one track. `npm run check:stems` adds the stems up and
compares them with the mix, which is the property a stem is for. It also found that a plugin that is not processed offline does not
report its latency, and neither does the live page in the moment after a change, so the render has to say how late the mix is.

## An agent's render stood in front of the person's page (2026-12-22)

`track_render` reused the button's progress dialog, which is modal and waits for Done, so an agent freezing a track locked the
person out until they answered for it. `audio_export_mix` had done the same since it was built. Every check passed, since each asked
whether the render worked and none whether the page did; a screenshot showed it. A tool that reuses an interface has to ask who is
looking at it. `npm run check:together` now holds the person's focus and pointer through an agent's render.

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
