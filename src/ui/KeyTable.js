// src/ui/KeyTable.js
//
// Every keyboard shortcut the studio has that is listed for a person, as data. The overlay (KeysOverlay.js) draws it.
// tests/ui/KeyTable.test.js fires each row's `press` events at the real control and asserts that the control reacts, so
// a row that names a key nothing handles, or a handler whose key was changed, fails there.
//
// `press` is what the test dispatches. `keys` is what a person reads. They are written apart on purpose: the first is
// an event, the second is words.

export const KEY_SCOPES = Object.freeze({
  everywhere: 'Anywhere on the page',
  clip: 'With a clip focused',
  razor: 'With the razor area focused',
  track: 'With a track name focused',
  chain: 'With a plugin focused in the chain strip',
  point: 'With an envelope point focused',
  marker: 'With a marker or region focused',
  roll: 'In the piano roll (the keys of Reaper\'s MIDI editor)',
  script: 'In the script box',
  chat: 'In the Chat message box',
  text: 'In a plugin\'s text box',
  browser: 'In the Browser',
  palette: 'In Find an action',
  menu: 'In a context menu',
  grid: 'With a clip launcher cell focused'
})

const plain = key => ({ key })

export const KEY_ROWS = Object.freeze([
  { scope: 'everywhere', keys: 'Ctrl or Cmd + Z', does: 'Undo, except while typing in a field', press: [{ key: 'z', ctrlKey: true }] },
  { scope: 'everywhere', keys: 'Ctrl or Cmd + Shift + Z, or Ctrl or Cmd + Y', does: 'Redo, except while typing in a field', press: [{ key: 'z', ctrlKey: true, shiftKey: true }, { key: 'y', ctrlKey: true }] },
  { scope: 'everywhere', keys: 'F3, or Ctrl or Cmd + full stop', does: 'Panic: silence every stuck note', press: [plain('F3'), { key: '.', ctrlKey: true }] },
  { scope: 'everywhere', keys: 'F1', does: 'Show or hide this list', press: [plain('F1')] },
  { scope: 'everywhere', keys: '?', does: 'Find any action by name and run it', press: [plain('?')] },
  { scope: 'everywhere', keys: 'Space', does: 'Play or stop, even with a button focused (Enter presses the button); not while typing', press: [plain(' ')] },
  { scope: 'everywhere', keys: 'Home or W, and End', does: 'Go to the start, or to the end of the last clip', press: [plain('Home'), plain('w'), plain('End')] },
  { scope: 'everywhere', keys: 'R', does: 'Loop on or off', press: [plain('r')] },
  { scope: 'everywhere', keys: 'Ctrl or Cmd + R', does: 'Record', press: [{ key: 'r', ctrlKey: true }] },
  { scope: 'everywhere', keys: 'M, and Shift + R', does: 'Add a marker at the playhead; add a region over the loop range', press: [plain('m'), { key: 'R', shiftKey: true }] },
  { scope: 'everywhere', keys: '[ and ]', does: 'Go to the previous or next marker, or the start or the end', press: [plain('['), plain(']')] },
  { scope: 'everywhere', keys: '{ and }', does: 'Set the loop start or end at the playhead', press: [plain('{'), plain('}')] },
  { scope: 'everywhere', keys: '1 to 9, and 0', does: 'Go to marker 1 to 9, and 10', press: [plain('1'), plain('9'), plain('0')] },
  { scope: 'everywhere', keys: '+ or =, and -', does: 'Zoom in or out', press: [plain('+'), plain('='), plain('-')] },
  { scope: 'everywhere', keys: 'Alt + S', does: 'Snap on or off', press: [{ key: 's', altKey: true }] },
  { scope: 'everywhere', keys: 'Ctrl or Cmd + M', does: 'Show the mixer, or go back to the arrangement', press: [{ key: 'm', ctrlKey: true }] },
  { scope: 'everywhere', keys: 'Ctrl or Cmd + S, and O', does: 'Save, open', press: [{ key: 's', ctrlKey: true }, { key: 'o', ctrlKey: true }] },
  { scope: 'everywhere', keys: 'Ctrl or Cmd + J', does: 'Go to a position: type a bar and beat, like 5.3, or minutes and seconds, like 1:20.5, then Enter. A click on the bar and beat does the same', press: [{ key: 'j', ctrlKey: true }] },

  { scope: 'clip', keys: 'Left or Right', does: 'Move the clip one grid step', press: [plain('ArrowLeft'), plain('ArrowRight')] },
  { scope: 'clip', keys: 'Shift + Left or Right', does: 'Make the clip one grid step shorter or longer', press: [{ key: 'ArrowLeft', shiftKey: true }, { key: 'ArrowRight', shiftKey: true }] },
  { scope: 'clip', keys: 'Ctrl or Cmd + Space', does: 'Add the clip to the selection, or take it out; Enter opens it', press: [{ key: ' ', ctrlKey: true }] },
  { scope: 'clip', keys: 'S', does: 'Split at the playhead', press: [plain('s')] },
  { scope: 'clip', keys: 'Ctrl or Cmd + D', does: 'Duplicate', press: [{ key: 'd', ctrlKey: true }] },
  { scope: 'clip', keys: 'Ctrl or Cmd + L', does: 'Repeat a clip once more: it gets one pattern longer, its notes or its recording coming round again', press: [{ key: 'l', ctrlKey: true }] },
  { scope: 'clip', keys: 'Alt + M', does: 'Mute or unmute', press: [{ key: 'm', altKey: true }] },
  { scope: 'clip', keys: 'L', does: 'Lock or unlock', press: [plain('l')] },
  { scope: 'clip', keys: '[ and ]', does: 'Trim the start or the end to the playhead', press: [plain('['), plain(']')] },
  { scope: 'clip', keys: 'Ctrl or Cmd + C, X, V', does: 'Copy, cut, paste', press: [{ key: 'c', ctrlKey: true }, { key: 'x', ctrlKey: true }, { key: 'v', ctrlKey: true }] },
  { scope: 'clip', keys: 'Delete or Backspace', does: 'Delete', press: [plain('Delete'), plain('Backspace')] },
  { scope: 'clip', keys: 'F2', does: 'Rename it in place; Enter keeps the name, Escape cancels, and an empty name takes it away', press: [plain('F2')] },

  { scope: 'razor', keys: 'Arrow keys', does: 'Move the area one grid step, or one track up or down, without what is in it', press: [plain('ArrowLeft'), plain('ArrowRight'), plain('ArrowUp'), plain('ArrowDown')] },
  { scope: 'razor', keys: 'Alt + arrow keys', does: 'Move the area with what is in it, in time or to other tracks', press: [{ key: 'ArrowLeft', altKey: true }, { key: 'ArrowRight', altKey: true }, { key: 'ArrowUp', altKey: true }, { key: 'ArrowDown', altKey: true }] },
  { scope: 'razor', keys: 'Ctrl or Cmd + Shift + Delete', does: 'Delete what is in the area and close the gap on its tracks', press: [{ key: 'Delete', ctrlKey: true, shiftKey: true }] },
  { scope: 'razor', keys: 'Shift + arrow keys', does: 'Move the end of the area, or take in one track more or fewer', press: [{ key: 'ArrowLeft', shiftKey: true }, { key: 'ArrowRight', shiftKey: true }, { key: 'ArrowUp', shiftKey: true }, { key: 'ArrowDown', shiftKey: true }] },
  { scope: 'razor', keys: 'Ctrl or Cmd + C, X, V', does: 'Copy or cut what is in the area; paste at the playhead', press: [{ key: 'c', ctrlKey: true }, { key: 'x', ctrlKey: true }, { key: 'v', ctrlKey: true }] },
  { scope: 'razor', keys: 'S', does: 'Split the clips at both edges of the area', press: [plain('s')] },
  { scope: 'razor', keys: 'Delete or Backspace', does: 'Delete what is in the area; Escape lets the area go', press: [plain('Delete'), plain('Backspace'), plain('Escape')] },

  { scope: 'marker', keys: 'F2', does: 'Rename it in place; Enter keeps the name, Escape cancels. Enter on the marker moves the playhead there', press: [plain('F2')] },
  { scope: 'marker', keys: 'Delete or Backspace', does: 'Remove it', press: [plain('Delete'), plain('Backspace')] },
  { scope: 'marker', keys: 'L', does: 'Loop it: a region its own range, a marker up to the next marker', press: [plain('l')] },

  { scope: 'track', keys: 'Alt + Up or Down', does: 'Move the track earlier or later in the order', press: [{ key: 'ArrowUp', altKey: true }, { key: 'ArrowDown', altKey: true }] },
  { scope: 'track', keys: 'Page Up and Page Down', does: 'Make the lane one size taller or shorter', press: [plain('PageUp'), plain('PageDown')] },
  { scope: 'track', keys: 'Shift + Up or Down', does: 'Extend the selection to the track above or below', press: [{ key: 'ArrowUp', shiftKey: true }, { key: 'ArrowDown', shiftKey: true }] },
  { scope: 'track', keys: 'Ctrl or Cmd + D', does: 'Duplicate the track', press: [{ key: 'd', ctrlKey: true }] },

  { scope: 'chain', keys: 'Alt + Left or Right', does: 'Move the plugin earlier or later in the chain, where it can', press: [{ key: 'ArrowLeft', altKey: true }, { key: 'ArrowRight', altKey: true }] },

  { scope: 'point', keys: 'Left or Right', does: 'Move the point in time by one grid step', press: [plain('ArrowLeft'), plain('ArrowRight')] },
  { scope: 'point', keys: 'Up or Down, with Shift for a finer step', does: 'Change the point\'s value', press: [plain('ArrowUp'), plain('ArrowDown'), { key: 'ArrowUp', shiftKey: true }] },
  { scope: 'point', keys: 'C', does: 'Change the curve after the point', press: [plain('c')] },
  { scope: 'point', keys: 'Delete or Backspace', does: 'Delete the point', press: [plain('Delete'), plain('Backspace')] },

  { scope: 'roll', keys: 'Arrow keys, and Shift + Up or Down', does: 'Move the cursor a step in time or a semitone in pitch', press: [plain('ArrowLeft'), plain('ArrowRight'), plain('ArrowUp'), plain('ArrowDown'), { key: 'ArrowUp', shiftKey: true }] },
  { scope: 'roll', keys: 'Page Up or Page Down, or Alt + Shift + Up or Down', does: 'Move the cursor an octave', press: [plain('PageUp'), plain('PageDown'), { key: 'ArrowUp', altKey: true, shiftKey: true }] },
  { scope: 'roll', keys: 'Home and End', does: 'Move the cursor to the start or the end of the clip', press: [plain('Home'), plain('End')] },
  { scope: 'roll', keys: 'Enter, and I', does: 'Add a note at the cursor or take away the one there; I only adds', press: [plain('Enter'), plain('i')] },
  { scope: 'roll', keys: 'Ctrl or Cmd + Up or Down', does: 'Move the chosen notes, or the one at the cursor, a semitone', press: [{ key: 'ArrowUp', ctrlKey: true }, { key: 'ArrowDown', ctrlKey: true }] },
  { scope: 'roll', keys: 'Ctrl or Cmd + Left or Right', does: 'Move the chosen notes, or the one at the cursor, a step', press: [{ key: 'ArrowLeft', ctrlKey: true }, { key: 'ArrowRight', ctrlKey: true }] },
  { scope: 'roll', keys: 'S', does: 'Split the note at the cursor', press: [plain('s')] },
  { scope: 'roll', keys: 'Ctrl or Cmd + D', does: 'Duplicate the chosen notes, or the one at the cursor, after themselves', press: [{ key: 'd', ctrlKey: true }] },
  { scope: 'roll', keys: 'Q', does: 'Quantize, as the Quantize button does', press: [plain('q')] },
  { scope: 'roll', keys: 'Shift + Left or Right', does: 'Make the note at the cursor a step shorter or longer', press: [{ key: 'ArrowLeft', shiftKey: true }, { key: 'ArrowRight', shiftKey: true }] },
  { scope: 'roll', keys: 'Alt + Up or Down', does: 'Make the note at the cursor louder or softer', press: [{ key: 'ArrowUp', altKey: true }, { key: 'ArrowDown', altKey: true }] },
  { scope: 'roll', keys: 'Ctrl or Cmd + Space, and Ctrl or Cmd + A', does: 'Choose the note at the cursor or let it go; choose every note', press: [{ key: ' ', ctrlKey: true }, { key: 'a', ctrlKey: true }] },
  { scope: 'roll', keys: 'Delete or Backspace', does: 'Delete the chosen notes, or the one at the cursor', press: [plain('Delete'), plain('Backspace')] },
  { scope: 'roll', keys: 'Escape', does: 'Let go of the chosen notes, then close the roll', press: [plain('Escape')] },

  { scope: 'script', keys: 'Ctrl or Cmd + Enter', does: 'Run the script at the next bar; add Shift to run it now', press: [{ key: 'Enter', ctrlKey: true }, { key: 'Enter', ctrlKey: true, shiftKey: true }] },

  { scope: 'chat', keys: 'Enter', does: 'Send the message; Shift + Enter starts a new line. On a touch screen Enter starts a new line and Ctrl or Cmd + Enter sends', press: [plain('Enter'), { key: 'Enter', ctrlKey: true }] },

  { scope: 'text', keys: 'Ctrl or Cmd + Enter', does: 'Apply the text to the plugin', press: [{ key: 'Enter', ctrlKey: true }] },

  { scope: 'browser', keys: 'Escape', does: 'Close the Browser and return to its button', press: [plain('Escape')] },

  { scope: 'palette', keys: 'Down or Up', does: 'Mark the next or the previous action', press: [plain('ArrowDown'), plain('ArrowUp')] },
  { scope: 'palette', keys: 'Enter', does: 'Run the marked action; Escape closes without running one', press: [plain('Enter')] },

  { scope: 'menu', keys: 'Down or Up', does: 'Move to the next or previous action', press: [plain('ArrowDown'), plain('ArrowUp')] },
  { scope: 'menu', keys: 'Home or End', does: 'Move to the first or last action', press: [plain('Home'), plain('End')] },
  { scope: 'grid', keys: 'Arrow keys', does: 'Move to the cell above, below, left or right', press: [plain('ArrowUp'), plain('ArrowDown'), plain('ArrowLeft'), plain('ArrowRight')] },

  { scope: 'menu', keys: 'Escape', does: 'Close the menu and return to the item it came from', press: [plain('Escape')] }
])

