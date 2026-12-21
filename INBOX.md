This file will contain things that are later thoughts, they will need accommodating in the plan and/or TODO.md

## Items

* ~~make a GitHub CI script to package up Jiggy DAW with only the application~~ (built: `.github/workflows/app-zip.yml`, `bin/package-app.js`; first run on GitHub is in HUMANS.md)
* ~~Outgoing MIDI allocates on the audio thread.~~ (decided 2026-12-14: processors post a preallocated `{ count, rows }` message, rows of [frame, packed bytes] in a `Float64Array`; specified in messaging.md section 1.4 and contract section 6.4, decoded by `src/engine/OutgoingEvents.js`, all twelve MIDI processors converted, and `tests/dsp/process-allocation.test.js` now has no exemptions)
* ~~No momentary (trigger) port.~~ (decided 2026-12-19: `pprops:trigger`, LV2's own term. A press holds the maximum for one render quantum, scheduled in whole frames; never saved, undone, automated or modulated. Contract section 5.6, plugin-profiles.md, `parameter_trigger`; the native adapter and jig-essentials are in TODO.md)
* ~~Declared latency cannot be right at more than one sample rate.~~ (decided 2026-12-19: `jig:latencySeconds` beside `jig:latencyFrames`, one or the other, rounded to the nearest frame at the running rate; latency.md section 1, shapes, composites refuse both; the native adapter is in TODO.md)
