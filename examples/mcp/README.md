# Songs built over MCP

Three pieces. The first two are each from a brief written for an agent, and the third is a test song.

## Last Train Home

[The song brief](last-train-home.md) is written for an agent. The deterministic
[MCP client](build-last-train.mjs) implements one interpretation, using the
[note and arrangement score](last-train-score.mjs). It uses the real HTTP bridge,
published Jig Essentials profiles and live Freesound searches and imports.
The browser pairs automatically. Every edit, measurement, save and export runs
through MCP. The harness limits browser control to pairing and receiving downloads.

Build the current web app first. Run with Chrome, the Freesound sidecar configured
as described in [deployment](../../docs/deployment.md#enable-or-disable-freesound),
and a fresh output directory under this example.

```sh
npm run build:web
node examples/mcp/build-last-train.mjs examples/mcp/output
```

Set `CHROME_BIN` if Chrome is at a different path. The default bridge port
must be free. The output folder contains the stereo mix, session ZIP, measurement
report and the short control WAVs used to verify the master signal path.

See the [completed trial and findings](last-train-analysis.md).

## Drummer Boy

[The brief](drummer-boy-prompt.md) asks for a drum and bass "Little Drummer Boy". [The score](drummer-boy-score.mjs) is the piece as
data, and [the build](build-drummer-boy.mjs) puts it together through the bridge: 213 calls, for 11 tracks, 15 plugins, 49 clips,
18 envelopes, the sends and the master. Open it at `?song=drummer-boy`.

| Bars | Section | Key | What happens |
|---|---|---|---|
| 1 to 20 | Carol | C major | The tune on tine piano, felt piano chords, a plucked double bass, a little drum and a choir. The riser is in from bar 13 and the drum rolls from bar 17 |
| 21 to 48 | Drop | C minor | JigChop's jungle break, the JigSkream bass, the tune in octaves |
| 49 to 64 | Up a tone | D major | Half-time break and the double bass again, then a second riser |
| 65 to 80 | Second drop | D minor | A more broken break and faster talking in the bass |
| 81 to 108 | Jazz | E major, E minor, E major | A walking bass, off-beat chords and an improvised line that starts from the tune |
| 109 to 116 | Everything | E major | The improvisation over the JigSkream bass |
| 117 to 122 | Home | E major | The tune's ending, played as it began |

The project runs at 160 BPM and the tune is written at half that, so it is heard at 80 with the break at double time. JigChop needs
no notes: its style is set by envelopes on its controls, each half a bar ahead since it hears a change at the next bar line.

```sh
npm run build:web
CHROME_BIN=<chrome> node examples/mcp/build-drummer-boy.mjs examples/mcp/output/drummer-boy --publish
```

`--publish` writes `web/songs/drummer-boy.ttl` and the folder beside it. `--stems=bass,hard` also renders those tracks alone, and
`measurements.json` then has the level of each in every section. The bridge port must be free, and Freesound set up as above.

Three steps are not MCP, since there is no tool for them: copying JigChop and JigSkream from `../jig-essentials` until they are
published, making the saved session's addresses relative, and asking Chrome to clear away earlier renders.

Credits:

- "26-07-12 - Ethereal Choir Drone - ambient pad" by Valerie-Vivegnis, <https://freesound.org/s/862321/>, CC BY 4.0. Retuned and cut.
- "Choral Chord with Breaths.wav" by blackbar, <https://freesound.org/s/508717/>, CC0 1.0. Retuned.
- JigChop's break: "133BPM BREAKBEAT (Live Acoustic Kit) Loop 01" by djericmark, <https://freesound.org/s/724939/>, CC0 1.0.
- The tune is after "The Little Drummer Boy" ("Carol of the Drum") by Katherine K. Davis, 1941. It may still be in copyright where
  you are, so look into that before putting the song on a public site.

## Harbour Lights

A test song for Jig Essentials: 64 bars in D minor at 112 BPM, 2 minutes 19 seconds. [The score](harbour-lights-score.mjs) is the piece as data and
[the build](build-harbour-lights.mjs) puts it together in 199 calls: 9 instrument tracks, a synth bus, two returns, 25 plugins and 3 envelopes.
Everything it loads is published, and it needs no Freesound.

The kick alone, which is JigDrum's second output, is the sidechain of a JigDuck on the bass and another on the pad.

```sh
npm run build:web
CHROME_BIN=<chrome> node examples/mcp/build-harbour-lights.mjs examples/mcp/output/harbour-lights
```

It takes about two minutes and prints the level of every track in every section, live with `levels_read` and offline with `audio_measure`.
The output folder must not exist yet.
