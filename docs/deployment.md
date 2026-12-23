# Deployment

## Where each site is published

| Repository | strandz.it | GitHub Pages |
|---|---|---|
| [Jiggy](https://github.com/danja/jiggy) | [DAW](https://strandz.it/jiggy/) | [Jiggy documentation](https://danja.github.io/jiggy/) |
| [jig-spec](https://github.com/danja/jig-spec) | [Specification](https://strandz.it/jig-spec/) | [Specification docs](https://danja.github.io/jig-spec/) |
| [jig-essentials](https://github.com/danja/jig-essentials) | [Plugin collection](https://strandz.it/jig-essentials/) | [Plugin collection](https://danja.github.io/jig-essentials/) |

Use three sibling checkouts on your development machine. Publish shared tooling changes in
`jig-spec` and `jiggy` before releasing Jig Essentials, whose workflow checks out both on `main`.

## Deploy with one command

Each repository has a `deploy.sh` at its root that runs the steps in its section below. Commit
and push first: the scripts never commit or push, and stop if a checkout they depend on has
uncommitted changes or differs from `origin/main`. Each asks for the sudo password on hyperdata.

| Command | Runs | Options |
|---|---|---|
| `jiggy/deploy.sh` | [Update Jiggy](#update-jiggy) | `--server` skips the local build and tests. `--nginx` also runs [Update the vocabulary and nginx snippets](#update-the-vocabulary-and-nginx-snippets). |
| `jig-spec/deploy.sh` | [Update the specification](#update-the-specification) | None. Says when the vocabulary differs from Jiggy's copy. |
| `jig-essentials/deploy.sh` | [Update Jig Essentials](#update-jig-essentials) | `--pages` also dispatches the **Release** workflow for GitHub Pages. |

The Jiggy script restarts `jigdaw` only when the pull changed something under `bin/` or `src/`,
since `bin/serve.js` imports from both. Each deploy leaves its upload folder (`jig-nginx.*`,
`jig-mirrors.*` or `jig-essentials.*`) in the home directory on hyperdata. The scripts leave
it in place.

## Update Jiggy

Run `npm ci`, `npm run build` and `npm test` in the local Jiggy checkout. Commit and push the source
changes and any regenerated release files, including the browser bundles and `web/precache.js`.
On `main`, the **Publish documentation** workflow builds the GitHub Pages documentation.
The **App zip** workflow builds the installable distribution.

On hyperdata, both `/jiggy/` and `/jigdaw/` use the `jigdaw` service. Its checkout is
`/home/github/jiggy`. Inspect the checkout before updating. If it reports local edits, review
them before pulling, especially if a previous release was copied directly into `web/`.

```sh
ssh -t hyperdata 'sudo git -C /home/github/jiggy status --short'
```

If `git remote get-url origin` in that checkout still shows the old GitHub name, update it once.
Then fast-forward the deployment branch.

```sh
ssh -t hyperdata 'sudo git -C /home/github/jiggy remote set-url origin https://github.com/danja/jiggy.git'
ssh -t hyperdata 'sudo git -C /home/github/jiggy pull --ff-only origin main'
```

If you renamed the server checkout, update the unit's working directory before starting
Jiggy again. Install `deploy/jigdaw.service` under `/etc/systemd/system/` or set
`WorkingDirectory=/home/github/jiggy` in a `[Service]` drop-in. Run
`sudo systemctl daemon-reload` before restarting the service.

Jiggy serves HTML and other static files from disk. Restart the service when `bin/serve.js` or
one of its runtime imports changes.

```sh
ssh -t hyperdata 'sudo systemctl restart jigdaw'
curl -fsS -o /dev/null https://strandz.it/jiggy/sw.js
curl -fsS -H 'Accept: text/turtle' https://strandz.it/jigdaw/plugins/pulse/
```

## Update the vocabulary and nginx snippets

The PURL resolves to `hyperdata.it/xmlns/jigdaw/`. Keep its vocabulary files in
`/var/www/jig-vocab` and the Jiggy and vocabulary nginx snippets in `/etc/nginx/snippets`.
A pull of the live Jiggy checkout can then remove old deployment files without breaking nginx.

Use `deploy/install-nginx-snippets.sh` to migrate a host with checkout-based includes or refresh
the installed snippets and vocabulary. Run the following in Jiggy, with the adjacent spec
checkout at the vocabulary revision you want to publish. It installs Jiggy's own snippet as
well as the vocabulary, so run it after a change to `deploy/nginx/jigdaw.conf` too.

```sh
npm run build:vocab
cmp deploy/vocab/jigdaw.ttl ../jig-spec/vocabs/jigdaw.ttl
stage=$(mktemp -d /tmp/jig-nginx.XXXXXXXX)
mkdir "$stage/vocab"
cp deploy/install-nginx-snippets.sh "$stage/"
cp deploy/nginx/jigdaw.conf "$stage/jiggy.conf"
sed 's@/home/github/jigdaw/deploy/vocab@/var/www/jig-vocab@g' \
    deploy/nginx/vocab.conf > "$stage/jig-vocab.conf"
cp deploy/vocab/index.html deploy/vocab/jigdaw.ttl "$stage/vocab/"
(
    cd "$stage"
    sha256sum install-nginx-snippets.sh jiggy.conf jig-vocab.conf vocab/index.html vocab/jigdaw.ttl > SHA256SUMS
)
release=${stage##*/}
rsync -a "$stage/" "hyperdata:$release/"
ssh -t hyperdata "sudo bash './$release/install-nginx-snippets.sh' './$release'"
```

The installer tests nginx before reloading and verifies the vocabulary HTML and Turtle on the
public URL. If the local Turtle comparison fails, update Jiggy's vocabulary copy from jig-spec
before generating the HTML.

## Update the specification

From the local `jig-spec` checkout, run `npm ci`, validate the reference profile and run
`npm run build:docs`. Commit and push to `main` to run **Publish specification** on GitHub Pages.
For the strandz.it copy, use the same revision and run the following from the Jiggy checkout.

```sh
npm --prefix ../jig-spec ci
npm --prefix ../jig-spec run validate -- examples/reference-profile.ttl
npm --prefix ../jig-spec run build:docs
stage=$(mktemp -d /tmp/jig-mirrors.XXXXXXXX)
cp -R ../jig-spec/docs-site "$stage/"
cp deploy/nginx/jig-mirrors.conf deploy/install-mirrors.sh "$stage/"
(
    cd "$stage"
    find docs-site -type f -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS
    sha256sum jig-mirrors.conf install-mirrors.sh >> SHA256SUMS
)
release=${stage##*/}
rsync -a "$stage/" "hyperdata:$release/"
ssh -t hyperdata "sudo bash './$release/install-mirrors.sh' './$release'"
curl -fsS https://strandz.it/jig-spec/host-plugin-contract.html |
    cmp - ../jig-spec/docs-site/host-plugin-contract.html
```

The installer verifies checksums, checks nginx and switches the `/var/www/jig-spec` symlink.
It prints the prior release and configuration backup.

## Update Jig Essentials

Use the same source revision for both mirrors. The **Release** workflow runs on a `v*` tag
or through manual dispatch and publishes GitHub Pages. To build the strandz.it release, run
the following from the local `jig-essentials` checkout with its Rust and Node toolchains installed.

```sh
npm --prefix ../jig-spec ci
npm --prefix ../jiggy ci
npm ci
npm run build
npm run validate
npm test
stage=$(mktemp -d /tmp/jig-essentials.XXXXXXXX)
npm run site -- "$stage/jig-essentials"
cp deploy/install-essentials.sh deploy/jig-essentials.conf "$stage/"
release=${stage##*/}
rsync -a "$stage/" "hyperdata:$release/"
ssh -t hyperdata "cd './$release' && sudo bash install-essentials.sh"
curl -fsS https://strandz.it/jig-essentials/ | cmp - "$stage/jig-essentials/index.html"
```

The installer backs up the previous release, checks nginx and verifies the public index and
the HTML, Turtle and JSON-LD responses for JigBass.

## Shape

**Not yet built.** What runs today is one node process under systemd behind nginx, which is
the `app` row below and none of the others. The store, and therefore the compose arrangement,
arrives when there is something to put in it.

Compose, each service doing one thing:

| Service | Role | Published |
|---|---|---|
| `app` | the DAW page, the plugin origin, the WebMCP endpoint | no |
| `fuseki` | the SPARQL store, TDB2 | no |
| `nginx` | TLS termination and reverse proxy, behind a `proxy` profile | yes |

**Only nginx is published. Everything else binds to `127.0.0.1`.** Fuseki exposes an update
endpoint, and publishing that by accident is the worst mistake available here. It is also
the default in most stores, so preventing it has to be a deliberate act rather than
something to rely on.

A healthcheck gate makes the app wait for the store, so a restart does not produce a minute
of errors that look like a code fault.

`docs/first-thoughts.md` says Podman and plugin-universe runs Docker Compose. The compose
file is the same either way and `podman-compose` consumes it, so the file is the artefact
and the runtime is a local choice. Nothing in it should depend on which one is used.

## Hosting

`strandz.it`, alongside `hyperdata.it` and `plugin-universe.com`.

| Host | Serves |
|---|---|
| `strandz.it/jiggy/` | the DAW page |
| `strandz.it/jigdaw/` | legacy DAW and plugin URLs |
| `strandz.it/jig-spec/` | the specification |
| `strandz.it/jig-essentials/` | the plugin collection |
| `strandz.it/jigdaw/plugins/` | plugin profiles and their resources |
| `sparql.` | the public read-only endpoint (not yet built) |
| `mcp.` | the agent endpoint (not yet built) |

The subdomain split follows plugin-universe's, so a reader who knows one knows the other.

The vocabulary is **not** here. It is served at `hyperdata.it/xmlns/jigdaw/`, where the PURL
wildcard already points, because a vocabulary outlives the applications that use it. See
[namespace.md](namespace.md).

## Headers

Not optional garnish. A plugin origin that gets these wrong serves plugins no host can load,
and the failure is a generic network error that names nothing.

- `Access-Control-Allow-Origin` on every profile, module, processor, user interface and
  asset. Contract section 1.3.
- `Cross-Origin-Resource-Policy: cross-origin` on the same, so a host that opts into
  cross-origin isolation can still load them.
- `application/wasm` for modules, `text/javascript` for processors.
- Content negotiation on a plugin IRI: Turtle, JSON-LD, or HTML by default.

`bin/serve.js` implements all of this for development and is the reference for what the
production configuration has to reproduce.

**An `add_header` inside an nginx `location` replaces the server block's headers rather than
adding to them.** A static-file location must therefore repeat every security header or it
silently serves without them: valid configuration, wrong behaviour. Likewise a `types` block
replaces the mime map for that location. Both are plugin-universe's notes and both cost real
diagnosis time there.

## Checking a configuration before handing it over

plugin-universe learned this expensively: six nginx configurations failed `nginx -t` on the
server, every one findable locally in a second. Its `deploy/nginx/check.sh` validates the
real files in a throwaway container with generated certificates. Do the same here.

**Finish an install with a question asked of the consumer, not of the artefact.** `nginx -t`
passing says nothing about whether the file you edited is the file being served. Finish with
`nginx -T | grep -c` for something the new configuration contains, or a `curl` that would
only pass if it were live.

## The runbook for strandz.it

The [Jiggy update steps](#update-jiggy) use the existing server checkout and service on
loopback port 6011. Nginx serves both DAW routes.

**The server needs only node 20 or later.** `bin/serve.js` imports nothing but node
builtins, so there is no `npm install`. `tests/docs/conventions.test.js` fails if anything
reachable from it ever imports a package again: that happened once, the service would not
start, and the site answered 502 until it was reverted. The WebAssembly modules, the generated profiles and
the browser bundle are committed, so there is no build step and no Rust toolchain either.
The repository is the delivery mechanism.

That is a deliberate choice rather than an oversight. A build on the server is a second
place for the artefacts to differ from the profiles that declare their digests, and a
mismatch there is a plugin the host refuses with an integrity error. Building in one place
and shipping the result means the digests in `profile.ttl` always describe the bytes that
are actually served.

The consequence, which has to be honoured: **`web/app.bundle.js` and the `.wasm` files are
committed and must be regenerated and committed whenever their sources change.**
`tests/dsp/cascade.test.js` binds each profile to the artefact on disk, so a stale wasm is a
failing test rather than a broken deployment.

Everything in the runbook has been validated locally against real nginx in a container
proxying to the real server. `deploy/nginx/check.sh` runs that validation, and it fails on
things `nginx -t` cannot see.

## Three traps this configuration is built around

**A pull is not a deploy.** Pulling the server checkout updates the files Jiggy serves from
disk, but the running process keeps the old `bin/serve.js` and its imports until `jigdaw` is
restarted, and nginx reads the installed copies of its snippets in `/etc/nginx/snippets`, not
the ones in the checkout. `deploy.sh` restarts when the server code changed, and `--nginx`
installs the snippets.

**The trailing slash on `proxy_pass`.** `proxy_pass http://127.0.0.1:6011/;` strips the
`/jigdaw/` prefix, so the application serves at its own root and is identical in development
and production. Without it every path 404s, and nothing says why.

**Duplicate headers.** The application sets the CORS and security headers itself, because it
is the reference for what a plugin origin must send and has to be right when run with no
proxy in front of it. nginx adding them again sends each twice, and a browser rejects
`Access-Control-Allow-Origin` with multiple values outright: every cross-origin plugin load
fails with a message about the header containing multiple values. So the location hides the
upstream copies with `proxy_hide_header` and nginx owns them at the edge, which also puts
them on responses nginx generates itself, such as a 404 for a profile that is not there.

Both are checked by `deploy/nginx/check.sh`, which fails on either. The second was found by
curling through a real nginx rather than by reading the configuration.

## What is not settled

- Whether a future store federates with plugin-universe's public endpoint or mirrors it, once
  there is a store to build. Search already reaches it with live queries and needs neither.
- Whether plugin resources are served by `app` or by nginx directly. Directly is faster and
  puts the CORS and media-type rules into nginx, where they are easier to get wrong and
  harder to test.

## The app as a zip

`npm run build:desktop` packages the app with the Node executable used to build it and
the production dependencies from `npm ci`. Build with an official Node distribution
that includes its licence file. Run `npm run build:web` first so the archive contains
the current browser assets. The output is `dist/jiggy-<platform>-<architecture>.zip`.

Extract the archive for your platform and run `Jiggy` on Linux or macOS, or `Jiggy.cmd`
on Windows. No npm install is required. The same `--bridge` and `--no-open` options
work with these launchers. CI builds and tests the extracted packages for Linux x64,
macOS arm64 and Windows x64, then attaches them to tagged releases.

### Recover after a browser crash

Reopen Jiggy in the same browser profile at the same address and port. The studio
offers the last recovery copy kept in that browser, including audio stored with the
session. The default autosave interval is 30 seconds. Save the recovered session to
a file when it is open. If you use HTTP MCP, pair the new tab before sending more edits.

Run `npm run check:desktop-recovery` with the bridge port free and Chrome available
(`CHROME_BIN` can point to its executable). The check records audio, waits for autosave,
crashes the renderer and checks the recovered audio through the re-paired bridge.

### Connect Chat to the local model server

Open the Chat tab in Advanced view. Jiggy defaults to a Basalt server at
`http://127.0.0.1:8081` and the model ID `glimmer`. To use another loopback
Chat Completions server, set `JIGGY_MODEL_URL` when starting Jiggy and enter the
model ID it reports from `/v1/models`. For llama.cpp tool use, choose a model
and chat template that support function calling. [llama.cpp tool support](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md#post-v1chatcompletions-openai-compatible-chat-completions-api)

The local Jiggy HTTP server forwards the browser's same-origin Chat requests.
The hosted static site has no local model route.

### Make a video from a rendered mix

With FFmpeg and its `libx264` encoder on PATH, run the optional local utility
after exporting a stereo WAV. It fits the supplied PNG or JPEG inside a 1080p
frame without cropping and encodes H.264 and 48 kHz stereo AAC in a fast-start MP4.
These settings follow [YouTube's upload encoding guidance](https://support.google.com/youtube/answer/1722171).
Use a new output filename and upload the finished file yourself.

```sh
node bin/render-video.js "My mix.wav" "Cover image.png" "My mix.mp4"
```

In place of the still image it can draw pictures that move with the music. Choose a look: `tunnel`, `liquid`, `petals`,
`roofs`, `tubes`, `mountain`, `tides`, `coral`, `avalanche`, `lava`, `crystal`, the calm `drift`, or `medley`, which melts from one to
another on a beat, every quarter of a minute or so. A seed, any whole number, gives a different pattern, and the same one each time.

```sh
node bin/render-video.js "My mix.wav" --look liquid --seed 7 "My mix.mp4"
```

Either kind is 1920 by 1080 unless `--shape square` (1080 by 1080) or `--shape upright` (1080 by 1920) is given, for sites that show
those. A look is drawn for the shape and not cropped to it.

It takes about half as long as the piece lasts, and up to 60 MB a minute.

In the studio the same is one button. Open Visuals from the toolbar, choose a look and a shape, and press Export. Choose a folder in the
file explorer, and the WAV of the mix is saved there, then the video, under one name: `My-tune-liquid.wav` and `My-tune-liquid.mp4`.
Files already in the folder are left alone, and a second export is called `My-tune-liquid 2`. Chrome will not hand over some
folders themselves, such as Downloads or your home folder, so choose or make one inside. Firefox and Safari cannot
give a page a folder, and there both files go to your downloads.

Export is there when Jiggy was started on your computer by `npm run desktop`, `./jiggy` or `npm run serve`, and FFmpeg is on PATH. The public
site does not make videos, since that is minutes of work for whoever asks: `bin/serve.js` does it only with `--video`, which
`npm run serve` gives it and `deploy/jigdaw.service` does not.

To let a local MCP client run the same utility, choose an existing folder for the
WAV, still image and finished MP4. Set `JIGGY_VIDEO_DIR` to that folder and opt in
when starting the bridge.

```sh
JIGGY_VIDEO_DIR="$PWD/exports" ./jiggy --no-freesound --video
```

Use `npm run mcp-bridge -- --video` for the standalone bridge with the same
environment setting. A paired studio tab is optional for video encoding.

- `video_export` takes the filenames `wav` and `output`, and either `image` or a `look` with an optional `seed`, and an optional `shape`, and returns a job ID.
- `video_status` takes `jobId` and returns the job state and seconds encoded.
- `video_cancel` takes `jobId` and requests cancellation. Poll status for the final state.

The bridge handles one encode at a time and retains the latest job's status for that
run. Use plain filenames and regular files in the chosen folder. Existing output
files are preserved. Restart the bridge without `--video` to disable these tools.

### Enable or disable Freesound

From the Jiggy checkout, run `./jiggy`. It starts the studio and HTTP MCP bridge,
opens the default browser and pairs the new tab. It starts the
[Freesound MCP server](https://github.com/danja/freesound-mcp-server) on loopback
from the sibling `../freesound-mcp-server` checkout. Run `uv sync` there once
and configure the API key there. Set `JIGGY_FREESOUND_DIR` if that checkout
lives elsewhere. The launcher stops the sidecar it started when you press Ctrl+C.

To reuse a running sidecar, set `JIGGY_FREESOUND_MCP_URL` to its Streamable HTTP
endpoint, for example `http://127.0.0.1:8000/mcp/`. The launcher leaves that external
process running on exit.

Start the standalone bridge with `npm run mcp-bridge -- --freesound` or run the desktop
launcher with `--bridge --freesound` if starting those entry points directly. They
leave Freesound off unless requested. Search sends text to the service and returns
CC0 and CC BY results with credits and preview links. Jiggy does not collect its API key.

Call `freesound_search` with `query` and an optional `limit` from 1 to 10. Use
`minSeconds` and `maxSeconds` to fit a particular spot in the arrangement. To play a
result from the latest search, call `freesound_preview` with `action: "play"` and
its numeric ID in `soundId`. Jiggy opens a player in the paired browser's Agent
bridge section and streams the public preview from Freesound. If autoplay is
blocked, press Play there. Use the player's controls to pause, or send
`action: "stop"` to clear the preview. Disconnecting also clears it.

To keep a sample, call `freesound_import` with `soundId`, `trackId`, `startBeat`
and `expectedRevision` from the current project. Jiggy downloads the public preview
up to 4 MiB and places it as an audio clip. A saved session ZIP carries the sample
and a Turtle credit file with the author, licence, source and SHA-256 digest.
Import uses the preview quality available on Freesound.

To disable it, stop the running launcher with Ctrl+C and run `./jiggy --no-freesound`.
For the standalone bridge or desktop entry point, restart without `--freesound`.
The endpoint setting can stay in place.

### Replace a desktop installation

Save open sessions to files, stop the old launcher and extract the replacement
archive into a separate directory. Start it with the same port and browser profile.
Those settings keep the browser's recovery copy available and preserve the origin
of plugin IRIs saved from the bundled catalogue. Keep old plugin directories available
at their saved paths if a replacement archive drops them.

On a test machine, run `npm run check:desktop-upgrade -- OLD_DIRECTORY NEW_DIRECTORY`
with Chrome available and the bridge port free. The check creates a fresh browser
profile, records audio and loads a bundled plugin from the old installation, then
replaces the server on the same origin. It checks that the new installation restores
the recording and instantiates the plugin from its saved IRI.

### Package for an existing Node installation

`npm run build:app` writes `dist/jiggy.zip`: the page, the plugins it loads (each profile and the files it names, no sources or
build output), `src/`, the shapes and examples the page fetches, and the local launcher and server. It leaves out the
tests, the documentation and the plugin gallery. With Node installed, unzip it and run `npm install --omit=dev`
and `npm start`. Jiggy opens the studio at `127.0.0.1:8748` in the default browser. A second launch reuses
the server at the same port. Use `PORT` to change the port, `npm start -- --no-open` to print the URL,
and Ctrl+C in the original terminal to stop the server. Use `npm start -- --bridge` on the first launch
to start the HTTP MCP bridge. Paste the printed pairing token into the studio's Agent bridge panel.

The build command also runs in `.github/workflows/app-zip.yml`, which keeps the zip as a workflow
artifact on every push to `main` and attaches it to the release when a tag beginning with `v` is pushed. `tests/bin/package-app.test.js`
starts the server from the staged folder and asks for everything the page precaches, which is what notices a file left out.
