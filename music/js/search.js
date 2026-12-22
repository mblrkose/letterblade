// Classic script (no ES module): file:// pages block module scripts, so every file here
// attaches its API to window.LBSearch and the page loads it with a plain <script> tag.
(function () {
'use strict';
// Search layer: Invidious public API, called straight from the browser.
//
// There is no server in this build, so the browser must find YouTube results from an origin
// that sends CORS headers. Invidious instances do (`Access-Control-Allow-Origin: *`) and need
// no key. Instances come and go, so the list is tried in order, the first healthy one is
// remembered (in localStorage, for a day), and a failed instance is skipped for the next try.
//
// If the whole static list fails, the official Invidious directory
// (api.invidious.io/instances.json, also CORS-open) is read at runtime for fresh hosts, and
// the request is retried once after a short pause. Community instances are flaky — one search
// can fail while the very next works — so a failed pass is not the end of the story.
//
// Nothing here plays audio. Audio comes from the official YouTube IFrame player (player.js);
// Invidious is only used to find video ids.

// Ordered by how reliably each answered during the build, and re-ordered at runtime: the
// instance that just worked is tried first next time.
// 2026-12-22: the original five all died (f5.si: 400, nerdvpn: 401 credentials_required,
// protokolla.fi: CAPTCHA HTML, yewtu.be: HTML, inv.nadeko.net: 403 endpoint disabled).
// Replaced with the two instances that answered with real JSON and Access-Control-Allow-Origin: *
// (probed from a browser with Origin: https://mblrkose.github.io). Both were ~2-9 s per query.
const INSTANCES = [
  'https://yt.chocolatemoo53.com',
  'https://invidious.materialio.us',
];

const DIR_URL = 'https://api.invidious.io/instances.json?sort_by=health';
const STORE_KEY = 'lb-music-instance';
const TIMEOUT_MS = 12000;
const DISCOVERY_TIMEOUT_MS = 5000;
const DISCOVERY_ATTEMPT_MS = 9000;
const MAX_DISCOVERED = 6;

let preferred = loadPreferred(); // instance that answered last time, tried first
let discovered = null;           // fetched directory, cached for the session
let discovery = null;            // in-flight directory promise

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadPreferred() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (s && s.base && typeof s.at === 'number' && Date.now() - s.at < 24 * 3600 * 1000) return s.base;
  } catch {
    // storage unavailable: behave as if nothing was remembered
  }
  return null;
}

function remember(base) {
  preferred = base;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ base, at: Date.now() }));
  } catch {
    // ignore quota/private-mode errors
  }
}

function withTimeout(ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return { signal: ctrl.signal, done: () => clearTimeout(timer) };
}

async function getJson(url, ms = TIMEOUT_MS) {
  const t = withTimeout(ms);
  try {
    const res = await fetch(url, { signal: t.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const type = res.headers.get('content-type') || '';
    if (!/json/i.test(type)) throw new Error('not json');
    return await res.json();
  } finally {
    t.done();
  }
}

/** Ask the Invidious directory for HTTPS hosts with the API enabled. Cached per session. */
async function discover() {
  if (discovered) return discovered;
  if (!discovery) {
    discovery = (async () => {
      try {
        const list = await getJson(DIR_URL, DISCOVERY_TIMEOUT_MS);
        const out = [];
        if (Array.isArray(list)) {
          for (const pair of list) {
            const info = pair && pair[1];
            if (!info || info.type !== 'https' || info.api === false) continue;
            const uri = String(info.uri || '').replace(/\/$/, '');
            if (uri.startsWith('https://') && !out.includes(uri)) out.push(uri);
          }
        }
        discovered = out.slice(0, MAX_DISCOVERED);
      } catch {
        discovered = [];
      }
      return discovered;
    })();
  }
  return discovery;
}

/** Try every base in order; the first that answers becomes the preferred one. */
async function tryList(bases, path, ms = TIMEOUT_MS) {
  let lastErr = null;
  for (const base of bases) {
    try {
      const data = await getJson(`${base}${path}`, ms);
      if (!Array.isArray(data)) throw new Error('unexpected response shape');
      remember(base);
      return { data, base };
    } catch (err) {
      lastErr = err;
      // A preferred host that just failed must not be tried first on the next pass.
      if (base === preferred) preferred = null;
    }
  }
  return { error: lastErr };
}

/** Try the static list, then the directory, then the static list once more after a pause. */
async function fromAnyInstance(path) {
  const staticOrdered = preferred
    ? [preferred, ...INSTANCES.filter((i) => i !== preferred)]
    : [...INSTANCES];

  let r = await tryList(staticOrdered, path);
  if (r.data) return r;

  const fresh = (await discover()).filter((b) => !staticOrdered.includes(b));
  if (fresh.length) {
    r = await tryList(fresh, path, DISCOVERY_ATTEMPT_MS);
    if (r.data) return r;
  }

  await sleep(500);
  r = await tryList(staticOrdered, path);
  if (r.data) return r;

  throw r.error || new Error('no instance answered');
}

/**
 * Search YouTube for a query. Returns raw Invidious rows.
 * @param {string} query
 * @param {number} page
 * @returns {Promise<object[]>}
 */
async function searchVideos(query, page = 1) {
  const q = encodeURIComponent(query);
  const path = `/api/v1/search?q=${q}&type=video&page=${page}&sort_by=relevance`;
  const { data } = await fromAnyInstance(path);
  return data.filter((r) => r && r.type === 'video' && r.videoId);
}

/** Which instance is currently answering, for the status line. */
function activeInstance() {
  return preferred;
}
window.LBSearch = { INSTANCES, searchVideos, activeInstance };
})();
