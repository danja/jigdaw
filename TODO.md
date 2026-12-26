# TODO

What the project needs, and only that. Remove an item when its implementation and verification are complete, and keep
whatever it left undone as an item of its own. Review periodically. What is built is in
[docs/jiggy-features.md](docs/jiggy-features.md); what a finished item did and how it was checked is in
`git log`, and mistakes are in [MISTAKES.md](MISTAKES.md). Actions only a person can take are in [HUMANS.md](HUMANS.md).

Sections: [Next](#next), [Decisions](#decisions-for-the-maintainer), [Checks in a real browser](#checks-in-a-real-browser-or-by-a-person),
[Plugins](#plugins), [Livecoding](#livecoding-reel), [The main view](#the-main-view-track-oriented-arrange),
[DAW features by phase](#daw-features-by-phase), [Web-native and PWA](#web-native-jiggy-and-a-mobile-pwa),
[Docs and cross-links](#docs-and-cross-links), [Desktop and agents](#desktop-and-agents),
[Before there is code](#before-there-is-code), [Loose ends](#loose-ends), [Recurring](#recurring-check-periodically).

## Next

- [x] **Every Jig Essentials plugin tried in a live Jiggy over MCP** (2026-12-23). [examples/essentials-tests](examples/essentials-tests/README.md) has the
      setups, the checklist, the runner and what was found.

Where to start, reviewed 2026-12-22. Follow the phases within each checklist in order.
Checks that need a person are in [HUMANS.md](HUMANS.md).

1. **Whole-project rendering.** Prioritize the remaining bounce work in Phase E. Whole project, time selection and named
   region are available in WAV export.
2. **Several agents on one session: what is left** ([Desktop and agents](#desktop-and-agents), step 7). Naming, the shared log, turns,
   an undo that keeps to its own and claimed tracks are built.
3. **The browser checks that need only a window in front** (Checks in a real browser): an agent can run them.
4. **Finish the [repository split](docs/repo-split.md).** Switch remaining consumers to the published
   spec tools before removing the migration copies from Jiggy.
5. **Deploy the plugins that let their memory go.** Every WebAssembly plugin here and in Jig Essentials frees its module on `dispose` since 2026-12-25
   (`tests/host/pluginRelease.test.js`, `npm run check:renders`), but Jiggy loads Jig Essentials from its published address, so a page there still runs out
   at the 125th plugin loaded until both are deployed.
6. **A piece of more than about 60 WebAssembly plugins cannot be rendered**, since a render holds a second copy of each and Chrome lets a page hold about
   125 memories. Freezing tracks is the way round it.

## Decisions for the maintainer

Each of these is blocked on a choice, not on work.

- [ ] **Hold the other hosts to two rules decided on 2026-12-25** and written into `jig-spec`: a processor starts at its settings (contract, section 5.7) and
      a node whose plugin cannot be loaded is kept (project format). Every plugin here meets the first (`tests/host/pluginStart.test.js`).
      By reading and not by running: the native adapter keeps the addresses it was given. Transmission's native editor
      refuses to open a project if one Jig in it cannot be read (`applyProject` in `native_graph_ui_main.cpp`), so nothing is lost and nothing can be worked on.
      Its projects are its own format, so whether the rule is meant to bind it is the maintainer's call.
- [ ] **The JUCE build of the adapter may lose its settings on save.** `getStateInformation` (`native/jigdaw-adapter/src/juce/PluginProcessor.cpp`) writes the
      plugin addresses and not the parameter values. Found by reading on 2026-12-25 and not tried in a DAW. The DPF build is a separate path.
- [ ] **A latency that is part frames and part time.** JigLimit's is 44 fixed frames (clipper and true-peak detector)
      plus its lookahead in milliseconds, so neither `jig:latencyFrames 140` nor `jig:latencySeconds` is right at every rate
      (at 44.1 kHz it is 132; seconds would say 129). It stays in frames, and its `ready` message carries the real figure.
      Worth a decision only if a host ever relies on the declaration rather than the report.
- [ ] **Mop glitches in the JigDAW Adapter VST in Reaper.** 2026-09-30, user report. Cause: 1.46x realtime through the
      adapter's WAMR interpreter. Fix built 2026-10-30: WAMR's LLVM JIT is now the default (`JIGDAW_WAMR_MODE`,
      `native/cmake/FindOrFetchWamr.cmake`), compiling at load. Measured through the real Chain: Mop 1.46x to 0.046x, worst
      block 21.6 ms to 1.0 ms; load costs 140 to 310 ms. Left: rebuild `native/build` (reconfigure; it still holds the
      interpreter setting), confirm in Reaper that Mop is clean and that the VST3 and CLAP load there (a probe library
      loaded with local symbols, Reaper itself not tried), and check the JACK/LV2 builds. `ctest` in a JIT build passes 11 of 11 with the plugins served (`chain` is skipped without a server). The `chain_file` failure on Cascade (the adapter fed a skin's `jig:asset` to the module, which has no loader for it, so every skinned plugin failed to load natively) was fixed in `Chain.cpp` 2026-10-30.
- [ ] **Run plugin-universe's own raw shape over the regenerated profiles** (every `profile.ttl` now declares `trn:Jig`, 2026-10-24). Its repository is the check that matters.
- [ ] **MIDI loops are refused** (error kind `midi-cycle`, `docs/latency.md`). This was an agent decision, not the
      maintainer's; say if they should be allowed with some limit instead.
- [ ] **Keyframe: should `quality` default to Balanced?** Measured 2026-10-01 under WAMR: Economy is about 15 percent cheaper
      than Full and every setting is 0.1 to 0.2 of realtime, so Economy stands as the cheapest. Figures and driver are in
      [docs/plugins/keyframe-design.md](docs/plugins/keyframe-design.md).
- [ ] **Which docs to hide.** `bin/docs-hidden.js` keeps six documents off the site. Open: whether `revisions`, `testbed`
      and `pwa` (published today, the first in a "Background" group) are essential. `docs/index.md` links each.
      `tests/bin/docs-site.test.js` catches a build that leaks, not a wrong decision.
- [ ] **Conductor and MelGen density mapping.** Left as it is by decision on 2026-10-13: MelGen takes CC 21 (Conductor's
      density) as its scale and CC 22 (energy) as its density, so editing a section's density changes the key. Revisit only if
      it bites.
- [ ] **Reel: a swap that adds a plugin can stall the bar.** A new plugin named by a script is validated before the swap but
      instantiated at it. Preloading is the fix.
- [ ] **Reel: a failure after the swap begins has already stopped the old script.** Decide whether that is acceptable.
- [ ] **Reel: timed parameter sets are accurate to the tick.** Sample accuracy means giving `parameter_set` an `atFrame`.
- [ ] **Reel: parse errors are reported before planning,** so a typo shows before a bad range. Decide whether the order matters.

## Checks in a real browser or by a person


- [ ] **Bridge and HTML skin follow-ups from the APF comparison** (docs/plugin-ui.md, docs/html-skins.md). Built: the editor
      bridge, and the HTML skin with Canticle as its first (builder, panel, loader, `write-profile`, and its hostile corpus and
      cascade checks in `npm run check:skins`). Left: a named meter feed so a skin can show a level; double click to reset and
      MIDI learn on bound controls, which needs a message for each; inline `svg` in an HTML skin; and deciding which further
      plugins should have an HTML skin (Canticle, Drumkit and Quartet are done; Octet has an editor and is a separate question, below). Not checked on a phone:
      the HTML skin was measured in iframes from 200 to 1200 pixels and driven with a real pointer and keys, not on a touch device.
- [ ] **Timeline after the split, what Chrome did not cover.** Seen working on 2026-10-21 in real Chrome with real pointer and
      keys: drawing a loop, dragging an edge past the row, arrow keys on a handle, Zoom in, Go to bar, Tab through the
      tools, Follow and Routing. Seen 2026-12-19 in headless Chrome through its input protocol, which can hold Ctrl during a
      wheel: three notches zoom to 152% with the point under the pointer kept to 0.0001 of the lane and the page itself not
      zoomed; Fit at 1400px and at 390px (the full studio, Standard), and the zoom read-out on screen at 390px with no
      sideways scroll. That run found and fixed two faults: Fit could not fit a piece on a phone (the zoom floor was 2px a
      beat; now 0.1, with the lanes' bar lines thinned as the ruler's labels are), and every lane sat 4px right of the
      ruler, the loop row and the playhead, because the track colour was a 4px border on the row (now a shadow in the
      header; tests/web/TrackStripe.test.js). Left: a screen reader pass over the tools.
- [ ] **Downspout ports (Moka, Sprout, Markov, Retune):** load each; play Moka from the keyboard; run Sprout and Markov against
      the transport; chain Retune into Moka with a `.scl` loaded from the panel.
      Seen 2026-10-29 in real Chrome, loaded by local IRI one after another: all four load with no console error (panels of 10, 17, 20
      and 4 controls). Sprout's MIDI out wired into Moka (`connection_add`, `signalKind: 'Midi'`) and a real Play press lit the master meter, which went dark
      when the connection was removed (the control). Markov wired into Moka and played from the transport lit the master meter, and dark with the connection removed (the control);
      Markov through Retune into Moka stayed lit with the default 12-tet scale, and after a 24-note quarter-tone `.scl` was typed into
      Retune's panel and applied (no error, meter still lit). Left: playing Moka from the keyboard, and hearing that the quarter-tone scale
      is in tune (HUMANS.md).
- [ ] **Transport click and count-in:** that it clicks in time, accents the bar, keeps time through a loop, and that a count-in
      leaves the playhead at the top and then starts everything together (a script's clock starts in the future during one).
      Seen 2026-10-29 in real Chrome (Chiptune, 90 bpm, "Count in 1 bar", real Play click): the clock held 0:00.0 for about 3.0 s
      (a bar is 2.67 s, plus start latency), then ran at 1.0x (0:00.1 to 0:06.3 over 6.25 s) and the meter lit. Left: hearing the
      click, its accent and a loop, and a script's clock during a count-in.
- [ ] **Script tab:** the saved-session round trip on the simple page; a screen reader pass over the tab.
      Seen 2026-10-30 in real Chrome on the studio page: a typed script (real keys) was saved with Save (a 1360 byte `session.zip`,
      carrying the script), a different draft was typed into the tab, and the saved file given to the Open input replaced the draft with
      the saved script and said "A script was saved with this session. It has not been run. Check it, then run it.", log "opened a
      script saved with the session; it has not been run". Notes: the file was handed to `#openfile` as a `File` by script, since
      Chrome here did not write the download to disk (Save said "Saved" and no `session.ttl` or zip appeared anywhere), so the
      picker itself and the download were not exercised. The tab also keeps its own draft in `localStorage` (`jigdaw.reel.draft`), which a
      test of Open must differ from. The Script tab is hidden until Show is set to Advanced.
- [ ] **Play every preset** after any change to a plugin processor or the engine (see Recurring). Last done 2026-12-19, after the
      loop rule, audio parts and signature changes in the scheduler: all nine in headless Chrome, a real Play press each, every
      track read from its own meter every 50 ms for 4 s (longer where a track's first clip comes later, to 30 s). Every track
      with an instrument and a clip in that time was audible; the zeros were MIDI-only tracks (Cadence, Drumgen and Conductor
      have `jig:audioOutputs 0`, so they are heard through other tracks) and Glass Hours' Chip, whose first clip is at 53 s.
      Found: Chiptune's Lead (Melgen into Mop, program 80) peaks at 0.036 over 16 s, where the other tracks peak at 0.3 to
      0.9; about 26 dB down, so it is barely in the mix. Not caused by this session's changes (its notes are generated live, not
      scheduled from clips); raise Mop's level or its track's in the preset, then listen (HUMANS.md for the ear).
      The script is a scratch file, not kept: worth turning into `bin/check-presets.js` with the per-track table it prints.
      Before that, 2026-10-24, all nine on
      the simple page in real Chrome, each lit the meter after a real Play press (Keyframe also at bar 170 at 600 bpm).
      The Clip lamp is a latch, so it carried over from Acid to the tunes after it. Measured offline (pre-fader), Chiptune
      reached 1.12, Acid 1.31 and Fugue 1.41 at the master; each now has a master gain (0.8, 0.65, 0.6) and none clipped in
      15 s of Chrome at 200 bpm. No test binds a preset's peak to full scale yet, since the offline tap reads before the
      faders (src/testing/ChainRender.js). Note for the next run: pressing Play on a transport that is already playing pauses it, so press it once per
      page load, not once per tune (a run that did the latter read two tunes as silent).

## Plugins

### Claude skills for building plugins

- [ ] **Point CLAUDE.md's "Break every guard once" at `bin/break-guard.js` and the `break-the-guard` skill.** A maintainer's call, since CLAUDE.md is the conventions file.
- [ ] **Further skills, if wanted:** porting a plugin from another format (JSFX import, JUCE params, WAM). The scripts and docs exist
      (`bin/jsfx-import.js`, `bin/juce-params-to-profile.js`, `docs/wam.md`) and it is rarely done, so the case for a skill is the weakest of
      the list. The six that exist cover the work that was repeated. Find out for each
      whether a skill is the right shape, against a command or a section of CLAUDE.md, and keep any that are written short and
      tested by following them on a real plugin. Add each new skill to the guard in `tests/docs/skills.test.js`, which finds it
      by walking `.claude/skills/`.
- [ ] **Decide whether Octet wants an HTML skin beside its editor.** Its 776-line `jig:ui` is the plot and the spectrum, which
      are code and stay. A skin would only replace the generated panel for its 53 controls, so build it only if someone wants that.

### Native adapter

- [ ] **A trigger press in the native adapter.** `Profile.cpp` reads `pprops:trigger` and `jig:latencySeconds` (2026-12-19,
      `tests/profile_test.cpp`; the chain's declared latency converts seconds at its own rate). Left: the adapter exposes
      generic "Param N" slots whose DPF hints are fixed before a plugin loads, so `kParameterIsTrigger` cannot be set per
      plugin, and a trigger is driven like a switch there (which contract section 5.6 makes work). A press button in
      `JigdawUI.cpp` would need `Chain` to hold the maximum for one block on the audio thread, since two values set from
      the UI can land in one block. Built and run only as `test_profile` with g++, because the full build needs WAMR
      (HUMANS.md); `ctest` has not been run on this change.

### Downspout ports (Moka, Sprout, Markov, Retune)

- [ ] The VST3 panels did more than the generated panel can: Moka's presets and partial ladder, Markov's clickable 12 by 12
      matrix, Sprout's and Retune's status read-outs. Presets and the matrix editor want a `jig:ui` or a preset mechanism for
      plugins.
- [ ] Sprout and Markov draw with the VST3's 64-bit mix (`tests/host/mix64.test.js` checks it against BigInt); whether a seed
      now gives the VST3's exact line is unchecked, since the rest of the port may differ. Conductor uses the same draw.
- [ ] The catalogue's `search` still defaults to `limit = 30` (`src/catalogue/Catalogue.js`, `LocalCatalogue.js`) and the WebMCP
      `plugins_search` tool to 25, so a caller that does not pass a limit sees a page of 34 plugins and nothing says there is more.
      The page's search bar was fixed 2026-10-24 (it asked for 25 and hid eight, Sam among them; it now asks for `MAX_RESULTS`,
      `tests/catalogue/BrowseAll.test.js`). Decide whether a result set should say when it was cut short.
- [ ] **Logarithmic ports: the rest.** `pprops:logarithmic` is built (shape, reader, writer, the generated panel's knob and the editor
      bridge's `data-knob`; seen in real Chrome on Octet: five Right presses took Band 1 from 30 to 36 Hz, a ratio of 1.19). Octet and
      Quartet mark their frequency ports. Left: the other plugins' frequency and time ports (Parameq, Quefrency, Canticle, Monochord,
      Dynamix's attack and release and any others spanning 100 to 1), which each change a profile digest; a skin or a plugin's own
      editor that draws a slider for a marked port ignores the hint (an HTML or SVG skin has its own control), and Octet's editor plots
      on its own log axis already; the hint is not yet shown by `web/gallery` shots.
- [ ] **Quartet and Monochord: the VST3 drawings are not reproduced** (Quartet's routing drawing and filter plot, Monochord's string plot). Listening to them is in HUMANS.md.

- [ ] **Text asset editing (`jig:maxBytes`): a screen reader pass and a phone.** Built and seen in real Chrome (Sam's lyric, Retune's `.scl`).

### Conductor

- [ ] A section count that is not fixed at five, a transition CC ramping across the bar before a boundary, a lead-in before
      the boundary, and a time signature override.
- [ ] Downstream: Ground and DrumGen have no way to say which section they are in beyond CC values; Sprout takes CC 23
      (mutation) as its seed; Markov ignores CC 20 (scene).
- [ ] A current-section read-out needs the processor-to-panel message (see Quefrency below).

### Quefrency and controller values

- [ ] **Show a controller's value on the panel, and save it.** Quefrency takes MIDI control changes 70 to 80 and 8-Bit 8asterd
      has the same gap: the panel's knob does not move and the project does not save the value, because `docs/messaging.md`
      has no processor-to-host message saying a parameter changed. Needs that message, the host updating its AudioParam and
      the model from it, and a guard so the update is not written straight back to the processor.

### SVG skins

- [ ] `npm run check:skins`, `npm run check:layout` and `npm run check:alignment` run in real Chrome and are not part of `npm test`.
- [ ] A flattened bundle's skin fetches its artwork from the canonical IRI.
- [ ] Meters in a skin wait for a named meter feed.

### Keyframe

- [ ] Reduce the 10 dB the forced keyframes cost at Balanced and Full. Listen to it, including Linked stereo on a wide clip
      (HUMANS.md).

### Designed, to build

- [ ] **Additive resynthesis effect that builds harmonics from the input** (r/synthesizers idea, 2026-09-26). Designed in
      [docs/plugins/harmonics-design.md](docs/plugins/harmonics-design.md): delay-line shifters, a loop gain bounded at 90
      percent, plain JavaScript. Settle its three open decisions, then build it. Any cycle needs an explicit delay by the
      latency rules, and latency inside a cycle is never compensated.
- [ ] **Panning effect with non-linear motion** (2026-09-26). Designed in
      [docs/plugins/trajectory-pan-design.md](docs/plugins/trajectory-pan-design.md): level-only panning so the mono sum
      cannot cancel, Linkwitz-Riley bands, plain JavaScript. Settle its three open decisions, then build it.

## Livecoding (Reel)

Designed in [docs/livecoding.md](docs/livecoding.md); built and working in the studio and on the simple page. What is left is
the checks above and the decisions above. Not yet built: a way to supply bytes to `loadAsset` for an agent (see WebMCP
parity).

## The main view (track-oriented arrange)

Derived 2026-09-30 from a graph index of this repository and of `~/github/openDAW`, `~/github/webdaw` and `~/github/daw`
(GridSound; its source was empty submodules, so what is said of it is from its README). All three are built around one
screen, a track-oriented arrange view. What Jiggy takes from each: **openDAW** markers, signature and tempo tracks,
consolidate, effect composites, modulators, a spotlight search, per-context shortcuts, DAWproject and live collaboration;
**webdaw** the order to build in (`notes/milestones.md`); **GridSound** pattern-based composition, a sampler and drum grid.
Where Jiggy should be better: routing is the model, not a menu, and a plugin is a dereferenceable IRI with a
machine-readable profile, so the view needs no per-plugin code and an agent drives all of it through the same Ops. The bar:
every feature is one Op, undoable, keyboard reachable, named to a screen reader and usable at phone width.
[docs/usp.md](docs/usp.md) says where Jiggy is ahead and behind.

Suggested order: Decisions, then Shell and Tracks with the rest of Clips, Routing next, Automation before Mixer, Session and
Workflow alongside from Routing, and the launcher last.

### Decisions and conventions

- [ ] **Arrangement and mixer UIs follow Reaper where possible** (inbox, 2026-10-01). Write a note of what Reaper's track
      control panel, mixer strip and arrange conventions are, and what to keep from Jiggy's routing-first model, before
      changes. The plugin management half is written: [docs/reaper-plugin-management.md](docs/reaper-plugin-management.md); the track
      control panel, mixer strip and arrange conventions are not. The shell and mixer items below are where it lands.
      The wider path, with GarageBand's first-day ideas and three steps of what is shown (Simple, Standard, Everything), is
      [docs/learning-curve.md](docs/learning-curve.md), written 2026-10-26; its "Order of work" is the build list. Steps 1 (the Show control and step list), 2 (the start screen), 3 (the add-track chooser, for instruments) and 4 (the grouped transport) and 5 (the clip corner for repeating) are built; step 6 (primary controls, with `pprops:displayPriority` and no new term) is built, and DrumKit is the only plugin ranked so far (Conductor, Ground, 8-Bit 8asterd and Parameq are the next largest); step 7 (help text from the profile, for plugin controls) is built, with help on Pulse and DrumKit only; the studio's own controls still have tooltips and no keyboard help; step 8's pad for generator sounds is built (DrumGen, BassGen and MelGen each offer a Feel pad, using four new `jig:` terms); the Drums kind in the Add a track chooser is built too (a kit played by a beat generator, joined on one track, with the Feel pad in front); step 8 is now finished apart from the loose ends below (pad end labels and a style choice, the chooser's Make notes for me and Voice kinds, help and ranking on seven more plugins, keyboard help for the studio's own controls, and a 19 loop MIDI library and a deep house starter set, with a Loops dialog). Left: help and ranking on the other 27 plugins, sounds as saved chains with settings, a project key that loops could follow, a Stop for Hear, more loops, and the first-hour test with a person. BandLab ideas (a chooser by kind, loop packs with licences, forking a published session) are in the same note. The chooser still lacks saved chains as sounds, "make notes for me", effects and a microphone. The tab row (seven tabs now) has no horizontal overflow from 320px up (`npm run check:layout`); its wrapped height is not measured.
- [ ] **Editor-graph shape.** Marker and region colour, and folders (`jig:parent`), have no model or writer yet, so their
      shapes come with them.
- [ ] **From the Oxide Studio review: what is left** ([docs/oxide-studio-review.md](docs/oxide-studio-review.md), 2026-10-23; read, not run). Built from it: the
      keys overlay, `npm run check:layout`, the dock height limit, Replace a plugin, the Legato and Strum transforms. Left, by item:
      - **Keys overlay** (`src/ui/KeyTable.js`): every key is listed since 2026-12-19, the piano roll's included. Left: a screen reader pass on the dialog.
      - **Layout check** (`bin/check-layout.js`, 66 views at 320 to 1280px on 2026-10-24, not part of `npm test`): touch-target sizes are not measured by it.
      - **Dock limit** (`DOCK_SHARE` in `src/ui/Dock.js`): seen only as the splitter's maximum at one window height, not dragged on a short window.
      - **Replace** (`src/ops/SwapPlugin.js`, `node_swap`): automation moves with the plugin instead of refusing, a composite as the old plugin, keyboard
        reach on a small lane where the chain strip is hidden, a screen reader pass, touch.
      - **Transforms:** Legato not pressed in Chrome; the roll's Strum amount and direction are fixed at an upward sixteenth; `clip_euclidean`
        (`src/model/Euclidean.js`) and its control in the roll (`src/ui/RollEuclid.js`) are seen in Chrome laying 5 in 8 over a clip; not heard, and the control
        is not checked at phone width or by screen reader.
      - **Later:** audio to MIDI as an offline Op, find-similar over catalogue facets, and a load readout,
        which needs a design note first because `process()` has no clock. Mixer sections were checked and dropped (a strip has nothing to hide).
- [ ] **WebMCP parity gaps, each a decision:** the track-alignment preference and per-track latencies, `audibility`, a
      stateful plugin's live state, and `loadAsset` (how an agent would supply bytes). Closing one means removing it from the
      gap list in `tests/mcp/parity.test.js`.

### Shell

- [ ] **Transport.** The studio bar shows the time in minutes, seconds and tenths beside the bar and beat (`src/ui/TimeText.js`, seen in Chrome: 0:04.1 at bar 3 beat 1 after four seconds at 120 bpm). Left: SMPTE or samples as a choice (go to a position reads only bar and beat or minutes and seconds), the readout on the simple page, a compact phone transport bar, and a screen reader pass. The click accent assumes one signature, like `barBeat`.
- [ ] **Gestures: what is left.** Context menus (`src/ui/ContextMenu.js`) and double clicks are on clips, track headers, empty lanes, chain plugins and mixer channels (see docs/jiggy-features.md). Left: hover previews or revealed controls, menus on piano roll notes and automation points, a menu on the Plugins tab slots, and a screen reader and touch (long press) pass on the menu.
- [ ] **Compact icon controls: what is left.** Mute and Solo (`src/ui/ChannelToggle.js`) and the toolbar are icons, seen in Chrome 2026-10-23, and the links
      are in a footer. Buttons are 30px for a mouse on a wide window and 44px on touch or a narrow one (`web/index.html`, 2026-10-24). Left: whether
      the ring for Rec MIDI and the list for Import MIDI read clearly (a person's call); the bulk panel's "Mute all" and "Solo all" stay words unless
      a better mark is found; the compact sizes were seen on the Plugins tab, the Browser, the Mixer and the lane editor only, not on every tab; a
      measured check at phone width; a screen reader pass on the pressed state.
- [ ] **Playhead and loop.** Built 2026-12-19: dragging the whole loop, a loop from a region or between markers, go to a
      typed position, and the piano roll following the playhead (seen in Chrome). Left: a loop range from a selection of clips.
- [ ] **The piano roll's own zoom and grid.** Not shared with the arrangement: Reaper's MIDI editor has its own horizontal
      zoom (+ and - while it has focus), and "Grid: Use the same grid division in arrange view and MIDI editor" is an option,
      off in the running REAPER (read 2026-12-19, action 42010). An earlier note here said the roll should share `TimeView`;
      that was from memory and wrong. The roll draws one focusable cell per sixteenth at 28px (44px on touch), and WCAG 2.2's
      24px minimum target means the cells cannot shrink far enough to zoom out usefully, so a zoom-out wants notes drawn as
      bars over a lighter grid, with the cursor cell kept at full size. Write that design first; a grid choice (1/8, 1/32,
      triplets) for the cursor and drawing comes with it.
- [ ] **Zoom and snap.** Pinch on touch, zoom to selection, seconds as an alternative ruler, snapping to other clips' edges.
- [ ] **An audio clip's waveform is its whole file.** `peaksFor` (web/app/Arrangement.js) draws every sample of the source across
      the clip whatever its offset and length, so a trimmed clip, or a repeat shorter than the file, shows sound it does not play.
      Draw from `offsetSeconds` for the clip's length, or its `loopBeats` when it repeats.
- [ ] **Dock.** A dock view for an envelope; keyboard selection of a track other than by its name.
- [ ] **First run and narrow layout.** A guided tour and a hint for the second step; collapse the header to icons at phone
      width; "Load onto" following the selected track.
- [ ] **Retire the three tabs** once the main view covers each of them and the measured checks pass, keeping the plugin rack as
      the dock's chain view.

### Tracks

- [ ] **Duplicate a track: what Chrome did not cover.** Duplicate (`src/ops/DuplicateTrack.js`, the `track_duplicate` tool, the
      header's Duplicate button and Ctrl+D on a track name) and the toolbar's Add track are built. Seen in Chrome on
      2026-10-21: Add track from an empty page (twice, then undo), and a one-plugin copy that loads, undoes whole and redoes.
      Left undone: a copy of a track with several plugins, wiring and automation in a real page; hearing the copy; the node
      positions in the editor graph are not copied; a plugin's live state beyond what a saved session carries is not copied
      (the same gap as the parity item); a foreign (WAM) plugin was not tried; focus stays on the original's name while the
      selection moves to the copy, which a screen reader pass should judge; the Duplicate button shows only on a medium or
      large lane, because a small one hides every button but the name; Add track's place at phone width is unmeasured.
- [ ] **Track types: what Chrome did not cover.** Built: `src/model/TrackKind.js` reads instrument, MIDI, audio or bus from
      node ports and from which tracks send to it; the header says it in words and in its group label. Seen in Chrome: a
      Pulse track reads "Instrument" on a medium lane. Not seen: MIDI, audio and bus in a real page; a small lane hides the
      word (the group label still says it); a track with only MIDI or audio clips and no plugin says nothing.
- [ ] **Folders: what is left.** A screen reader pass, touch (a drag onto a bar was driven with a real mouse pointer only), and a
      save and reopen of a hidden folder in a real page (the written graph was seen, the reopen was not). Done 2026-10-24: a drop
      target on another folder's bar, for a folder's grip and a track's grip, including a collapsed folder (`dropAt` in
      `src/ui/Timeline.js`); seen in real Chrome with a real drag up, onto a collapsed bar, and down. A drop lands above the
      folder, never inside it: putting a track into a folder is still done by its Folder field.
- [ ] **Bus: what is left.** Built: `src/model/TrackBus.js`, the `track_bus` tool and "Send to a new bus" in the bulk panel, one undo
      step. Done 2026-10-24: a Bus name field beside the button (Enter makes it too), and `placeBus` puts the bus just after the last
      track that feeds it, after a folder rather than inside one, by both the panel and the tool (order only, so no undo of its
      own); seen in real Chrome: Lead and Counter named "Melodics" landed between Counter and Chords. Not seen: audible summing of
      tracks with plugins; a bus already in the order when more tracks are later added to it.
- [ ] **Collapsed lane and reorder: what is left.** Not seen: reorder by touch, on a medium or large lane, onto a folder's collapsed rows.
      Done 2026-10-24: a move says where the track went ("Lead moved to place 2 of 6.", or that it is already first or last; a
      folder says it moved) in a polite status region in `src/ui/Timeline.js`; the Alt and Down key seen in real Chrome. Left of
      that: a real screen reader has not heard it. `src/ui/Timeline.js` was 550 lines and is now 340: the folder bars, the track and
      folder drags, the drop targets and the Shift-arrow selection moved to `src/ui/TimelineReorder.js` (about 240), with the
      same bodies and the existing tests unchanged; Chrome ran selection, Alt and Down with its announcement, and a drag after it.
- [ ] **Bulk selection: what is left.** Shift with Up or Down on a track name now extends the selection from where the run
      began (done 2026-10-24: `extendTrackSelection` in `src/ui/Timeline.js`, in the key list; seen in real Chrome with real keys,
      Counter to Bass with the bulk panel opening and the focus on Bass). Left: Shift with a click is still a toggle, not a range
      (Ctrl or Cmd would be the toggle), a screen reader pass on the spoken result, and a range that crosses a collapsed folder
      skips its hidden tracks rather than selecting them.
- [ ] **Track input and monitoring.** Done 2026-10-24: choosing among several MIDI controllers. With two or more connected, a "Play
      from" checkbox per controller sits beside the MIDI in button; one turned off is dropped at `src/host/MidiInput.js`, the state
      line says which are on and how many are off, and the choice is kept in this browser's storage (key `jigdaw.midi.off`,
      never in a session) and survives storage being blocked. Seen in real Chrome with two fake controllers and a real click;
      not with real hardware. The denied-MIDI message was already on the page, and panic is Ctrl+full stop and the toolbar's
      warning button. Done 2026-10-25: the microphone as an input on any studio track (`web/app/MicIn.js`). Mic in feeds the
      selected track, with a list of microphones when the browser has more than one (named once the page has been allowed a
      microphone; asked for by exact id so an unplugged one is an error). Monitoring is the track itself: heard through its
      fader, silent when muted, and Record takes a track with a live input before its fader so the mute does not silence the
      take. A track removed takes its input with it and the button says so. Seen in real Chrome with a stand-in stream and real
      clicks (a muted track kept a clip); not with a real microphone or device list. Left: only one track can hold the
      microphone at a time, input monitoring through an FX chain (see the chains item), a level meter on the input, a choice
      of channel on a multi-channel interface, and a screen reader pass on the state line. MIDI learn is under Phase D.
- [ ] **Track alignment.** Clips and live MIDI are not offset. Done 2026-10-25: the setting is saved in the session (`jig:alignTracks`,
      held by `Project.settings`, outside a revision and not an undo step). A session that says wins over the person's own preference
      when opened and the status says so; one that says nothing gets the preference, not the last session's value; changing the box
      makes the session say, and a session that never said is saved unchanged. Seen in real Chrome: unchecking wrote
      `jig:alignTracks false` and left the revision alone; a session saying true opened with the box on over a preference of off
      (preference untouched); one saying nothing opened with it off. The agent surface does not offer it yet (see the parity item).
      Done 2026-10-25: a failed alignment (a delay past the host's limit) is now said on the page's log as well as
      the console, once per track and delay (a `warning` event from the dispatcher). Done 2026-10-25: `npm run check:alignment`
      (`bin/check-alignment.js`, real headless Chrome, not part of `npm test`) renders two tracks playing the same click, one
      through Lookahead at 512 frames as its audio input and one with no plugin. With alignment on both channels hold one click,
      at the start plus 512 frames; with it off two, 512 apart (the control). Seen passing, and failing (a stray click at the
      start) when `Bounce` was made to ignore alignment. A second scenario sends a 512-frame track and a plain one into a bus holding 256 frames, with a plain track straight to the master: with alignment on all three clicks meet at the start plus 768, off they sit at 0, 256 and 768. Broken on purpose (a bus's latency left out of the arrival) it fails. Not measured: a send, a bus fed by a composite, or live play rather than the render.
- [ ] **Master and offline render.** Done 2026-10-25: `renderChain` (`src/testing/ChainRender.js`, the test helper) takes
      `faders: true`, which applies each track's gain, mute and solo and the master's gain and mute, so its peaks are what is
      heard; `tests/host/presetRender.test.js` now asserts every bundled preset is above about -54 dB at each sound-making track
      and at the master after the faders (all nine pass, Fender included). Left: pan, a send's pre/post tap and the alignment
      delays are not modelled there, and the helper still does not play audio clips (the real `Bounce` does, with faders and the
      master, and has its own tests), clip alignment is measured on the real render by `npm run check:alignment` (see Track alignment).

### Routing and plugin chains

- [ ] **Chain strip.** Reorder by drag, draw a sidechain key connection as its own thing, measure the strip at phone width, and
      count a bypassed plugin out of latency compensation (it still counts its declared latency). MIDI chains are not
      reordered.
- [ ] **Connections.** A drawn line as an extra to the text cables; port names from the profile beyond "Audio out 1" and "MIDI
      out" (Dynamix's key is the only named one); a "why not" for a missing matrix cell; matrix column headers are wide at
      phone width.
- [ ] **Sends and buses.** A return-track marker beyond the header text, a send's
      own alignment (the bus's latency in the alignment delay is done: `trackDelays` counts it and `npm run check:alignment` measures it
      through a real bus, 2026-10-25), send pan, and a level meter per send.
- [ ] **MIDI routing.** A note-range split as a connection property rather than only a plugin, and the MIDI monitor on the
      routing matrix and the chain strip (it is in the plugin view only).
- [ ] **Parallel chains and layers.** Two chains from one input mixed back, openDAW's "effect composite". Only after the nested
      plugins design (see Before there is code).

### Clips and editors in the dock

- [ ] **Selection.** Rubber band and lasso on lanes, by pointer and by keys.
- [ ] **Clip operations.** Takes and comping (TrackRecorder already captures passes; select the active take, explode to tracks),
      slip edit, a fade curve choice and auto-crossfade where two audio clips overlap, grouping so moves apply together, a
      left-edge drag outward (uncovering an audio clip's earlier file, which `trimClip` does not do: it only shortens), and a
      fine nudge. A selected group moved by a drag is moved by time only: moving it to another track is not built.
- [ ] **Loop a clip: what is left.** Not heard (the scheduler's frames are unit-tested, no audio was played to hear the repeats). Not built: the loop end draggable on the clip in the arrangement, the repeats drawn on the clip, and audio clips looping.
- [ ] **Overlap behaviour: what is left.** The rule is written down and pinned (docs/project-format.md, `tests/engine/ClipOverlap.test.js`): clips overlap freely and all play. Left: whether a person wants a way to clip the older clip or move one to a new lane when they overlap, which is a preference to add with the edit that needs it, and drawing an overlap so it can be seen on a lane.
- [ ] **Drum grid.** Step editor for a track whose target is a kit, using DrumKit.
- [ ] **Audio editor.** Waveform view with start, end, gain and fade handles for one clip.
- [ ] **Pattern clips** (GridSound's model): a reusable MIDI pattern placed on several tracks or times, edit once and all
      instances follow. Needs a design note first; build only if it earns its cost over copy and paste.

### Automation

- [ ] **Signature changes: what is left.** Followed since 2026-12-19 by the position, the click, the transport message, the
      ruler and lane bar lines, bar snapping and every arrangement label (`src/model/Bars.js`). Left: the piano roll counts bars
      from its clip's start at one length (a change inside a clip is not shown there, and a clip may start mid-bar, so the
      roll's own count needs a decision first); a nudge by "one bar" steps the transport's first signature's length; the
      count-in counts the song's first signature wherever playing starts; and no way to add a change from the page (the
      file, MIDI import and `setTransport` only).
- [ ] **Lanes.** A signature lane; a range select and scale; a point's exact value typed in; checking the lanes at phone width;
      lanes for a plugin with no loaded profile are left out.
- [ ] **Write, touch, latch and read modes.** openDAW records any write while the transport runs and latches until stop; copy
      that, because a gate on one control type left every other control unrecordable.
- [ ] **A manual change while automated.** A "restore" that resumes the lane without stopping, and showing on the control that
      it is paused.
- [ ] **Modulation sources** (LFO, step, random, macro) as a Jig with a control output port, so it stays a plugin and not a
      host feature (openDAW sums depth times source onto a parameter).

### Mixer

- [ ] **Mixer as a dock or a page** built from the same track list and selection. Decided 2026-10-25: a page (the tab) for now, so this is only the point where the tab and a future dock would share code; nothing to build until the decision is reopened.
- [ ] **Master strip.** Done 2026-10-25: a Listen in mono switch (`src/ui/MonoSwitch.js`, `Mixing.setMonitorMono`): a gain stage after the master's pan and before its level takes two channels in, or one, which averages the mix and sends it to both speakers. A listening aid only: it is not saved with the session (the viewer's, for this visit), is not in an export, a freeze or a recording (each builds its own engine or takes a track), and says so in its title and in words when on. Measured in a real OfflineAudioContext: hard left 0.8 gives 0.4 in both channels with it on and 0.8 and 0 with it off; seen in Chrome with a real click, and in the master channel's menu. No new project term was needed, since nothing about it is the project's. Left: other controls beyond level, pan, mute and mono (width, phase invert and the like are under Metering and gain staging in Phase C, and each needs a term first); the mono state is not shown anywhere but the master strip; a person who forgets it is on hears a narrower mix, so a reminder in the transport bar may be wanted.
- [ ] **Insert slots on the strip: what is left.** Each channel's FX button lists the track's plugins with Add and Remove (`src/ui/FxList.js`, seen in Chrome 2026-10-24). Done 2026-10-25: each plugin in the list also has Bypass (a pressed toggle, and "(bypassed)" in the name), Move earlier and Move later (only where the neighbour that way passes audio, the same rule as the chain strip, through `chainSwapChanges`), Replace (the chain strip's swap flow) and Controls (the Plugins tab at the track); a plugin that has not loaded or has failed gets only Remove, and says "failed to load". The master's list has the same. What each plugin can do comes from `src/ui/FxModel.js`, which reads the chain strip's own description. Seen in real Chrome on three chained plugins: Move later reordered them in the model and kept the focus on that button, Bypass kept the focus and showed pressed, Controls opened the Plugins tab at the track, Replace opened the Browser with "Replacing Cascade". Also done 2026-10-25: a channel with its list open is wider (`:has`), so the buttons wrap four to a row instead of stacking, and each plugin has a right-click or Shift+F10 menu with the same actions (seen in Chrome with a real right click and Shift+F10, picking Bypass); `npm run check:layout` has a view with the channel's and the master's lists open at 320 to 1280px, no overflow (71 views). Left: touch and a screen reader pass on the lists and the menu, and a list that is open on a browser without `:has` is only taller.
- [ ] **Strip snapshots, metering, render in place and consolidate** are under Phase C and Phase E, not repeated here.

### Session, clip launcher and interchange

- [ ] **Clip launcher (session grid): what is left.** Designed in [docs/clip-launcher.md](docs/clip-launcher.md) and built 2026-10-24 apart from the
      list here: the model, `LauncherState`, playback in the scheduler, the `launcher_*` tools and the Launcher tab (seen in Chrome with real clicks; the
      audio was not listened to). Reel has `launch` and `stop` statements (tested, and seen in Chrome 2026-10-24: `launch pulse 1` run through `script_run` started the transport and the slot's note came every two seconds; not typed into the Script tab by hand). Left: scene names; the transport loop applied to a launched slot, which it ignores; follow actions;
      recording a performance as arrangement clips; a touch and screen reader pass on the grid; sharing one clip between slots, which waits for pattern
      clips. Last on purpose: webdaw leaves it to milestone 9.
- [ ] **DAWproject import and export.** Bitwig's open format gives sessions an escape route to and from other DAWs. Track,
      clip, note, level, pan and tempo map first; plugin state only for a Jig with an equivalent on the other side.
- [ ] **Sample and preset libraries.** A browser tab for audio files with preview, folder tree and drag onto a lane.

### Workflow and access

- [ ] **Screen reader pass over the whole view.** Test with a real screen reader and record what was and was not tested.
- [ ] **Touch.** Long press for the context menu, two-finger pinch zoom, measured at a real phone width.
- [ ] **Agent-driven arrangement.** An agent builds a track from profiles: chooses plugins by role, connects them, writes a
      clip. Regress with a scripted session against the real dispatcher.
- [ ] **Replace the RDF libraries with `factoidal/core` (npm).** Today `@zazuko/env`, `@rdfjs/parser-n3` and
      `rdf-validate-shacl` do the parsing, dataset and SHACL work. Find every import of them (`src/rdf/`, `src/validate/`, `bin/`),
      list what each one is used for, and move them onto `factoidal/core` behind the existing modules so callers do not change.
      Do it before live collaboration, which builds its RDF mapping and canonical form on whichever library is left. Gate: the
      full suite, `tests/rdf/Canonical.test.js` over every tracked `.ttl`, the shape counterexample counts and the 3000 note
      round-trip timing all unchanged. Check first that `factoidal/core` runs in the browser bundle and in node 20.
- [ ] **Live collaboration** (a band of 3 or 4, remote). Design written 2026-10-26: [docs/collaboration.md](docs/collaboration.md).
      A CRDT replica (Yjs first) behind an RDF mapping derived from `vocabs/shapes.ttl`, wrapped in an envelope with a negotiated
      codec so the engine can change. Join by secret link and knock; "anyone with the link" is a room mode that stays open until
      closed. Steps, each useful alone:
      1. Mergeable model and envelope, no network: peer-tagged ids, note ids (check how `ProjectWriter` emits notes first; the
         format, shapes and round-trip tests move together), the mapping table and its shapes test, `src/collab/` with the
         deterministic filter, convergence tests on 3 in-memory replicas.
      2. Two tabs: dispatcher wiring (local `changed` writes to the replica, a remote update is filtered, reconciled and applied
         unrecorded, echo guard), `BroadcastChannel` provider, undo off in a room, presence.
      3. Selective per-user undo: built for one session (`src/ops/SnapshotMerge.js`); it needs taking to a room.
      4. Two machines, then four: WebRTC, serverless signalling trial, identity, knock, roster, introduction, open mode, plugin-load
         consent. Evaluate m-ld and NextGraph first.
      5. Audio files and bundles between peers by hash.
      6. Shared transport (its own note). 7. Per-edit attribution history, if wanted.
      Also from the same note: use the canonical digest (`src/rdf/Canonical.js`, the blank-node-free subset of RDFC-1.0) as the
      convergence assertion in the tests, as an "in sync" indicator in presence, and for signed checkpoints; refuse blank nodes from peers
      (the RDFC-1.0 report's poison graphs are why). See "A canonical form to compare and to sign" in the collaboration note.
      Open: rekeying on removal, read-only roles, whether a saved file says it came from a room.

- [ ] **Theme the rest.** The studio, simple and Reel pages have light and dark themes (2026-10-26, `web/theme.js`). Not yet themed: `web/gallery.html`, the generated docs site, and plugin interfaces and skins, which draw their own colours (a plugin could be offered the theme as a CSS variable or a message, which is a contract question). Not looked at in light: the piano roll, the plugin rack and the routing matrix with a session open, and the Reel page itself.

## DAW features by phase

An open-ended direction rather than a phase with an end, behaving more like a real DAW. Plugin-related parts should have most
attention. Derived 2026-09-30 from OpenStudio `docs/implemented_features.md`, filtered for what fits a browser host.
Native-only items (device drivers, native plugin hosting, ONNX runtimes, local generation models, DDP, ARA, surround, a
32-bit bridge) are excluded. Where a heavy analysis (YIN pitch, Basic Pitch, stem separation) could run in WASM or ONNX in
the page, it is research, not committed.

### Phase A. Arrangement editing

- [ ] **Razor areas, ripple modes, time selection ops: what is left.** The razor area is built (`src/model/RazorEdit.js`, `src/ui/RazorArea.js`, the `range_edit` tool,
      `npm run check:razor`): one area over any tracks, with copy, cut, paste, move, delete, closing the gap, split and export. Left: several areas at once, areas over
      an automation lane by itself, a paste that clears what it lands on, REAPER's own mouse modifier (not read yet: `docs/key-bindings.md`), ripple as a mode for every edit (REAPER has one for the track and one for all of them), and insert silence.
- [ ] **Markers, regions, region manager.** Drawn since 2026-12-19 (`src/ui/MarkerRow.js`): a lane of markers and one of
      regions above the ruler, each a button that goes there, F2 or a double click renames in place, Delete removes, the
      menu offers the three, and Marker and Region in the toolbar add one at the playhead or over the loop range. [ and ]
      go to the previous and next, 1 to 0 go to a numbered one, and L loops a region or up to the next marker (2026-12-19).
      Still to do: a list view, dragging one along the timeline, and the signature and tempo shown beside them. The terms and the file format existed already.
- [ ] **Reverse and normalize** as offline render ops on take bytes. Time stretch and pitch shift stay out until a DSP design
      exists (see Keyframe).

### Phase B. MIDI editing

- [ ] **Velocity, CC and pitch-bend lanes: what is left.** Not heard: no plugin was listened to under a bend or a controller, including a controller set where a loop comes round or playing starts part way in (HUMANS.md). Not built: curves and ramps (events step), the lane under a clip in the arrangement, a lane for channel pressure, and `clip_transform_notes` leaving events alone.
- [ ] **Record MIDI into a clip: what is left.** Not tried with a real MIDI keyboard (HUMANS.md). Overdub and recording while looping were built 2026-12-19 (passes merge into one clip; Overdub writes into the clip a take meets). Not built: quantize on record, a visible "armed" state beside the selected-track fallback, and Overdub saved with the session (it is a page toggle; Reaper keeps a record mode per track, `I_RECMODE`, 7 for MIDI overdub).
- [ ] **Takes, Reaper's default record mode** (the maintainer chose overdub first, 2026-12-19). REAPER here records in mode 0 (input) with "New recording splits existing items and adds takes" on (action 41330): each pass round a loop, and a take over an existing item, is kept as a take, the last one heard and the others chosen from. Needs takes on a clip in the model, the session format (vocabulary and shapes first), the interface and the scheduler. Then a take while looping without Overdub should make takes rather than merging.
- [ ] **Chance on a note: what is left.** Built 2026-10-24 (`jig:chance`, `src/engine/Chance.js`, `setChance`, the roll's Chance and Set chance, `chance` on a note for the tools; seen in Chrome: all 8 notes of a looped clip set to 50% sounded 27 times in 56 over seven passes, a different count each pass). Left: hearing it; a lane under the notes to see and draw chances, as velocity has; chance on a controller event; a note's chance carried by Reel; MIDI export writes every note whatever its chance (said in the format document, not asked of a person); a screen reader pass on the half-filled mark.
- [ ] **Quantize and transforms: what is left.** Not seen in Chrome: Down, Softer and Louder, touch, Quantize Strength below 100%, and Move: Starts and ends (unit-tested). A screen reader pass over the roll's grid, which now declares its extent (128 rows, row header as column 1): the long help text read on entering it may want shortening. Not built: snapping the keyboard cursor itself, more scales, and keeping the scale choice with the session.
- [ ] **Step input and virtual keyboard: what is left.** Real touch on the on-screen keyboard (the browser tool has no touch input; a touch pointer is captured implicitly, which the release is there for, and a unit test covers it).
- [ ] **MIDI import and export: what is left.** The exported file has not been opened in a real DAW (HUMANS.md). Not built: import into an existing track at the playhead, a choice of which parts to take, export of the loop only, and a tool for agents for either (WAV export has none either, and a file in a tool call is a poor fit). The first `ensureRunning()` before the page has had any user activation never settles; the Import button's own click is the activation, so this only shows when a script delivers a file first.
- [ ] **Multi-clip editing and drum view.** Two clips side by side for reference; a drum lane view where the track holds a kit.
- [ ] **MIDI panic: what is left.** Not tried with a stuck note; the `transport_panic` tool and releasing notes held on the on-screen keyboards are unit-tested and not seen in Chrome.

### Phase C. Mixing, routing and automation

- [ ] **Versions: what is left.** Built 2026-12-23 (`src/ops/Versions.js`, `web/app/Versions.js`, `version_keep` and the rest, `npm run check:versions`):
      the whole piece kept under a name, for a person and for agents. Not built: keeping them in the saved file or across a reload, which needs a decision
      about the project format; saying what differs between two; the simple page; the script, the track colours and the lane sizes, which are not in a version.
- [ ] **Mixer snapshots.** Save and recall every strip and send as one named, undoable object, reusing the snapshot path
      `UndoHistory` takes.
- [ ] **Metering and gain staging.** Phase invert, stereo width, pan law. LUFS, phase correlation and spectrum stay
      meter-only displays if built, never claims about loudness compliance. Built 2026-12-25: stereo meters in the audio thread
      (`src/engine/Metering.js`) for tracks, buses and the master, and `levels_read` for agents (`npm run check:levels`). `audio_measure` measures every
      track in one render, with each side, correlation and level by band. Loudness and true peak
      (`src/engine/Loudness.js`) are on the master strip, in `levels_read` for the master and in `audio_measure` and `audio_compare` for every
      track. A comparison's previews can be matched in loudness, in
      Chat too. Not tried: Firefox, Safari, or the cost on a large project.
- [ ] **Render plugin outputs and MIDI routes separately.** Freeze and Render in place can capture bus inputs, preserve
      audio sends, and restore supported incoming plugin connections. Handling outgoing plugin connections and MIDI sends
      requires keeping those signals live or rendering them separately. An incoming plugin connection also needs care
      when removing it would turn the source into an audible sink or change its MIDI routing.
- [ ] **Render a track that switches between mono and stereo.** Pre-fader renders preserve a constant channel layout.
      To handle changes within one pass, retain the layout of each section through playback and check it against the original panner.

### Phase D. Plugin and effect workflows

- [ ] **Safe mode.** An open-with-FX-bypassed recovery path.
- [ ] **Plugin presets and A/B compare: what is left.** Built 2026-12-23 (`src/ops/PluginSettings.js`, `src/host/PluginPresets.js`,
      `web/app/PluginPresets.js`, the `preset_` tools and `plugin_compare`, `npm run check:plugin-presets`). Presets are kept in the browser by plugin IRI, not in the
      session. A swap between A and B is a revision, since what is heard and saved has changed, but to and fro is at most one undo step. Not built: presets a plugin's
      author ships in its profile (LV2 has `pset:Preset` for this), saving one to a file, with kept chains, and A and B on the simple page.
- [ ] **Kept chains: what is left.** Built 2026-12-23 (`src/ops/TrackChain.js`, `src/host/Chains.js`, `web/app/Chains.js`, the `chain_` tools,
      `npm run check:chains`): a track's plugins kept in the browser as a one-track project, and used on any track. Not built: saving one to a file and
      reading one from a file, for another browser or another person; automation in a chain; foreign plugins, which a chain refuses to load as copying a track does.
- [ ] **MIDI learn and parameter mapping.** Bind a controller to a parameter explicitly, on top of the declared CC bindings
      Quefrency and 8-Bit 8asterd have. A learned binding can also write into the automation lanes.
- [ ] **Input and monitoring FX chains.** Where a chain may sit besides a track and the master: an input monitoring chain, a
      monitoring-only chain that never renders. The render path must exclude the monitoring chain by construction.
- [ ] **Channel strip EQ modal.** A small built-in EQ view per strip using existing plugins, if strips need one at all.

### Phase E. Render, export and delivery

- [ ] **WAM plugins do not load at all yet, so exports and stems wait for that.** Read in the code on 2026-12-26, in the order it has to be done:
      1. The runtime every WAM needs, `web/foreign/wam-host.js`, is third party (MIT) and is not in the repository: `bin/wam-fixtures.js` builds it from a checkout of
         `wam-examples`. Shipping it is the maintainer's decision. `ForeignPlugin.js` also asks for it at `/foreign/`, which is wrong for a page under a path.
      2. Only the Load button passes `foreign: true`. Opening a session, undo, duplicating a track, a chain and Load again do not, so a WAM would come back as a missing plugin.
      3. What a WAM holds is asked for at a save and never given back (`ForeignSupport.add` takes no state).
      4. `WamAdapter.js` sends notes at the time now and not at their own frame, and drops the time of automation. In an export every note of a tick would be wrong.
      5. Then the export: the same consent, and the runtime in the offline context.
- [ ] **Formats: what is left.** WAV, FLAC (`src/host/Flac.js`) and AIFF (`src/host/Aiff.js`, 2026-12-26) are in every export. MP3 and OGG only if the encoder runs in the page (WebCodecs does
      not encode MP3 in every browser, so a WASM encoder may be needed). No FFmpeg dependency: a page cannot shell out. Chrome does not decode AIFF, so an exported one cannot be put back on a track there.
- [x] **Render queue.** Export several is built (`web/app/Batch.js`, `src/host/FileNames.js`): regions, the time selection and the whole project, of the
      mix and of tracks, named by a pattern, in one zip or a folder, with the choices kept in the session (`editor.ttl`). Any file can have a format of its own (`web/app/OwnFormats.js`, 2026-12-26).
- [x] **A connection's `delayFrames` is gone (2026-12-26).** Nothing could set it. A feedback loop takes its delay from the plugins in it, and the engine adds one quantum
      to each loop, without which Firefox is silent (`loopDelays` in `src/compiler/GraphCompiler.js`; `npm run check:alignment` has a loop in Chrome, Firefox was measured by hand).
- [ ] **Feedback loops, what is left.** A loop is refused unless its plugins hold 128 frames, though the engine's own delay would now be enough. Kept
      (2026-12-26), because a loop made by accident can be at full volume at once. A setting that allows them would be the way, if anybody wants one. A loop that feeds nothing outside itself makes no sound, and nothing says so.
- [x] **Session archive, compare.** Comparing with a saved file and with a kept version is built (`web/app/Compare.js`, Versions section), the latter also for agents (`version_compare`; `audio_list` is the audio files for them). Save keeps all audio (maintainer's decision 2026-12-26); the Audio files dialog (`web/app/AudioFiles.js`) lists it, puts it back and exports without what no clip plays. The archive stays the
      zip `src/host/Zip.js` writes.

### Phase F. Project and media management

- [ ] **Recent projects, recovery and autosave: what is left.** Recovery copies are built (`src/host/Recovery.js`, `web/app/Recovery.js`, `recoverySeconds` in
      `web/host.json`): the studio page keeps one copy of a changed session in IndexedDB without an undo step, a save removes it, and the next visit
      offers Recover it or Discard it (seen in Chrome 2026-10-24: a copy was kept after 30 seconds, the undo history stayed at the two real edits, and
      Recover it brought back the plugin and the tempo). Left: the same on the simple page; one copy only, so no list of recent sessions and no
      "reopen the last" choice; a recovery copy of a session with audio files holds them in the browser's quota, which was not tried at size; a
      copy is not taken while a plugin is being loaded, which was not looked at; the origin private file system as a store, and offline use, shared
      with the PWA. Whatever local file storage is chosen must be the layout in [docs/project-folder.md](docs/project-folder.md): the same files a web
      server would serve, relative links, and a Turtle manifest `media.ttl` for the audio files (maintainer's decision 2026-10-24).
- [ ] **Project settings, notes, metadata: what is left.** A save and reopen of a typed title was unit-tested and not clicked through. Not built: a revision note per save, and the title in the page's heading.
- [ ] **Templates: what is left; project tabs.** Not built: templates shipped with the host (presets cover that for now), rename, export and import of a template as a file, and an agent tool for them. Project tabs stay out until sessions are independent documents with no shared audio state.
- [ ] **Media explorer.** Browse the session's audio files and import by drag and drop. A missing file is named on opening and put back with
      Find files (`web/app/MissingAudio.js`, `npm run check:missing-audio`). Left: an agent can give a clip another address
      and cannot send a file.
- [ ] **Undo history panel: what is left.** A few labels are generic (a changeset of several kinds says its first and counts the rest), and the list is not kept across a reload, since history is not saved.

### Phase G. Workflow and customization

- [ ] **Command palette, the rest.** Find an action (`?`, `web/app/Palette.js`, `npm run check:palette`) lists the bars, the tabs, the fields,
      the panels' own buttons (mixer, launcher, piano roll, selected track), the focused thing's menu, each track's menu, the markers and the
      plugins, and runs what is already on the page. Left: an Op that needs a value and has no field to go to, and plugin parameters by name.
- [ ] **Keyboard shortcuts and profiles.** A searchable shortcut list, scoped rebinding with conflict checks, import and export
      of named profiles, all from one binding store. The keys are hardcoded in the files that handle them today and only listed, not read, by `src/ui/KeyTable.js`. The default
      is chosen (Reaper's, then Ableton's: docs/key-bindings.md, 2026-12-19); the machinery is left.
- [ ] **Screensets, toolbar editor, big clock.** Saved panel layouts, an editable transport toolbar, a large timecode display.
      Layout is editor metadata, stored apart like node positions.
- [ ] **Themes and high contrast.** A theme editor over CSS variables plus one tested high-contrast theme; the generated panel
      must pass in every theme, and reduced motion is checked against the new view.
- [ ] **Help overlay and getting started.** A first-run guide over the real page and a help overlay naming the current keys,
      generated from the binding store, never hardcoded.
- [ ] **Detached mixer and piano roll.** Pop a panel into a second window that follows the same model; only if window sync
      stays exact.
- [ ] **Narrow-layout pass.** One measured check per new view in a real browser at phone width.

## Web-native Jiggy, and a mobile PWA

From the inbox, 2026-09-30. Both directions need a design note in `docs/` before code, since both touch the "host is a page,
plugins are IRIs" premise.

- [ ] **Investigate what would make Jiggy more Web-native.** Questions for a design note, each with what the answer would cost,
      ranked by cost and by fit with the premise:
      1. *Discovery.* Can the browser search plugin-universe.com's public SPARQL and MCP endpoints directly and offer Jigs the
         catalogue marks as compatible? Needs CORS on those endpoints (check, do not assume) and a rule for trusting what it
         returns: a catalogue entry is a claim, and the profile at the plugin's own IRI is the authority.
      2. *Sync between instances* (see [docs/collaboration.md](docs/collaboration.md)). Two or more pages sharing one session live. Peer to peer first (WebRTC data channels; a
         signalling step needs a minimal server or a copy-and-paste offer; failing that a small relay). The wire could be
         changesets over a channel with the revision as the conflict check. Decide what does not sync (the transport clock,
         the audio, editor state) before any code.
      3. *Others to weigh:* Web Bluetooth MIDI for controllers; Web Locks and BroadcastChannel for two tabs of one session;
         installable plugin collections by URL.
- [ ] **The PWA.**
      - Web Share Target and File Handling: a shared or opened `.ttl`, `.zip` or plugin bundle opens as a session or bundle
        through the same path as Open.
      - Offline use and recovery depend on Phase F's store (the origin private file system is the candidate): one store, two
        front ends. A real offline network and a real phone are unchecked.
      - The simple page: one click on "Change the sound" once left its card closed and did not reproduce; reduced motion and a
        screen reader pass; a real phone.
      - `web/foreign/probe.html` (manual, absolute paths, needs the WAM example built) and a real WAM plugin have not been
        re-run since the container paths were derived from the scope.
      - A constraint to keep: an app-wide service worker must never answer a plugin resource in a way that skips the digest
        check; a cached response is still verified when instantiated.

## Docs and cross-links

- [ ] **Cross-link the JigDAW pages, Jiggy and `~/github/plugin-universe`.** Plugin-universe's own pages should link back to
      the spec and to Jiggy at strandz.it/jiggy/ (a change in that repository, made and checked there). Nothing checks that an
      external link resolves, so a moved page still passes. A check needs network access, which the offline-first test rule
      argues against, so a scheduled check is the likelier shape.

## Desktop and agents

Follow [the desktop plan](docs/desktop-plan.md). Phase 1 can run in the current development checkout.

### 1. Evaluate an edit by rendering it

- [x] Verify baseline variation with a random-phase AudioWorklet. Record it alongside a synthetic
      live MediaStream and replay both takes through both mixes in `npm run check:audio-comparison`.
- [x] Compare later passages with a range-only capture. Render from beat zero to preserve
      plugin state, with a silent mono buffer required by the browser. The browser check
      compares a passage after two minutes.

### 2. Package the local application

- [x] Add a loopback launcher to the app zip with second-launch reuse and an opt-in paired
      HTTP MCP bridge. Check staged startup, reuse and shutdown on Linux.
- [x] Add desktop archives with the Node runtime and installed dependencies. Test the extracted
      package locally on Linux and add startup, HTTP MCP and shutdown checks to the CI matrix.
- [x] Crash a Chrome renderer on Linux, recover an audio-only session, and verify bridge
      disconnect, re-pairing and identical audio measurements in `npm run check:desktop-recovery`.
- [ ] Verify default-browser launch on all three platforms, plus session recovery and bridge
      disconnect on macOS and Windows.
- [x] Replace a Linux desktop installation on the same origin and verify recovery of recorded
      media and a bundled plugin IRI with `npm run check:desktop-upgrade`.
- [x] Keep the browser launcher for this phase. Revisit Electron when a dedicated window,
      automatic updates or a specific audio device workflow requires it.

### 3. Complete MCP coverage

- [x] Drive audio clip edits, comparison, audition and stem ZIP export through the HTTP MCP bridge.
- [x] Expose project open and save through the existing session code. Verify stale and invalid project
      opens leave the edit intact, and a saved ZIP reopens with its recorded media through HTTP MCP.
- [x] Verify revision waits and failure reporting, including re-pairing after an edit and
      disconnect during a call.

### 4. Add services

- [x] Add an opt-in Freesound search tool through a configured loopback MCP sidecar.
      Keep its API key in the sidecar and require the launch flag each time.
- [ ] Connect an external MCP service with explicit permissions, credential storage, cancellation and timeouts.
- [x] Play and stop results from the latest Freesound search in the paired browser. Check
      playback, disconnect and project revision with `npm run check:freesound-preview`.
- [x] Import a licensed Freesound preview onto a track with Turtle attribution. Reopen
      and re-save from a different browser origin without access to the sample URL.
- [ ] Try a live Freesound import and transfer the archive to another machine.
- [x] Add an optional FFmpeg utility that combines a rendered stereo WAV and a still
      image into an MP4 for manual upload to YouTube.
- [x] Expose still-image video export as an opt-in desktop MCP service with progress and cancellation.
      Keep access within a launch-selected folder.

### 5. Add Chat

- [x] Put the Basalt and llama.cpp tool loop in an Advanced Chat tab. Show the starting project revision,
      outgoing data, tool progress and a stop control. Check a tool call and cancel in Chromium.
- [x] Audition the latest comparison in Chat, review proposed calls and apply or skip them.
      Verify undo and refusal of a stale proposal in Chromium.
- [x] Add optional selection and time-range context to Chat. Show the data before sending.
- [x] Stream model text into Chat and wait for a complete response before running its tool calls.
- [x] Make it look and work like a chat: replies as Markdown, tool calls folded to a line, a message box at the foot, and a model
      that is given the conversation so far (`src/ui/Markdown.js`, `src/ui/ChatLog.js`, `npm run check:chat`).
- [ ] Keep a conversation over a reload, and shorten a long one before it outgrows the model's context.
- [ ] Add provider support with local credential handling and optional project history.

### 6. Work on a song remotely

- [ ] Extend the existing [live collaboration tests](docs/collaboration.md) to a band and an agent.
      Check room permissions, media transfer, concurrent edits and reconnects during a private preview.
      Reject stale proposals and verify all replicas converge.

### 7. Several agents and a person on one session

Built 2026-12-22 and described in [webmcp.md](docs/webmcp.md#several-agents-on-one-session). Checked in headless Chrome with
three MCP clients by `npm run check:together`. Left:

- [ ] **Watch real agents of different kinds do it.** The check's agents are scripts. Whether a model reads `unread`, claims (`track_claim`) what it is
      taking and leaves other tracks alone has not been seen.
- [ ] A screen reader pass on the Working together section.

### 8. Audio-reactive visuals

Built 2026-12-22 (`src/visual/`, `web/app/Visuals.js`, `npm run check:visuals`): twelve looks and a medley of them, drawn in plain JavaScript, so the page and the
video share one renderer, and a video from the command line, an agent or the page. Butterchurn was not needed. Left:

- [x] An Export button in the Visuals window: choose a folder, and the video and the WAV of the mix are saved there. Under `npm run serve` as well
      as the desktop launcher (2026-12-23).
- [ ] Watch each look with real music for a whole piece, and judge the finished video at full size after YouTube has encoded it
      (a person's job). They have been looked at over stretches of real tunes, as stills and not as they move.
- [ ] Medley changes on a hit in the sound. In the window it could change at a bar line of the piece, which a video made from a WAV cannot know.

## Ardour review (2026-12-21, from ~/github/ardour menus/source)

Reviewed Ardour 8's top-level menus (`gtk2_ardour/ardour.menus.in`) and action names to find features that make sense for Jiggy.
Jiggy is web-native, single-page, plugin-IRI centred and agent-operable; Ardour is a native workstation. Items already tracked in
TODO are noted rather than duplicated.

Makes sense for Jiggy (additions / gaps):

- [ ] **Range operations (ripple-style).** Ardour has cut/copy/delete section and ripple/preserve-gap behaviour around ranges.
      Partly covered by Phase A "Razor areas, ripple modes, time selection ops"; keep that item as the owner; add: range select
      across tracks with explicit gap/preserve choice, and "insert silence"/"remove time" as named Ops.
- [ ] **Nudge and move by musical/time units.** Ardour exposes nudge forward/backward, by grid/capture offset, move playhead and
      selection edges by grid/region boundaries. Jiggy has fine nudge partly in clips TODO; add a single nudge Op family covering
      clips, selection edges, playhead and markers with bar/beat/ms units.
- [ ] **Track groups and a simple VCA/bus gain control.** Ardour has edit/mix groups and VCAs. Folders/buses exist in Jiggy;
      group edit/mute/solo/link and a lightweight gain master for a group would fit the track view. Needs a design note (editor-graph
      shape, how it interacts with folders/buses and undo).
- [ ] **Polarity invert and phase tools.** Ardour has polarity toggles per region/route. TODO already names phase invert under
      "Metering and gain staging"; keep there but make per-track/per-region polarity explicit.
- [x] **Session snapshots/variants.** Built as versions (see "Versions: what is left"), which last while the session is open. Whether the saved file
      should hold them is the open question there.
- [ ] **Import/export of track/strip settings.** Ardour has import/export track/bus strips, plugin presets and mixer settings
      (Lua). Jiggy has kept chains and a plugin preset TODO item; add strip export/import as the same object (ports/settings/routing
      for one track). A kept chain is already a one-track project, so the strip is what that file would also hold.
- [ ] **Select by position/range.** Ardour has select all before/after cursor, between cursors, in loop/punch range, by region
      range. Useful keyboard/agent selection ops; add to Phase A / selection work as concrete Op names.
- [ ] **Capture cleanup/archive.** Ardour has cleanup unused regions/sources/peaks and archive. Jiggy has missing media, and Audio files,
      which lists unused takes and exports without them. Save never drops one.
- [ ] **MIDI note transforms beyond current set.** Ardour has legatize, quantize, transpose, transform, deinterlace, remove overlap,
      patch change insert. Some exist in Jiggy; "remove overlap", "deinterlace/split by channel/pitch", and patch/program change events
      are still missing and fit Phase B.
- [ ] **Source audition / region preview.** Ardour can audition regions/files. A browser-safe preview path (no graph mutation, stops on
      navigate) would fit the browser/media panels.

Not a good fit now (or already covered differently):

- Video timeline/monitor/xjadeo (native/video-specific; only revisit if web video becomes a real target).
- OSC/control-surface matrix as Ardour models it (WebMIDI/WebMCP/browser UI cover the web case; revisit only for specific hardware workflows).
- CD markers/export details (niche; only if export formats expand).
- Lua scripting inside the host (Reel/JS + WebMCP already cover scripting/agent control).
- VST/AU/LV2 plugin hosting details (Jig is the native format; foreign bridges are separate).

## Before there is code

Determined 2026-09-26 from `docs/testbed.md`'s "What nothing exercises yet". Each item is the smallest plugin or host behaviour
covering one unused clause.

- [ ] **Nested plugins, what is left.** Specified in [docs/nested-plugins.md](docs/nested-plugins.md) and built (a composite
      loads whole or not at all, saves, undoes as one edit, plays like its members wired by hand). Still to do: packing from
      the page (the Op and the agent tool `composite_pack` exist; the page has no way to select several plugins and ask for
      it), putting a packed composite in the selection's place once it is somewhere a host can fetch it, and the MIDI monitor
      across a composite's boundary (`midiActivity` shows nothing for it). The native adapter says a composite is one and
      that it cannot run it; running a linear composite there, which is already a chain, is the next step for it.
- [ ] **A plugin that prefers shared memory, and an isolated host mode to run it in.** Covers contract section 2.3. Smallest
      plugin: declares `jig:prefers jig:SharedMemory` with the mandated fallback to port transfer. Host side: an opt-in isolated
      serve mode, since the baseline must not require isolation of itself. Test both paths.
- [ ] **Tremolo's interface-to-processor direction through the opaque relay.** Covers `docs/messaging.md` section 2.4. The
      processor-to-interface direction is done; the reverse direction has no real user beyond the fakes.

## Loose ends

- [ ] **Run the suite with Chrome.** `tests/bin/check-skins.test.js` is skipped when `CHROME_BIN` is unset and there is no system
      Chrome, so it had been failing unseen here (its expectation was older than allowing `<button>`; fixed 2026-12-22). Decide
      whether a missing Chrome should fail the suite, or set `CHROME_BIN` wherever it is run.

0. **Files past 500 lines that are not split.** Split on 2026-10-24, each keeping its front door: `src/mcp/tools.js` (now `src/mcp/tools/`),
   `src/ops/OpDispatcher.js`, `src/model/Project.js`, `src/engine/Engine.js`, `src/ui/PianoRoll.js`, `web/app/Rack.js`, `src/rdf/ProjectReader.js`; all
   were about 520 lines or fewer then. `src/ui/PianoRoll.js` grew to 595 with the roll keys and was split again on 2026-12-19: the keys are `src/ui/RollKeys.js` (437 and 194). Left, and each is a decision: the Rust plugin sources (about 20 files, 500 to 1300 lines; a rebuild changes a module's
   digest, which every pin and signature on it names, so a source-only move is a change the maintainer should choose), `plugins/mop/opal/opal.c`
   (third-party, left unmodified by rule), the native adapter's C++ (`JigdawUI.cpp`, `Module.cpp`), `plugins/*/*-processor.js` ports of VST3 code, and
   the test files past 500 lines (`tests/ops/OpDispatcher.test.js` 1636, `tests/mcp/tools.test.js` 1239, `tests/ui/PianoRoll.test.js` 905, and others),
   which mirror `src/` and would follow the splits.

1. **A note that starts before the loop start is not struck again on a later pass**, even when it is still sounding across
   the loop start (`src/engine/Scheduler.js`). Audio clips are heard from the loop start on each pass since 2026-12-19, as
   Reaper does; for a note, whether to retrigger is a musical choice, and Reaper does not by default.
2. **A plugin editor's `jig:integrity` is not checked.** A browser cannot verify a frame's document against a digest the way it
   can a script, and fetching it first to check and then framing it is two fetches that can differ. The frame is sandboxed on
   the plugin's own origin either way; the digest is a claim nothing tests.

3. **Two audio-render tests time out in a full parallel run.** `tests/host/presetRender.test.js` (glass-hours, and the Conductor driving Generative Gamelan) take 27 to 52 s alone and have the
   120 s and 30 s caps, so they fail now and then when the other suites compete for the machine (seen 2026-10-22 and 2026-10-23, with the Conductor test too once, green on rerun and alone; the load average on the machine was 17 to 32 from other programs at the time). Not a regression in any case; the
   fix is a longer cap or running that file apart from the rest, which is the maintainer's call on how long the suite should be allowed to take.

## Recurring, check periodically

- [ ] **Check builds for warning messages, and fix what is fixable locally.** The Rust plugins build with only the
      `private_interfaces` notice on the ABI pointer exports, shared with every worked sibling; resolving it in one plugin
      would diverge that plugin from the rest, so it stands until it is resolved everywhere at once. Anything beyond that is a
      defect to fix where it appears.
- [ ] **Play every preset in a real browser after a change to a plugin processor or the engine**, measuring each track and not
      only the master. The offline check (`tests/host/presetRender.test.js`) covers what the offline host models; Dice was
      silent in Chrome for weeks while it passed (MISTAKES.md).
