// web/app/VisualsWindow.js
//
// The markup and style of the Visuals window, made here so that the studio and the simple page have the same one. It is static text of our own.
const MARKUP = `
<canvas id="visuals-canvas" role="img"></canvas>
<div class="visuals-bar">
  <label>Look <select id="visuals-look"></select></label>
  <button id="visuals-new" type="button" title="The same look, another pattern">New pattern</button>
  <button id="visuals-full" type="button">Full screen</button>
  <label id="visuals-shape-choice" hidden>Shape <select id="visuals-shape"></select></label>
  <button id="visuals-export" type="button" title="Choose a folder, then save the whole piece there as a video with this look and as a WAV" hidden>Export</button>
  <button id="visuals-cancel" type="button" hidden>Cancel export</button>
  <button id="visuals-close" type="button">Close</button>
  <span id="visuals-status" role="status"></span>
  <p id="visuals-note" hidden>To export a video, run Jiggy on your own computer, with FFmpeg. <a href="https://github.com/danja/jiggy#jiggy-on-your-own-computer" target="_blank" rel="noopener">How to run it</a></p>
</div>`

// The page's own colours (web/index.html, web/simple.html).
const STYLE = `
#visuals { position:fixed; right:12px; bottom:76px; z-index:45; width:min(30rem, calc(100vw - 24px)); background:var(--panel); color:var(--fg); border:1px solid var(--line);
  border-radius:8px; overflow:hidden; box-shadow:0 6px 24px rgba(0,0,0,.4); }
#visuals-canvas { display:block; width:100%; aspect-ratio:16 / 9; background:#000; }
.visuals-bar { display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:8px; }
.visuals-bar select, .visuals-bar button { min-height:44px; padding:0 10px; font:inherit; font-size:16px; background:var(--control); color:var(--fg); border:1px solid var(--line); border-radius:6px; }
#visuals [hidden] { display:none !important; }
#visuals.tall #visuals-canvas { width:auto; max-width:100%; height:min(50vh, 28rem); aspect-ratio:auto; margin:0 auto; }
#visuals-note { flex:1 1 100%; margin:0; font-size:14px; }
#visuals-note a { color:var(--focus); }
#visuals-status:not(:empty) { flex:1 1 100%; overflow-wrap:anywhere; }
#visuals:fullscreen { width:100vw; height:100vh; border:0; border-radius:0; background:#000; }
#visuals:fullscreen #visuals-canvas, #visuals.tall:fullscreen #visuals-canvas { width:100%; height:100%; aspect-ratio:auto; object-fit:cover; margin:0; }
#visuals:fullscreen .visuals-bar { position:absolute; left:0; right:0; bottom:0; background:var(--panel); transition:opacity .3s; }
#visuals:fullscreen.quiet { cursor:none; }
#visuals:fullscreen.quiet .visuals-bar { opacity:0; }
`

/** Put the window in the page, closed, and return it. */
export function createVisualsWindow (document) {
  const style = document.createElement('style')
  style.textContent = STYLE
  document.head.append(style)
  const panel = document.createElement('section')
  panel.id = 'visuals'
  panel.setAttribute('aria-label', 'Visuals')
  panel.hidden = true
  panel.innerHTML = MARKUP
  document.body.append(panel)
  return panel
}
