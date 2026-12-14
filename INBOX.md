This file will contain things that are later thoughts, they will need accommodating in the plan and/or TODO.md

## Items

* ~~make a GitHub CI script to package up Jiggy DAW with only the application~~ (built: `.github/workflows/app-zip.yml`, `bin/package-app.js`; first run on GitHub is in HUMANS.md)
* ~~Outgoing MIDI allocates on the audio thread.~~ (decided 2026-12-14: processors post a preallocated `{ count, rows }` message, rows of [frame, packed bytes] in a `Float64Array`; specified in messaging.md section 1.4 and contract section 6.4, decoded by `src/engine/OutgoingEvents.js`, all twelve MIDI processors converted, and `tests/dsp/process-allocation.test.js` now has no exemptions)
