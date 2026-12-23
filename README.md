# Jiggy

Jiggy is a testbed for the Jig plugin format: a digital audio workstation that runs in the
browser. It loads Jigs by URL, saves sessions
as RDF, and exposes the same editing operations through the interface and WebMCP.

- [Open Jiggy](https://strandz.it/jiggy/)
- [Jiggy features](docs/jiggy-features.md)
- [Jig specification](https://strandz.it/jig-spec/) · [Source](https://github.com/danja/jig-spec)
- [Jig Essentials plugin collection](https://strandz.it/jig-essentials/) · [Source](https://github.com/danja/jig-essentials)

### Jiggy on your own computer

The desktop launcher starts Jiggy and opens the studio in your browser. It needs Node 20.11 or later.

```sh
npm install
npm run desktop        # opens http://127.0.0.1:8748/?studio
```

Your own copy does what [the one on the web](https://strandz.it/jiggy/) cannot:

- **Export a video.** Open Visuals in the toolbar and press Export. Choose a folder, and the piece is saved there as an MP4 with
  pictures that move with the music, and as a WAV. It needs [FFmpeg](https://ffmpeg.org/) on your PATH.
- **Work with agents.** Start it with `./jiggy --no-freesound` in place of `npm run desktop`, and it also starts the MCP endpoint that agents
  connect to, and pairs the studio with it. Plain `./jiggy` adds [Freesound search](docs/deployment.md#enable-or-disable-freesound), which
  needs its own server installed first. On Windows, use `npm run desktop -- --bridge --pair`.
- **Chat** in the studio with [a model on your computer](docs/deployment.md#connect-chat-to-the-local-model-server).

Ctrl+C stops it, `PORT` changes the port, and `npm run desktop -- --no-open` prints the address and leaves the browser alone. To work on Jiggy
itself, `npm run serve` serves the same page, with Export and Chat and without the MCP endpoint, at http://127.0.0.1:8748/. There `HOST` sets
where it listens, and it is loopback only by default.

### The Jiggy package

Jiggy on its own, without the specification, the tests or the plugin sources, is one zip of about
3 MB: the page, the plugins it loads, and the small server that gives the page its plugin
catalogue.

```sh
unzip jiggy.zip -d jiggy && cd jiggy
npm install --omit=dev
npm start              # http://127.0.0.1:8748/
```

Get the zip from the **App zip** workflow on this repository's Actions tab (every push to `main`
leaves one as an artifact), or from the Releases page for a tagged version. To build it yourself:

```sh
npm install
npm run build:app      # writes dist/jiggy.zip
```

What goes in is decided by [bin/package-app.js](bin/package-app.js), which reads each plugin's own
profile for the files it needs, and
[tests/bin/package-app.test.js](tests/bin/package-app.test.js) starts the server from the unpacked
folder and asks for everything the page asks for. [docs/deployment.md](docs/deployment.md) covers
putting it behind a web server.

[architecture.md](docs/architecture.md) covers the layers and why they are where they are. The
separation that matters is that RDF persistence, the project model, the compiled audio graph
and real-time processing never see each other's problems.

## Development

```sh
npm test
```

[Agent entry point](README.agents.md) · [Repository migration](docs/repo-split.md) · [Open work](TODO.md)

## Licence

Apache 2.0. See [LICENSE](LICENSE).
