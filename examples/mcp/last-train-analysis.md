# Last Train Home render analysis

The live trial used 79 MCP calls to build 32 bars at 104 BPM. The saved project has six tracks, 22 clips, four instrument instances and two master effects. JigDrum, JigKeys, two JigSynth instances, and the two JigUtility master effects loaded from the published [Jig Essentials mirror](https://strandz.it/jig-essentials/). No placeholder samples were used in the final render.

- Station track. [Train Door Beep, B.wav by InspectorJ](https://freesound.org/s/346572/).
- Mechanical track. [Generic Metallic Click 2 by Cpfcfan10](https://freesound.org/s/789922/).

Both Freesound previews were available under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The ZIP contains both Ogg files and the two Turtle credit documents. The plugin IRIs still resolve to the published profiles.

## Mix and automation

The lead filter opens from 850 Hz towards 3.7 kHz around the return, then settles at 1.7 kHz. A linear master fade runs from beat 120 to 128. The exported stereo PCM WAV is 75.848 seconds at 48 kHz. It measures **−7.99 dBFS sample peak** and **−23.96 dBFS RMS**, with zero full-scale and non-finite samples in the pre-encoding render.

| Track | Sample peak dBFS | RMS dBFS |
|---|---:|---:|
| Drum kit | −13.96 | −32.78 |
| Tine keys before adjustment | −5.23 | −19.49 |
| Bass synth | −21.97 | −34.96 |
| Answering lead | −21.60 | −36.95 |
| Station air | −24.71 | −37.57 |
| Mechanical click | −13.07 | −43.20 |

Instrument readings cover beats 64–80. The station and click readings cover beats 0–4 and 62–64 respectively. The keys were the loudest measured track. Reducing the keys fader from 0.44 to 0.38 reduced its chorus RMS by 1.27 dB and the master RMS by 1.16 dB. The repeated baseline differed at sample level, with less than 0.000002 dB of master peak variation. That was far smaller than the change under test.

## The stereo WAV goes through both master plugins

The first trial exposed a real gap. Loading a plugin onto Master through MCP created the node without connecting incoming audio to it. Its −6 dB setting made no difference to the WAV. The studio and MCP now share a dispatcher path that routes the first audio effect and appends the next one in series. Reopening retains the routes recorded in the session.

For the proof, both JigUtility instances were at 0 dB for one render and −3 dB each for the other. The same 110,769-frame chorus region dropped **6.0006 dB** in sample peak. The final mix uses −1.5 dB at each instance before the master fader.

## What still needs work

1. **Keep repeated renders reliable on larger projects.** Chromium exhausted WebAssembly allocations during six triple-pass comparisons in a row. Offline graph cleanup helps release ports, but did not eliminate that stress failure. The implemented one-pass meter tool let this session complete with five one-pass measurements and one three-pass comparison. Keep a repeated-run browser regression and reduce worklet lifetime or reuse render resources where possible.
2. **Give longer exports job status and a retrievable artifact.** MCP currently waits for the render and requests a download in the paired browser. The client gets metadata. An external client on another machine has no artifact URL, progress stream or export cancellation tool. This run verified the actual downloads on the browser host.
3. **Make automation and sample selection easier to describe.** Freesound now accepts duration bounds. A live CDN request timed out on one run, so there is still a need for clear retry handling. Plugin parameters have a dedicated automation tool. Master automation in this trial used a grouped dispatcher operation, which requires knowing the target shape.
4. **Separate sample identity from audible variation.** The current variation flag reports any changed sample. The energy measurements show that the small difference in this trial was negligible for the fader decision. Report a magnitude alongside the flag, and add integrated loudness and true-peak measurements for delivery.
5. **Validate an open-ended agent run.** This trial uses a deterministic client and objective measurements. An agent still needs a listening and revision pass on the prompt, especially to judge the balance and whether the samples serve the arrangement.
