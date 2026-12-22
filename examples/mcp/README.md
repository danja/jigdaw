# Last Train Home MCP trial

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
