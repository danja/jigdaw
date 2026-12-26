# What Jiggy does

Jiggy is a testbed DAW for the Jig plugin format: a page that loads Jigs by IRI, plays and edits a piece, and
saves it as RDF. This document lists what it does now. It is a catalogue of what is built, not a
plan; what is not built is in [TODO.md](../TODO.md), and where Jiggy stands against other browser
DAWs is in [usp.md](usp.md). A figure here is checked by a test against what it counts.

There are two pages over one model and one set of operations. The **studio** (`index.html`) is the
whole thing: a track view, plugin routing, automation and rendering. The **simple page**
(`simple.html`) is for playing with a piece: pick a tune, press Play, change the sound. A phone
starts on the simple page.

## Playing

- Play, Stop and Loop in the transport bar at the foot of the window, as in Reaper, with the position in large
  figures beside them and the tempo and time signature at the right; it stays there while the page scrolls. Save,
  Open, Undo and the level meter are in the bar at the top. The loop can be drawn on the timeline and is played as a loop.
  As in Reaper, where the loop is linked to the time selection, a drag on an empty part of a lane sets the loop, and
  Shift with a drag there moves it; a double click there still adds a clip.
  As in Reaper, only a play that crosses the loop end from before it comes round: one started at or after the loop end
  plays on through the song, and the position shows where it is (`Transport.loopsFrom`, used by the notes, the audio
  clips, the click, a script's clock and the position alike). An audio clip that crosses the loop start is heard from
  there on every pass, and a play or seek that lands inside an audio clip plays the rest of it; a note that began before
  either is not struck late.
- Record keeps each track as it was heard as an audio clip, in one edit, so one undo takes the pass
  back out.
- Web MIDI input plays into the armed track, or the selected one when none is armed, with a note
  stamp located by stream position.
- A microphone can be recorded into a new track from the simple page.
- Each channel's FX editor on the Mixer tab has, for every plugin, Bypass, Move earlier and later, Replace, Controls and Remove, and a
  right-click or Shift+F10 menu with the same actions. The master has the same list and a Listen in mono switch, a listening aid
  that is not saved and not in an export.
- In the studio, Mic in feeds the selected track from a microphone, chosen from a list when the browser has more than one.
  It is heard through that track like anything else on it; Record takes a track with a live input before its fader, so
  muting the track keeps a person out of the speakers and leaves the take intact.
- Events are scheduled ahead of the audio clock and located by stream position, never by block
  count, so a note fires in the block that contains it.

## The track view

- **Tracks.** Rename, colour, lane sizes (set by Page Up and Page Down on the track name, the lane menu or Expand, or drag the bottom edge of a lane to any height; Escape cancels the drag), Level and Pan as small knobs in the row with Mute and Solo, an FX button that opens the chain editor even on an empty track, reorder (Alt with Up or Down on a name), select several
  and edit them together, delete with their plugins in one undoable step. A track says its own latency
  and how much it was delayed to line up with the others.
- **Go to a position.** A click on the bar and beat readout, or Ctrl or Cmd + J anywhere (Reaper's Jump to time), opens a
  field: a bar and beat (`5.3`, or `5.3.50` for half way through the beat) or minutes and seconds (`1:20.5`, read through the
  tempo map), then Enter. A position it cannot read keeps the field open, marked invalid, with the reason. Seen in Chrome on
  2026-12-19 with real keys and a real click.
- **Moving and setting the loop.** A drag on the loop brace moves the whole loop at its length, and Alt with Left or Right
  on either edge does the same from the keyboard. L on a focused region loops it, and L on a marker loops up to the next
  marker (as Reaper selects between two markers); both are in their menus too. Seen in Chrome on 2026-12-19: a real 8-beat
  drag moved 4 to 12 onto 12 to 20, and L on a region looped it.
- **Trigger buttons.** A port marked `pprops:trigger` (contract section 5.6), such as DrumGen's New, Mutate and Fill, is a
  button on the panel and in an HTML skin, `press beats.fill` in a script, and a `trigger` message from a plugin's own
  editor (JigMeter's Reset, seen working in Chrome by a real click on 2026-12-19). A press holds the maximum for exactly one
  render quantum, scheduled in whole frames, and is never saved, undone, automated or offered for modulation. Pressed in
  Chrome by Enter and by a click on 2026-12-19: each scheduled 1 then 0 exactly 128 frames apart, and the revision did not move.
- **Markers and regions.** A lane of named markers and one of named regions above the ruler, as a DAW shows the sections
  of a piece. Each is a button: Enter or a click moves the playhead there, F2 or a double click renames it in place,
  Delete removes it, and the menu offers the same. Marker adds one at the playhead and Region one over the loop range
  (offered only while there is a loop range). A lane is left out while it has nothing in it. Seen in Chrome on
  2026-12-19 with real keys and a real click, on Glass Hours, whose six markers and six regions were saved and read
  before this but never drawn.
- **Tempo and signature lane.** Under the markers, the tempo and the time signature where they change ("104 4/4" at bar
  1, "140 7/8" further on, an arrow where a tempo is reached by a ramp), read from the same tempo map the engine plays,
  so a tempo automation lane is what it says. A list a screen reader can walk, each entry with its bar and beat. Bars
  follow a signature change everywhere in the arrangement: the ruler, the bar lines, the position, the click's accent,
  snapping to the bar and every "bar 3 beat 2" a label says. The piano roll still counts its clip's bars at one length.
- **Clip names.** A clip can be named (`rdfs:label` in the file): F2 or Rename in its menu opens a field over it, Enter
  keeps the name, Escape cancels, and an empty name takes it away. The name is shown before what the clip holds and
  said first. Split, duplicate, copy and paste keep it, and a locked clip can still be renamed.
- **Timeline.** A ruler with zoom, a snap grid (bar, beat, halves, quarters, eighths, off), a loop row with
  a draggable brace, and a playhead that follows and stops following when you scroll.
- **Dock.** A panel under the lanes that follows the selection: a MIDI clip opens the piano roll, an audio
  clip its numbers, a track its chain and routing, a plugin its ports and connections.
- **Clips.** MIDI and audio, added from a lane, imported from a file, or recorded. Move and resize by drag
  or by keys; drag the left edge to trim the start, and drag one of several selected clips to move them all, as one
  undo (Escape during either puts them back). A drag that starts in the empty space below the tracks draws a box, and
  the clips it touches are chosen (with Shift, added); Escape puts the choice back. A click without a drag chooses the
  clip under it, and where there is none does nothing. With one clip chosen, Ctrl (Cmd) and a drag on an empty lane
  draws a copy of it over that span; drawn longer, the copy repeats the clip, MIDI or audio. Split at the playhead (S), duplicate (Ctrl+D), mute (Alt+M), lock (L),
  trim the start or end to the playhead ([ and ]), copy, cut and paste (Ctrl or Cmd with C, X and V), delete, colour. Each is one edit
  and one undo, with a button for each above the lanes for a phone. Cuts and trims snap to the grid.
  Audio clips have fades in and out, straight lines in level.
- **Razor area.** A stretch of time across several tracks, edited as one, whatever clips begin and end in it. Press **Razor** above the lanes and drag over
  them, clips included, or choose **Razor area over the time selection** on a track's menu, which takes every chosen track. Press the area for what can be done with it:
  copy, cut, delete, delete and close the gap, split at both edges, or export its tracks as files, and paste at the playhead. Drag it to move what is in it to
  another time or to other tracks, over what is there, or with Ctrl (Cmd) to put a copy there; Escape during the drag leaves it. A clip that crosses an edge is cut there and the part outside stays.
  Each is one undo, and a locked clip refuses all of it. A copy keeps the silence at the start of the area. The arrows move the area, and with Shift stretch it ([key bindings](key-bindings.md)).
  Closing the gap moves what comes after on the tracks of the area and nothing on the others, so choose every track to take a bar out of the piece; the markers and the tempo stay.
  Automation is left alone, as in REAPER by default. **Take automation along**, in the area's menu where its tracks have any, takes the envelopes of their plugins with a move, a copy and paste,
  or a closed gap, in place of what they did there. An envelope belongs to its plugin, so it goes to another time and not to another track, and after a move the old place keeps its automation. The master's
  envelopes and the tempo never move. A smooth curve that is cut is redrawn as short straight lines. There is one area at a time, and it is not saved with the session.
- **Piano roll.** Draw, move, resize and delete notes with the pointer or the keyboard, with an audition. Its keys are
  Reaper's MIDI editor's: Ctrl with the arrows moves notes, S splits, Ctrl+D duplicates, I inserts, Q quantizes, Ctrl+Space
  chooses. It pages along with the playhead while the arrangement's Follow is on.
  Whole-note edits sit above the grid, each one edit and one undo: quantize, transpose, softer and louder, reverse, invert, humanize,
  legato (each note held until the next starts) and strum (each chord rolled upward by a sixteenth).

- **Keys, Reaper's by default.** Space plays and stops, R loops, M adds a marker, [ and ] go between markers, Ctrl+J goes to a
  position, and a clip duplicates with Ctrl+D and mutes with Alt+M; where Reaper has no key, Ableton's. Which key comes from
  where, and the few Jiggy chose, is [key-bindings.md](key-bindings.md). **Find an action** (its button, or ?) runs any action by name: type a few letters and press Enter. A Keys button and F1 open a dialog listing them by
  what has to be focused. The list is data (`src/ui/KeyTable.js`) and `tests/ui/KeyTable.test.js` fires each row's keys at the
  real control, and holds the keys a context menu shows to the same list, so a listed key that does nothing fails.

## Plugins and routing

- **Finding and loading.** A browser panel searches a catalogue of Jigs by role, signal and other facets,
  loads one by IRI, and opens a collection or a preset. The page checks every file's digest before it runs.
- **Rendering in Firefox.** Firefox cannot pause an offline render, so there it is slowed to the pace the notes are scheduled at. The
  185 second Drummer Boy took 40 seconds in Firefox 162, with every bar within 1 dB of Chrome's, and its video was made from it (2026-12-24).
- **A link to a song.** `?song=<name>` opens a piece from `web/songs` on arrival; see [pwa.md](pwa.md). Opened and played in Chrome
  on 2026-12-24 with `?song=drummer-boy`, a fifteen plugin piece built over MCP
  ([how](../examples/mcp/README.md#drummer-boy)).
- **Generated panels.** Every plugin's controls are drawn from its declared ports, so there is no
  per-plugin interface code: knobs, selectors and switches with units spoken out, named and reachable by
  keyboard.
- **A plugin's own editor** opens by itself once, when a person adds the plugin, and never for the plugins of a session
  or preset being opened, which opens with its editors shut, as a DAW opens a project with its plugin windows closed.
  On a screen 1200px wide or more the editors sit beside the arrangement and stay in view as the page scrolls; below
  that they follow the tabs, and a new one is scrolled into view. Seen in Chrome on 2026-12-19 at 1920px and 900px.
- **Chain strip.** Under each track, its plugins in signal order with what each takes and gives. Bypass a
  plugin (it keeps its state, passes the signal on, and is put back instantly). Move one earlier or later
  (Alt with Left or Right, or the buttons), which rewires the joins as one edit. A bypassed plugin that is the first on a bus or on the
  master passes on what arrives there, and what the track's own audio clips play into it.
- **A plugin that does not load keeps its place.** When a plugin's host is down as a session opens, or as an undo wants the plugin
  back, its node stays with its settings, connections and automation, the sound goes round it, and saving keeps it. The Plugins tab
  says why it is silent, and **Load again** is there, in the chain strip, in the FX list and in the bar shown after opening, which tries all of
  them. A host that takes a request and never answers is waited for once, not once for each of its plugins. Loading again is not an
  edit, so there is nothing to undo. Exports and freezes are refused while one is missing, naming it. Checked in Chrome by `npm run check:missing-plugin`: the render after loading again is the one there was.
- **Audio that is not there is named and can be put back.** When a session's audio files cannot be fetched, the bar at the foot of the page
  says which, on which tracks, and offers Find files, Load again and Dismiss. Files chosen are matched by their content, then by
  name, so a renamed file is still found; the very file goes back without an edit, and another in its place is one undo step. Find file in
  the clip's editor does it for one clip, and is Replace file when nothing is missing. An agent sees the list as `missingAudio` in
  `status`. Exports, freezes and comparisons are refused while a file is missing. Checked in Chrome by `npm run check:missing-audio`.
- **Visuals.** The Visuals button in the toolbar opens a small window of pictures that move with the music, after MilkDrop: Tunnel, Liquid and Petals (the
  waveform, bent), Roofs (a flock with electric arcs), Tubes (threads in a flow), Mountain (sand on a ringing plate), Tides (water and
  jellyfish), Coral (a pattern that grows and divides), Avalanche (falling sand, mirrored), Lava, Crystal (a turning solid of four
  dimensions) and the calm Drift. Medley, which it starts with, plays them all: every quarter of a minute or so a beat melts it into what one
  look draws, moved the way another moves. Several began as ideas in [Hillside](https://github.com/danja/hillside). It has New pattern, Full screen and, where Jiggy runs on your own computer with FFmpeg, Export: choose a folder, and the whole piece is saved
  there as an MP4 for YouTube, or a square or upright one, and as a WAV
  ([deployment.md](deployment.md#make-a-video-from-a-rendered-mix)). Off until opened, and it changes nothing in the project. The page and the
  video draw with the same code (`src/visual/`), from the sound alone, so a video is the same each time it is made. No part of the picture can
  brighten fast enough to flash more than three times a second, which `tests/visual/Visualiser.test.js` counts over sound made to
  provoke it. Checked in Chrome by `npm run check:visuals`.
- **Composite plugins.** A plugin made of other plugins, such as an effects rack, loads as one plugin: one node, with the few
  controls its author exposed, which saves and reopens, undoes as one edit and is bypassed as a whole. Its members are loaded and wired
  behind it and compensated for latency as if wired by hand, and a bad member refuses the whole thing, naming it. The page generates its
  panel from the controls the author exposed. This was run in Chrome on 2026-10-02: it loads from an IRI, a real key played through it is
  governed by its Drive control, a composite pinned to a profile that has since changed is refused with the session untouched, and remove
  and undo restore it. A second run covered a MIDI clip played from the transport through Pulse and the rack (silent at Drive 0, a peak of
  0.25 at the default), saving a session and reopening it with the setting and the author's voicing restored, and the Routing and Mixer
  tabs. Its catalogue search lists it as loadable, and `plugins/stomp-rack/` is the worked example. Not yet done: a phone, listening to it, and loading it from a
  search result, which fetches the canonical address and so waits for the rack to be deployed. A composite's card has an **Unpack** button, on
  composites only: it turns the rack back into the plugins it is made of, each with the value it had inside, joined to what the rack was joined
  to, as one undo step (checked in Chrome: Drive 0.6 became Boost's Gain 0.6, and the author's tremolo rate became a knob). The agent tools
  `node_unpack` and `composite_pack` do the same, and the second describes a selection as a composite profile to publish and changes nothing.
  See [nested-plugins.md](nested-plugins.md).
- **Replace a plugin.** A Replace button on each plugin in the chain strip opens the Browser, says which plugin the next Load takes
  the place of, and the Load swaps it in as one undoable edit (the agent tool is `node_swap`). The new plugin keeps the track, the
  joins whose ports it also has, the settings whose parameters it also has, the label a person gave, bypass, and the track's or master's
  input role; what it could not take is listed in the log in words. Refused for a composite and for a plugin with automation on it.
  Seen in Chrome on 2026-10-23: Tremolo in a Pulse, Tremolo, Cascade chain replaced by Boost, joined as before, undone by Ctrl+Z.
- **Routing matrix.** Every output against every input, joined or not, by pointer or arrow keys.
- **Connections.** Audio and MIDI, within a track or across tracks. A connection that would make a loop
  with no declared delay is refused with the reason, and so is a loop of MIDI connections. A MIDI
  connection can be watched: the last 24 events over it, in words.
- **Mixer channels.** The Mixer tab draws each track, and the master, as a channel: a Pan knob on top, a Level fader standing up
  below it with the level meter standing beside it (the fader is the native range laid on its side, so the arrow keys, Home and End
  and the value in decibels are the platform's), then Mute over Solo. A channel is 96px wide. Channels sit side by side and wrap, with
  the master at the right end. Seen in Chrome on 2026-10-24: a click above the
  middle of the master fader raised it to +2.2 dB and Down lowered it a step each press.
  **FX** opens the same chain editor in the arrangement, mixer and master. The number beside FX counts the plugins.
  Search by name and choose Add to append a plugin. The list starts with effects. Choose Instruments or All plugins to widen it.
  The chain runs from top to bottom. Use Up and Down to swap neighbouring effects, or Controls to edit a plugin.
  Replace keeps the slot in the chain. Remove reconnects neighbours where the route is unambiguous.
  Edits take effect immediately. Done or Escape closes the editor.
- **Render to audio.** Right click a track header or press Shift+F10 on it and choose **Render to audio**.
  Jiggy renders from the start of the arrangement with the track's plugins, level and pan, followed by two seconds
  for effects to ring out. The dialog draws the waveform as it renders. The result appears as an audio clip on a
  new track immediately below the source. Jiggy mutes the original after a successful render.
  If the original was soloed, the new track takes over as solo. Undo removes the new track and restores the original's channel settings.
- **Mouse gestures and context menus.** Right click on a clip, a track's header, an empty stretch of lane, a plugin in a chain or a
  mixer channel opens a menu of the actions that thing already has on buttons and keys; the Menu key or Shift+F10 opens the same menu
  for whatever has the focus. A menu follows the ARIA menu pattern (Up, Down, Home, End, Enter, Escape, focus back where it came from),
  and an action that cannot act is left out. Double click on empty lane adds a MIDI clip there on the grid, on a track's name moves the
  focus to its name field, and on a plugin in a chain shows its controls on the Plugins tab. Escape during a clip, track or folder drag puts it
  back. A single click still selects, and on a clip also opens it; Space on a focused clip adds it to the selection or takes it out, and Enter opens it. Seen in Chrome on 2026-10-24: the clip, lane, track and mixer menus,
  Duplicate by keyboard from a menu, Shift+F10 on a track name, and a double click on a name selecting its field. Not yet: a hover
  preview, menus on clips in the piano roll or on automation points.
- **Clip launcher.** The Launcher tab is a grid: a column per track that has a MIDI input, a row per scene, and a cell per slot that says its state
  in words (stopped, queued, playing, stopping, or empty). Pressing a cell launches its clip at the next boundary of the Launch on setting; pressing
  an empty cell adds a one-bar clip and opens the piano roll; a scene button launches a row, Stop stops a track and Stop all every track. Arrow keys
  move over the grid, and right click or the Menu key offers Launch, Stop, Edit the notes and Delete. The tools `launcher_launch`, `launcher_stop`,
  `launcher_quantise` and `launcher_state` do the same for an agent. Launching changes no revision and is not saved. See
  [clip-launcher.md](clip-launcher.md).
- **Euclidean rhythm.** Above the note roll, Note, Onsets, Steps, Rotate and A step is, with Lay rhythm, put that many onsets spread as evenly as they
  can be over the steps into the open clip, repeated to fill it. Notes already at that note are replaced and the rest are kept, and the text beside it says
  so. One undo step; the same edit as the `clip_euclidean` tool. Seen in Chrome: 5 in 8 sixteenths laid over a four beat clip.
- **Chance on a note.** Choose notes in the piano roll (or none, for all of them), pick a percentage beside Chance and press Set chance: each of those notes
  then sounds only that often each time it comes round, drawn from where and when it falls so a render repeats exactly, and again on every pass of a loop. A note with a
  chance is a half-filled square in the roll and is said as "50 percent chance of sounding"; 100% takes the chance away. The tool is `clip_transform_notes` with
  `setChance`, and `chance` can be given on a note to `clip_set_notes`.
- **Show.** A Show control at the left of the transport bar chooses how much of the studio is drawn: Simple (13 controls, no tabs), Standard (22, five tabs: Arrangement, Plugins, Mixer, Launcher and Settings) or Advanced (25, seven tabs). A control the step does not reach is left out of the layout, the tab order and the accessibility tree, not disabled. A narrow screen starts on Simple and a wide one on Standard, a choice is remembered in this browser, and asking from code for a tab the step does not draw says which step does and offers to show it. The list is `src/ui/Show.js` and `tests/web/Show.test.js` binds it to the page. Seen in Chrome on 2026-10-26. See [learning-curve.md](learning-curve.md).
- **Start screen.** An empty arrangement offers Play a tune (the bundled presets, the same names as the simple page), Start a new piece (a track with a sound, an empty track, find a plugin), From a template (shown only when some are saved) and Open a saved piece, each a button under its own heading. See [learning-curve.md](learning-curve.md). Seen in Chrome on 2026-10-26.
- **Add a track.** Add track in the arrangement, and "A track with a sound" on the start screen, open a dialog of the instruments this host can run. The sounds are listed as Instruments, Make notes for me (a generator and an instrument on one track: a bass line, a melody), Drums and Voice (a microphone). Hear plays four notes through a trial track that is taken away again (never an undo step), Add keeps the sound on a new track as one undo step, and An empty track and Cancel are there too. A drum sound can be a kit played by a beat generator ("DrumKit with DrumGen"): the two are loaded and joined on one track, a key or a clip plays the kit, Play runs the beat, and the Plugins tab opens on the Feel pad. Seen in Chrome on 2026-10-26, with the level measured on the trial track. See [learning-curve.md](learning-curve.md).
- **The transport in groups.** The bar is named groups (Sounds and help, Play, Tempo and time, Input, Edit, File, Output) so a screen reader says where a control is. Play, Stop, Record, Save and Open show their words beside the icon (not below 480px), and Panic, Stems and Install are under More, which Advanced draws. Seen in Chrome on 2026-10-26. See [learning-curve.md](learning-curve.md).
- **Repeating a clip.** A clip, MIDI or audio, has a loop mark at its top right: drag it to repeat the clip to a longer length, or press Ctrl+L to repeat it once more, or use Repeat once more and Stop repeating on its menu. A repeated clip draws its notes or its waveform again for each repeat and a line where each starts, and a repeat is one undo step. An audio clip plays its file again from its offset at each repeat, never stretched, with its fades at the clip's two ends. Splitting one or trimming its start inside a repeat leaves the rest of that repeat as a clip of its own, followed by one that goes on repeating, so what is heard does not change. Seen in Chrome on 2026-10-26. See [learning-curve.md](learning-curve.md).
- **Light and dark themes.** The studio, the simple page and the Reel page are light until a person chooses, and the Theme control in Settings offers Light, Dark and Match my device, kept in this browser and shared by those pages. The colours are tokens set once per theme, so a rule that wrote a colour of its own is a test failure, and `tests/web/Theme.test.js` computes the contrast of the text, line and outline pairs in both themes (4.5 to 1 for text, 3 to 1 for a line). The test found white on the dark theme's accent blue at 4.0 to 1, which is why that blue is slightly darker than it was. Not themed: the plugin gallery page, and a plugin's own interface or skin, which draws its own colours. Seen in Chrome on 2026-10-26.
- **Primary controls.** A plugin's profile can rank its ports with `pprops:displayPriority` (LV2's own term, higher matters more). The generated panel draws the ranked ports first as one flat row of knobs, highest first, and puts the others under a "More controls (N)" disclosure with their groups; a profile that ranks none, or all, is drawn whole. DrumKit ranks 14 of its 75 (the master controls and each voice's level). Seen in Chrome on 2026-10-26, loading the local copy. See [plugin-profiles.md](plugin-profiles.md).
- **Help for a control.** A plugin's port can carry an `rdfs:comment`, one sentence. The generated panel shows it in a line under the heading while the control is hovered or focused, with the control's name in bold, and gives it to a screen reader as the control's description. Escape puts it away and moves nothing. A plugin with no comments gets no line. Pulse, DrumKit, BassGen, DrumGen, MelGen, Moka, Monochord, Canticle and Mop have help and rank their main controls. Seen in Chrome on 2026-10-26. See [plugin-profiles.md](plugin-profiles.md).
- **A pad for two controls.** DrumGen, BassGen and MelGen each show a square called Feel above their controls, with a word at each end of its axes and a selector for the style beside it: dragging it sets two controls at once (density across; variation, hold or leap up), and it follows them when they move any other way. It is a pointer shortcut. The two controls stay on the panel for a keyboard and a screen reader, and a caption says which is across and which is up. See [plugin-profiles.md](plugin-profiles.md).
- **Loops.** A Loops button in the arrangement tools, and "A loop to start from" on the start screen, open 19 starter MIDI loops by kind (Drums, Bass, Chords, Melody), each with a length, a key where it has one and a line about it, and a starter set at the top: Deep house that writes itself, four parts made by Euclidean rules over four chords, added together as four tracks at 120 BPM. Add puts the loop at the playhead on the selected track when its instrument suits it, or makes a track with a suitable sound at the start, as one undo step; Hear plays it through the selected track's instrument. The loops are original and CC0-1.0. See [learning-curve.md](learning-curve.md).
- **Keyboard help.** A control with a title shows it in a small tip beside it when it takes the focus by keyboard, unless it only repeats the control's name; Escape puts it away. A plugin's own controls use the panel's help line instead.
- **Time readout.** The transport bar shows the position as minutes, seconds and tenths (from the tempo map, so it follows tempo changes and loops) beside the bar and beat.
- **Settings.** A Settings tab holds what is not part of playing: Line tracks up for latency, the project's title, author and notes, and
  the Agent bridge connection.
- **Chat.** In Advanced, the Chat tab is a conversation with a model on the local Basalt or llama.cpp server. Your messages are at the
  right and replies at the left, drawn as Markdown as they arrive: headings, lists, tables, code and links. HTML in a reply shows as text and an image
  is a link, never fetched. Each tool call is one line that says whether it is done, and opens to show what was sent and what came back. An
  edit waits for Apply or Skip above the message box. A mix comparison can be heard before and after there, at the same loudness unless Same loudness is off. Enter sends and Shift+Enter starts a new line; Stop chat takes the place of Send while a reply is coming,
  cancels the model request and prevents further tool calls. The model is given the conversation so far, so a follow-up works. New chat
  starts another, and opening another session does too, since the ids in it are not the same things. A conversation is not kept when the page is reloaded.
- **Output meter with a clip hold.** The meter beside the transport shows the level of the mix, and a Clip button appears when it
  reached full scale and stays until pressed. Every strip on the Mixer tab, buses included, has a meter of its own, left and right, with the held
  peak of the louder side in decibels beside it. Every sample is measured, each side by itself, in a background tab too, and an agent
  reads the same figures with `levels_read`. The Master channel has the same meter, its
  short-term and integrated loudness in LUFS, true peak and left to right correlation, with a Reset, and lists the plugins on the master.
- **Sends, buses and the master.** Sends before or after the fader, a track's output to another track, and
  a master with level, pan and mute, all acting on the sound. A cycle of them is refused. Audio sent or bused to
  a track arrives at the plugin the track names as its audio input, so a reverb on a bus is in the path, and the
  master has a chain of its own the same way: plugins on the master, and the one the mix of every track arrives
  at. Generative Gamelan has its reverb there. MIDI between tracks is a connection between two plugins, or a MIDI send
  from one track to another, which delivers to the plugin the target plays its MIDI into; Generative Gamelan's
  Conductor drives both lines by two MIDI sends. A MIDI send or connection can carry a note range, so one keyboard is
  split between two instruments, and either end of a send can be a composite plugin.
- **Sidechain.** A plugin can mark an input as a key, and the matrix names it "Sidechain key". Dynamix
  ducks from a kick on another track.
- **Latency.** Declared latency is compensated between connected plugins, and tracks are delayed so that
  parallel tracks arrive together, with a switch.

## Automation

- An envelope on any plugin parameter, on the master level or pan, or on the tempo, with step, linear and
  smooth curves between points. Played on the audio clock, looped passes included, and Stop puts every
  parameter back to the value set by hand.
- Lanes under each track and a row for the master and tempo: each point is a button named in words, moved
  by keys or by dragging, with a click on empty lane to add one. Every gesture is one undo.
- A hand edit while a lane plays takes over at once and pauses that lane until Stop.
- A tempo envelope is the tempo map, so notes, audio clips and the position all follow it.

## Rendering

- **Export** renders the whole arrangement to a stereo WAV, FLAC or AIFF, including audio after an enabled playback loop.
  The output runs from the start through the final bar and gives effects two more seconds to ring out.
  Choose **Time selection** to export the loop range, **Razor area** for the time it covers, or **Named region** to export a saved section of the arrangement.
  In the studio the dialog also says how the file is written: a WAV, a FLAC, which holds the same samples in fewer bytes, or an AIFF, for a program that wants one; 16 bit, with or without dither, 24 bit or, in a WAV, 32 bit float; 44.1, 48 or 96 kHz; stereo or mono; the
  level as mixed, or set to a loudness in LUFS or a true peak; and how long effects ring out at the end. It is one gain and no limiter, so
  a loudness that would take the peak over the ceiling is not reached, and the result says by how much. The choices are saved with the session.
  The menu on a region also offers **Export region**, which opens the same dialog with that region chosen. These exports end at the selected boundary.
  The progress dialog draws the mix as it renders. Export runs offline and leaves the live transport alone.
  **Cancel render** or Escape cancels an export or a track render without saving a partial result.
  Jiggy asks plugins for their current state, so an asset replaced during the session can be rendered before saving.
  The offline mix matched the live master sample for sample in Chromium with faded audio clips, a bus and a send.
  A separate check matched on Pulse with MIDI notes, automated cutoff and automated master level.
- **Export several** (under More) puts several WAV, FLAC or AIFF files in one zip, or in a folder you choose: any of the regions, the time selection, the razor area and the whole project, each of the mix and of any
  tracks. A pattern names them, with REAPER's names for the wildcards: `$project`, `$region`, `$regionnumber`, `$track`, `$tracknumber`, `$filenumber` and `$date`. A slash
  makes a folder. In a folder of yours they go in a new folder, so nothing there is written over, and an export that is cancelled or fails leaves none of them. Firefox and Safari
  have no way to choose one, so there it is always a zip. The choices are saved with the session and offered again, those of Export too; the folder itself is asked for each time. The names are shown as the pattern is typed, and one name for two files is refused. The mix is rendered once and cut, so ten regions take one render,
  and each cut is the file that exporting the region alone gives (checked byte for byte in Chrome by `npm run check:export`). The choices for the file are those of Export; a level is set for each file of the mix by itself, and never
  for a track, so the tracks still add up. Under **One file by itself** any file can have a format of its own, such as one region as a FLAC or one track in 32 bit float; only the time
  to ring out is the same for all. It belongs to that part and track, so it stays when the pattern changes, and is saved with the session.
- A session with no clips that starts with an effect gets the same repeating test burst in Play and in offline renders.
  Sessions with clips play their own material. Connecting a live audio input also suppresses the test burst.
- **Save** keeps every audio file of the session, also a recording whose clip was deleted, and opening it keeps them too. A clip copied in one session and pasted in another brings
  its audio along (checked in Chrome by `npm run check:between-projects`).
- **Audio files** (File, from Standard up) lists every audio file of the project, those no clip plays first, with its name, length, size, when it was added and the tracks that use it.
  A recording is named by its track and the bar it began at, an import by its file name, and keeps that name when its clip is deleted.
  Play lets you hear one as it is; Add puts it at the playhead on the selected track, or on a new one. Where some are unused, **Export without unused audio** gives a copy
  of the project that leaves them out; the project itself keeps them. An agent has the list as `audio_list`.
- **Compare with a saved file** (Versions) lists what is different between the open project and a session on disk, track by track and in words: levels, plugins and
  their settings, clips, notes, automation, routing, tempo and markers, each with what it was. The file is read and not opened. Layout is not compared.
  **Compare** beside a version kept there does the same with that version, and an agent has it as `version_compare`, also between two versions.
- **Stems** render tracks to a WAV, FLAC or AIFF each in one zip, with the options of Export except the level, taken at the fader and lined up as they are in the mix. The tracks that play straight to
  the master are chosen to start with, which add up to the mix (checked sample by sample in Chrome by `npm run check:stems`); any others can be chosen.
  They can go into this project instead: each stem is an audio clip on a new track below its original, which is kept and muted, in one undo step. The new tracks play into the same bus and have
  the same sends, so the mix sounds the same (checked sample by sample by the same command). The originals keep running; Freeze is what saves processing.
- **Export MIDI** saves the notes of every unmuted MIDI clip as a Standard MIDI File (format 1, 480 ticks to the quarter): a conductor track with the tempo and time signature changes, then one track per project track that has notes, each on its own channel from 1 (10 is skipped, as General MIDI keeps it for drums). Audio clips, muted clips and mixing are not in it.
- **Controller and pitch bend lanes** sit under the note roll: velocity bars for each note, or a lane for pitch bend, modulation, volume, pan, expression, sustain or any controller number. A clip holds the events as a step curve, plays them with its notes, and carries them through split, copy and MIDI import and export. Where a loop comes round, or playing starts part way in, each controller is set to what it held at that point, and a pitch bend wheel with nothing earlier to say goes back to rest.
- **Undo history** under the arrangement lists every edit in words, naming the agent that made it if one did, with the current state marked; choosing one goes there by undoing or redoing. It holds the last 100 edits and is not saved with the session.
- **Mute and Solo** are small lettered squares, an M that turns red and an S that turns yellow. The word is still the control's name for a screen reader, and on is a filled square with an underlined letter, so it does not rely on colour.
- **Project** section under the arrangement keeps a title, an author and notes with the session. They are saved in the file, are not an undo step, and an agent reads and sets them with `project_info`.
- **Templates** keep the open session in this browser under a name, and start a new session from one. They stay until deleted, and they are not saved with a session or shared between browsers.
- **Tap** beside the tempo sets it from your taps: the average gap of the last five, started again after a two second pause.
- **A plugin's text** (a lyric for Sam, a `.scl` for Retune) is a text area in its generated panel, with its limit in bytes, an Apply button and Ctrl+Enter, on the full page and the simple page. It shows what the plugin has loaded and keeps what you have typed and not applied.
- **Folders** have a bar with a hide and show button, Move up and Move down, and a grip to drag the whole folder to another row. A track's grip and a folder's grip can also drop onto another folder's bar, which lands above that folder's first track when dragged up and just above its bar when dragged down, never inside it. That is the way onto a collapsed folder, whose rows are not drawn. Whether a folder is hidden is saved with the session.
- **Loop a clip** repeats a MIDI clip's first beats to fill its length. Type a loop length in the note roll (Loop, Clear loop), and the clip plays, exports to a MIDI file and is announced to a screen reader as looping. A note that starts after the loop end is kept and not played while the loop is set. Splitting a looped clip, or trimming its start, writes the repeats into the notes and clears the loop.
- **Rec MIDI** plays the transport and keeps what you play on a MIDI keyboard (the armed tracks, or the selected one) or the on-screen keys as one MIDI clip per track, from where the take began and a whole number of bars long, with the pitch bend wheel and controllers kept as events. Stop ends it too, and one undo takes the take back. It is separate from Record, which keeps audio. While the loop is on, every pass round it is kept in one clip over the loop, a note held across the loop end cut there. **Overdub**, beside it, writes a take into the MIDI clip it meets (growing the clip to hold it, and writing out a looped clip's repeats) instead of a new clip on top, as Reaper's MIDI overdub record mode does; a locked clip is left alone and the take gets its own. Reaper's default instead keeps each pass as a take, which Jiggy does not have yet.
- **Import MIDI** adds each part of a format 0 or 1 Standard MIDI File as a new track with one clip from beat zero, in one edit
  (one undo). A project with no MIDI clips yet also takes the file's tempo and time signature changes; one that already has
  music keeps its own and only gains the notes, and the log says which. A file that counts time in frames, is cut short, or
  is not MIDI is refused with the reason and changes nothing. Files over 8 MB are not imported.
- **Freeze track** puts the render on the same track, mutes its source clips and unloads its plugins.
  **Unfreeze track** reloads the plugins and restores the source clips. Save and reopen a frozen session to pick up where you left off.
- **Render in place** replaces the track's arrangement clips and plugins with the render in one undoable edit.
  Freeze and Render in place keep the track fader, pan, output and audio sends active. Incoming bus audio and sends are
  included in the render and muted at the destination so they are not heard twice. Unfreeze restores those feeds.
  Mono stays mono, so the track panner handles it as before. If the audible material changes between mono and stereo
  during a pre-fader render, Jiggy leaves the track alone and asks you to render those sections separately.
  After Render in place, **Receive routed audio** in the track's routing lets you bring them back manually.
  A track that sends MIDI or feeds another plugin directly cannot be replaced with a single audio clip.
  An incoming plugin connection can be rendered where its source can keep feeding the rest of the graph.
  Render in place also requires unlocked arrangement clips and no launcher clips on that track.
- **Consolidate range** uses the enabled loop range to combine a track's unmuted audio clips into one clip.
  Audio before and after the range stays in place. The track's plugins and channel settings still apply to the consolidated clip.
- Rendering uses a second engine built from a snapshot of the session: the same plugins, scheduler, clips,
  envelopes and transport messages, with the audio context suspended each tick.

## Sessions

- A session is RDF (Turtle), or a zip of it with its audio and a separate `editor.ttl` for layout, colours and
  positions. Layout is kept apart from the model and is not part of undo.
- Undo and redo cover every edit; a changeset is atomic and carries a revision. An undo puts back only what the edit changed, so an
  edit made while a plugin was loading is a step of its own and stays.
- Save and Open, nine bundled presets that play a piece on their own, and a piece carried between
  the two pages: following the link to the other page keeps the open session and the other page offers it.

## The simple page

- Six tunes as big buttons, Play and Stop, a Speed slider in plain words, and a card per instrument with On
  and Off, its loudness, and "Change the sound".
- "Change the sound" opens a rack screen for that track: its plugins as generated panels, with Back, a
  history entry so the browser's Back works too.
- Record your voice into a new track, save the piece, and make a sound file (a WAV).
- Targets are 44px and the layout is one column with no sideways scroll at phone width.

## The Reel page

- `reel.html` is for writing Reel scripts ([livecoding.md](livecoding.md)), on a phone first. A menu and an Open button pick one of the bundled pieces; Play, Stop, speed and the meter stay at the foot of the screen.
- Four tabs. **Script** is the editor with Run, Check only and Stop, and saves or opens a `.reel` file (opening one does not run it). **Examples** has ready-made scripts, each written for one bundled piece: "Edit this" puts it in the editor, "Play it" opens the piece, starts the music and runs it. **This piece** lists the names a script can use in the open piece and their parameters, with an Insert button that writes the line to set one. **Reference** is the language: statements, units, functions, naming and limits, with an Insert button on each example.
- The examples, the reference and the Insert lines are checked by tests against the real pieces, plugin profiles and parser, so none of them can name a parameter or a form that is not there.

## Installing and offline

- A web app manifest and icons, a service worker that keeps the page and what you have opened, an update
  notice that never reloads under a playing piece, an install button, and an offline indicator. A cached
  plugin is still checked against its digest when it is run.

## For agents

- **Versions.** Keep the whole piece under a name, try something else, and go between the two while it plays; each going is one undo step. Under
  the stage in Standard, in Find an action, and in the agents' `version_` tools, so an agent can offer three ideas and a person can listen to each.
  They last while the session is open and are not in the saved file (`src/ops/Versions.js`).
- **Kept chains.** Keep the plugins on a track under a name, with their settings and what each one holds, and put them on any track in any session: after what
  is there, instead of it, or as a new track. A chain of effects used instead leaves the instrument. In the FX window, in Add a track (Your chains, with
  Hear), in Find an action, and in the agents' `chain_` tools. They stay in the browser, not in the session. A kept chain is a project file with one track, not a
  format of its own (`src/ops/TrackChain.js`, `src/host/Chains.js`).
- **Presets, and A and B.** Keep what a plugin is set to under a name, and put it on any instance of that plugin in any session. Beside them, A and B
  hold two settings of one plugin to go between while it plays, and going to and fro leaves at most one undo step. Both are above a plugin's controls
  wherever those are in the studio, and in the agents' `preset_` tools and `plugin_compare`, so an agent can put its idea on B and leave the choice to a
  person. Presets stay in the browser; A and B last while the session is open (`src/host/PluginPresets.js`, `src/ops/PluginSettings.js`).
- **99 tools** over the same dispatcher the page uses, through WebMCP: search and load plugins, edit tracks
  and clips, connect and bypass and reorder nodes, set and reset parameters, write envelopes, undo and redo, and play and stop.
  Nothing an agent does goes around the operations the interface uses, so it is undoable and checked the same
  way ([webmcp.md](webmcp.md)).
- **Several agents at once, with you.** Any number of MCP clients share one bridge and one open session. Each has a name, its edits
  are signed with it in the undo history, and one agent cannot undo another's work or yours unless it is told to. They see what
  everybody has done and can speak to each other and to you. The **Working together** section at the foot of the page (Show set to
  Advanced) lists the agents, the edits and the messages, and has a line to write to them
  ([webmcp.md](webmcp.md#several-agents-on-one-session)).
- **A Script tab** drives the plugins from text, in Reel ([livecoding.md](livecoding.md)): every plugin a script loads is
  fetched and validated before anything runs, a script with a problem changes nothing and says which lines, a new script
  takes over at the next bar line (or now), and one run is one undo step. Control+Enter runs it and
  Control+Shift+Enter runs it now. Checked in Chrome, at phone width too.

## The plugins

**39 plugins** are served beside the page, written in Rust, C++, JavaScript and JSFX, each described by a
profile and loadable by its IRI:

- *Instruments:* Pulse (subtractive), Canticle (tonal), DrumKit, Mop (OPL3 FM), 8-Bit 8asterd (AY chip).
- *Generators:* MelGen, BassGen, DrumGen, Ground, Cadence and Counterpointer play a piece from a few settings
  and the transport.
- *MIDI processors:* Dice (probability gate) and MIDI Filter (channel, transpose, note range).
- *Effects:* Cascade (reverb), Ferrite (neural amp and cabinet or room), Dynamix (compressor, limiter,
  clipper, with a sidechain key), Squelch (acid filter), Tremolo, Quefrency (formant and pitch), Lookahead,
  Boost, and three JSFX effects (gain trim, one-pole filter, soft clipper).

**10 presets** are bundled: Night Shift, Glass Hours (a 40 bar piece of clips), Chiptune, Acid, Generative through effects, Sam in a room, Fender into the
Ropery, Fugue, Generative Gamelan, and Through Keyframe. Each is played offline in a test and must put sound on every track that has a sound maker.

## Built to be used by everyone

- Every control has a name, a role and a value said as text. The keyboard reaches everything the pointer does.
  State is never colour alone. A control nobody can use is left out, not shown disabled.
- Touch targets are at least 44px and text inputs 16px. One column below 720px, with no sideways scroll,
  measured in a real browser.
- Standard icons carry their words as their accessible name.
