# Jig Essentials tests

Each [Jig Essentials](https://github.com/danja/jig-essentials) plugin in a live Jiggy, set up as a person would use it, played, and measured. It is a
smoke test of each plugin at typical settings, not a test of everything a plugin does: that is in the plugins' own repository.

**The [checklist](checklist.md) has the setup and the latest result for every plugin.**

## Run it

It needs a checkout of `jig-essentials` beside this one, Chrome, and the MCP bridge's port free, so stop `./jiggy` first.

```sh
npm run build:web
node examples/essentials-tests/run.js                 # all of them, in under ten minutes
node examples/essentials-tests/run.js jigcomp jigeq   # the ones named
```

Set `CHROME_BIN` if Chrome is not at `/usr/bin/google-chrome`. It exits 0 when every plugin it ran passes.

## What it does

For each plugin it opens a new session and builds the setup through MCP, as an agent would. Then it:

1. plays it live for a few seconds, and checks that no plugin failed and that something was heard;
2. measures the mix with `audio_measure` and renders it with `audio_export_mix`, and checks that the two agree;
3. for an effect, does the same with it bypassed, so there is a before and an after;
4. looks in the WAV for what the setup says should be heard: pitch, tone, level, timing or width;
5. saves the session, and writes the result into the checklist.

The plugins come from the checkout and are served at their published addresses. So it is your working copy that is tested, and the saved sessions
name the published plugins.

| File | What it is |
|---|---|
| [setups.js](setups.js) | The setup for each plugin, and what should be heard |
| [run.js](run.js) | Builds, plays, renders and measures |
| [analyse.js](analyse.js) | What is measured in a WAV |
| [checklist.md](checklist.md) | Written by a run. `findings.json` is where it keeps the results, and a `note` added there by hand stays |
| `sessions/` | Each setup as a session, to open in Jiggy |
| `renders/` | The WAVs, which are not committed. `-bypassed` is without the effect, and `-quieter` has the instrument's Output 18 dB lower |

## What it does not cover

- JigLoop is only heard live. Its buttons are presses, and a render has nobody to press them, so a session with a loop in it renders without the loop.
- The plugins' own editors are not opened. The meters are checked for leaving the sound alone, not for what they show.
- JigGM and JigSampler play the sounds they come with. No SoundFont or sample is loaded.
- JigVoc is given a synthesiser, not a voice.

## What the first run found (2026-12-23)

| Found | Where | State |
|---|---|---|
| A plugin loaded onto a track over MCP was not connected to what was there, and nothing said so | Jiggy | Fixed. It is joined, as it is from the page, and `plugin_load` returns `joined` |
| A render began with every plugin gliding from its defaults to its settings, so a first note could be 15 dB too loud | All the essentials with an Output control | Fixed in `jig-dsp`, and tested for every plugin by `tests/start.test.js` there |
| With Auto-gain on, the first note, and one after a long rest, came out at the full gain of Drive | JigDistort | Fixed, with a test |
| Three notes at a velocity of 100 are pushed 2 to 6 dB into the instrument's own limiter | JigKeys, JigString, JigPerc, JigSampler | Fixed: they are 6.5, 8, 8 and 4 dB quieter, and `tests/headroom.test.js` there plays a chord on each of their sounds. Three of JigPerc's drums struck at once still reach it |

The fixes to the plugins reach other people when Jig Essentials is next published. JigLoop has not been published yet, so its saved session opens
without it until then.
