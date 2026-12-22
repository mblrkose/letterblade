// Boots the Godot web export inside a page that has its own shell around it.
//
// Why this is a copy of the export's inline script rather than reusing it:
// Godot's exported index.html is a full page: black background, overflow
// hidden, its own canvas. Dropping it into the landing page gives a black
// rectangle with no chrome. This file is the same boot sequence with two
// changes: it targets the page's #canvas, and it removes the page's own boot
// veil instead of the export's overlay.
(function () {
  const GODOT_CONFIG = {
    args: [],
    canvas: document.getElementById('canvas'),
    canvasResizePolicy: 2,
    executable: 'index',
    experimentalVK: false,
    fileSizes: { 'index.pck': 1577400, 'index.wasm': 32012415 },
    focusCanvas: true,
    ensureCrossOriginIsolationHeaders: true,
    // Keep the compiled module in memory. With the default (true) the engine
    // drops its wasm promise after init and the next page view re-downloads and
    // re-compiles all 30 MB; keeping it also makes a reload visibly faster.
    unloadAfterInit: false,
  };

  const boot = document.getElementById('boot');
  const notice = document.getElementById('boot-notice');

  function fail(err) {
    console.error(err);
    const text = err instanceof Error ? err.message : String(err);
    boot.classList.remove('gone');
    boot.querySelector('.boot-label').textContent = 'THE ENGINE DID NOT START';
    notice.textContent = text;
    notice.hidden = false;
  }

  // A double-click opens this file as file://. Browsers block fetch() of the .wasm/.pck
  // from file:// (CORS), so the engine cannot download itself. Say so in one plain line
  // with the live address instead of leaving "Failed to fetch" on screen.
  if (location.protocol === 'file:') {
    fail(new Error(
      'The game cannot run from a file:// page (browsers block loading its engine files). ' +
      'Open the live site instead: https://mblrkose.github.io/letterblade/ ' +
      '(mirror: https://letterblade.netlify.app) — or serve this folder ' +
      'with a local server, e.g. python -I -m http.server 8099 --directory site'
    ));
    return;
  }

  const missing = Engine.getMissingFeatures({ threads: false });
  if (missing.length !== 0) {
    fail(new Error('Browser is missing: ' + missing.join(', ')));
    return;
  }

  const engine = new Engine(GODOT_CONFIG);
  window.__lbEngine = engine;  // diagnostics: lets a probe reach the audio context

  const label = function (text) {
    const el = boot.querySelector('.boot-label');
    if (el) el.textContent = text;
  };

  engine.startGame({
    onProgress: function (current, total) {
      // Godot reports the last chunk only when a stream closes, so the bar
      // sits at 97-98% for a while and then jumps away. Past 95% say what is
      // actually happening, or the page looks hung.
      if (current > 0 && total > 0) {
        const pct = Math.min(100, Math.round((current / total) * 100));
        label(pct >= 95 ? 'WAKING THE ENGINE...' : 'SUMMONING THE DUNGEON ' + pct + '%');
      } else {
        label('SUMMONING THE DUNGEON');
      }
    },
  }).then(function () {
    boot.classList.add('gone');
    setTimeout(function () { boot.remove(); }, 400);
  }, fail);
}());