// Files that handle keydown and whose keys are not in the table above. Each is a reason or a promise, so a new file
// with a keydown handler cannot appear without a decision (tests/ui/KeyTable.test.js walks src/ and web/).
export const UNLISTED_KEY_FILES = Object.freeze({
  'web/app/PluginPresets.js': 'Escape gives up naming a preset, as in any field that opens for a name',
  'src/ui/Tabs.js': 'the tabs pattern: arrows, Home and End, as in the WAI-ARIA authoring practices',
  'web/jigeq-abc.js': 'the tabs pattern on the JigEQ A/B/C comparison page: arrows, Home and End',
  'src/ui/LaneResize.js': 'Escape cancels a lane drag; no other key is read',
  'src/ui/Marquee.js': 'Escape cancels a box drawn to choose clips; no other key is read',
  'web/app/Help.js': 'Escape puts a help tip away; no other key is read',
  'src/ui/RoutingMatrix.js': 'the grid pattern: arrows, Home and End',
  'src/ui/Dock.js': 'the splitter pattern: arrows, Home and End',
  'src/ui/Keyboard.js': 'the on-screen piano plays notes; its keys are its own help text',
  'src/ui/LoopRow.js': 'arrows on a loop edge, said by its label',
  'src/ui/GoTo.js': 'Enter goes and Escape cancels a position being typed, said by the field\'s description',
  'src/ui/RenameField.js': 'Enter keeps and Escape cancels a name being typed, said by the field\'s label',
  'src/ui/AmountField.js': 'Enter commits a field',
  'src/ui/TrackPanel.js': 'Enter commits a field',
  'src/ui/AudioClipPanel.js': 'Enter commits a field',
  'src/ui/BulkTrackPanel.js': 'Enter commits a field',
  'src/ui/RollLane.js': 'not listed yet: goes with the piano roll section',
  'src/ui/Timeline.js': 'plus and minus zoom the timeline when it has focus, the same zoom the global keys make (listed under Anywhere)',
  'src/plugin-ui/JigUi.js': 'Escape puts the help line away on a plugin editor control; no other key is read',
  'src/ui/HtmlSkinPanel.js': 'Escape puts the help line away on a skin control; no other key is read',
  'web/app/Browser.js': 'Enter searches and the arrows move through the results list, said by the dialog itself',
  'web/app/Visuals.js': 'Escape closes the Visuals window, and any key brings its controls back in full screen',
  'web/app/Runtime.js': 'the first key press starts audio, which the browser allows only after a gesture; it reads no key and has no shortcut',
  'src/ui/TimelineReorder.js': 'Escape drops a track or a folder being dragged where it started, said in docs/jiggy-features.md; the grip is a second way to what Alt with Up or Down, listed above, already does'
})
