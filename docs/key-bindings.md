# Key bindings

Jiggy's keys are Reaper's. Where Reaper has no key for an action, or its key cannot work in a browser, they are
Ableton Live's. Only where neither has one does Jiggy choose. This page says which is which, so a change to a key is a
decision against a named source and not a preference. The live list a person reads is the F1 overlay, generated from
`src/ui/KeyTable.js`, and `tests/ui/KeyTable.test.js` fires every key in it at the real control.

Reaper's bindings were read from a running REAPER 7 on 2026-12-19 through its own API (`CountActionShortcuts` and
`GetActionShortcutDesc` over the main section and the MIDI editor section, 237 and 93 actions with a key). Ableton's are
from its published keyboard shortcut reference.

## Where a key reaches

A global key works anywhere on the page except while typing: in a text field, a number field, a list box, a text area,
and on a checkbox or radio button for Space, which those use to toggle. A focused item (a clip, a track name, a marker,
an envelope point, a note in the piano roll) takes its own keys first, as Reaper's item and MIDI editor sections do.

Space plays and stops even with a button focused, as in every DAW: Enter still presses the button. This is the one place
Jiggy overrides the browser's own key, and the reason is that a person who has just clicked Mute and presses Space to
hear the result expects the transport, not a second Mute.

## The transport and the arrangement (Reaper's main section)

| Key | Action | Source |
|---|---|---|
| Space | Play or stop | Reaper, Ableton |
| Home, W | Go to the start | Reaper |
| End | Go to the end of the last clip | Reaper |
| R | Loop on or off | Reaper ("Toggle repeat") |
| Ctrl+R | Record | Reaper |
| M | Add a marker at the playhead | Reaper |
| Shift+R | Add a region over the loop range | Reaper ("Insert region from time selection") |
| [ and ] | Go to the previous or next marker, or the start or end | Reaper |
| { and } | Set the loop start or end at the playhead | Reaper ("Loop points: Set start/end point") |
| 1 to 9, 0 | Go to marker 1 to 10 | Reaper |
| Ctrl+J | Go to a position | Reaper ("Jump to time") |
| + or =, and - | Zoom in or out | Reaper |
| Alt+S | Snap on or off | Reaper |
| Ctrl+M | Show the mixer | Reaper ("Toggle mixer visible") |
| Ctrl+S, Ctrl+O | Save, open | Reaper, Ableton |
| Ctrl+Z, Ctrl+Shift+Z | Undo, redo (Ctrl+Y too) | Reaper (Ctrl+Y is Ableton's) |
| F3 | Panic: every note off (Ctrl+. too) | Reaper |
| ? | Find an action by name and run it | Reaper ("Show action list") |
| F1 | The list of keys | Jiggy |

## A focused clip (Reaper's items)

| Key | Action | Source |
|---|---|---|
| S | Split at the playhead | Reaper |
| Ctrl+D | Duplicate | Reaper, Ableton |
| Alt+M | Mute or unmute | Reaper |
| Delete | Delete | Reaper, Ableton |
| Ctrl+C, X, V | Copy, cut, paste | Reaper, Ableton |
| F2 | Rename | Reaper's F2 is item properties; the name is the property Jiggy has |
| Ctrl+L | Repeat a MIDI clip once more | Ableton ("Loop selection") |
| Ctrl+Space | Add to the selection, or take out | Jiggy: Space is the transport, and Ctrl+Space toggles selection in a list on every desktop |
| Left, Right; Shift with them | Move one grid step; shorter or longer | Jiggy: Reaper uses the number pad, which most laptops lack |
| [ and ] | Trim the start or end to the playhead | Jiggy: neither has a key. On a focused clip these trim rather than go to a marker |
| L | Lock or unlock | Jiggy: Reaper's L locks globally, and Jiggy has only per-clip locks |

## A focused razor area

REAPER makes a razor edit with a right drag, where a browser opens its menu, so Jiggy has a Razor button and the drag is the left one. REAPER 7's own strings
say that razor edits are in its right-drag context (read from the installed program on 2026-12-26). Which modifier it has by default was not read, so none is claimed or bound here.

| Key | Action | Source |
|---|---|---|
| Ctrl+C, X, V | Copy, cut, paste at the playhead | As for a clip |
| Delete | Delete what is in it | As for a clip |
| S | Split at both edges | As for a clip; REAPER's action is "Split items at time selection or razor edit" |
| Left, Right, Up, Down | Move the area a grid step, or a track, without what is in it | Jiggy; REAPER has the actions and no key was read |
| Alt with them | Move the area with what is in it | Jiggy, as Alt moves a track and the whole loop |
| Ctrl+Shift+Delete | Delete and close the gap, on the tracks of the area | Ableton ("Delete Time", which takes every track) |
| Shift with them | Move its end, or take in one track more or fewer | Jiggy |
| Enter | Show what can be done with it | Jiggy |
| Escape | Let it go | Jiggy |

## A focused track name

| Key | Action | Source |
|---|---|---|
| Ctrl+D | Duplicate the track | Ableton (Reaper's Ctrl+D is items) |
| Page Up, Page Down | Lane taller or shorter | Reaper (vertical zoom) |
| Alt+Up, Alt+Down | Move the track | Jiggy |
| Shift+Up, Shift+Down | Extend the selection | Jiggy |

## The piano roll (Reaper's MIDI editor)

See the piano roll rows in the F1 list; they follow the MIDI editor section: Ctrl+Up and Ctrl+Down move notes a
semitone, Ctrl+Left and Ctrl+Right a grid step, Left and Right move the edit cursor, Shift+Up and Shift+Down the pitch
cursor, I inserts a note at the cursors, Delete deletes, Ctrl+A selects all, Ctrl+D duplicates, Q quantizes, Alt+M mutes.

## The Chat message box

| Key | Action | Source |
|---|---|---|
| Enter; Shift+Enter | Send; start a new line | Jiggy: neither has a chat, and this is what chats do. On a touch screen Enter starts a new line and the button sends |

## What the browser keeps

Chrome does not let a page take Ctrl+T, Ctrl+N, Ctrl+W or Ctrl+Tab, so Reaper's Ctrl+T (add a track) and Ableton's are
unavailable; Add track is a button. Ctrl+R (record) is taken from the browser's reload, which a page may do.
