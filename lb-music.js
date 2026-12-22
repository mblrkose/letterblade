// lb-music.js — the bridge between the Godot page and YouTube's iframe player.
//
// The game's pause-menu panel used to talk to a Node server on localhost:4317. That server
// had to run on the player's own machine, which is exactly what we do not want: a static
// page on Netlify has to work with nothing installed. So the panel now calls this script.
//
// Everything happens in the page:
//   search  -> Invidious instances (CORS open, no key), same ranking the standalone player uses
//   audio   -> the official YouTube IFrame player, which is also what plays on the music site
//
// Godot reaches it through JavaScriptBridge.eval, which is synchronous, so the async parts
// are split: `search()` and `play()` start work and return at once, and the panel polls
// `poll()` every frame for the outcome.


const FAV_KEY = 'lb-music-favorites';

const state = {
  searching: false,
  results: [],
  error: '',
  queue: [],
  index: -1,
  now: null,
  tried: new Set(),
  starting: false,
};

let mount = null;

function favorites() {
  try {
    const raw = localStorage.getItem(FAV_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function saveFavorites(list) {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify(list));
  } catch {
    // Private mode: the panel keeps working, it just forgets.
  }
}

function slim(t) {
  return {
    id: t.id,
    title: t.title,
    artists: t.artists || [],
    author: t.author || '',
    duration: t.duration || 0,
    thumbnail: `https://i.ytimg.com/vi/${t.id}/mqdefault.jpg`,
  };
}

/** The hidden host the iframe lives in. Off-screen but real: a display:none iframe can be
 * paused by the browser. It stays 240x135 so the widget has a sane viewport. */
function ensureMount() {
  if (mount) return mount;
  mount = document.createElement('div');
  mount.id = 'lb-music-host';
  mount.style.cssText =
    'position:fixed;left:0;bottom:0;width:240px;height:135px;opacity:0;' +
    'pointer-events:none;transform:translateY(200%);overflow:hidden;z-index:0';
  document.body.appendChild(mount);
  return mount;
}

async function ensurePlayer() {
  if (LBPlayer.isReady()) return true;
  try {
    await LBPlayer.createPlayer(ensureMount(), {
      onReady: () => {
        // The player only accepts a video once it is ready. A play request that
        // arrived earlier is waiting in state.now: load it here, or the click
        // would sit on "loading" forever.
        if (state.now) {
          LBPlayer.load(state.now.id);
          LBPlayer.play();
          LBPlayer.setVolume(volumePct);
        }
        state.starting = false;
      },
      onState: (code) => {
        if (code === LBPlayer.YT_STATE.PLAYING) {
          state.error = '';
        }
        if (code === LBPlayer.YT_STATE.ENDED) next();
      },
      onError: () => {
        // 101/150: the uploader disabled embedding. Ranking keeps several versions of the
        // same song next to each other, so the next row is usually a playable one.
        state.error = '';
        if (state.index < state.queue.length - 1) {
          state.index += 1;
          loadCurrent();
        } else {
          state.error = 'embed-blocked';
          state.starting = false;
        }
      },
    });
    return true;
  } catch {
    state.error = 'player-unavailable';
    return false;
  }
}

let volumePct = 80;

function current() {
  return state.queue[state.index] || null;
}

function loadCurrent() {
  const t = current();
  if (!t) return;
  state.now = t;
  state.tried.add(t.id);
  state.starting = true;
  LBPlayer.load(t.id);
}

function next() {
  if (state.index < state.queue.length - 1) {
    state.index += 1;
    loadCurrent();
  }
}

// ---------- the API Godot calls ----------

window.LBMusic = {
  /** Start a search. Returns "1" at once; poll() reports the result. */
  search(query) {
    const q = String(query || '').trim();
    state.results = [];
    state.error = '';
    if (!q) return '0';
    state.searching = true;
    LBSearch.searchVideos(q)
      .then((rows) => {
        const candidates = rows.map(LBOrig.toCandidate);
        const canonical = LBOrig.detectCanonicalArtist(candidates, q);
        state.results = LBOrig.rankCandidates(candidates, canonical, q);
      })
      .catch((err) => {
        state.results = [];
        state.error = String(err?.message || err || 'search failed');
      })
      .finally(() => {
        state.searching = false;
      });
    return '1';
  },

  /** { searching, error, results: [{id,title,artists,author,duration,official}] } */
  poll() {
    return JSON.stringify({
      searching: state.searching,
      error: state.error,
      results: state.results.map((t) => ({
        id: t.id,
        title: t.title,
        artists: t.artists || [],
        author: t.author || '',
        duration: t.duration || 0,
        official: !!t.official,
      })),
    });
  },

  /** Play result #index of the current list. Returns "" or an error code. */
  play(index) {
    const i = Number(index);
    if (!(i >= 0) || i >= state.results.length) return 'bad-index';
    state.queue = state.results.slice();
    state.index = i;
    const t = current();
    if (!t) return 'empty';
    state.now = t;
    state.starting = true;

    ensurePlayer().then((ok) => {
      if (!ok) {
        state.starting = false;
        return;
      }
      if (LBPlayer.isReady()) {
        LBPlayer.load(t.id);
        LBPlayer.play();
        LBPlayer.setVolume(volumePct);
        state.starting = false;
      }
      // Not ready yet: the player's onReady handler loads state.now and plays it.
    });
    return '';
  },

  /** "toggle" | "pause" | "resume" | "stop" | "next" */
  command(what) {
    switch (String(what)) {
      case 'toggle':
        LBPlayer.toggle();
        break;
      case 'pause':
        LBPlayer.pause();
        break;
      case 'resume':
        LBPlayer.play();
        break;
      case 'stop':
        LBPlayer.pause();
        LBPlayer.seek(0);
        break;
      case 'next':
        next();
        break;
      default:
        return 'unknown';
    }
    return '';
  },

  /** { ready, playing, starting, error, track, pos, dur } */
  status() {
    const yt = LBPlayer.state();
    return JSON.stringify({
      ready: LBPlayer.isReady(),
      playing: yt === LBPlayer.YT_STATE.PLAYING,
      starting: state.starting,
      error: state.error || '',
      track: state.now ? slim(state.now) : null,
      pos: Math.round((LBPlayer.isReady() ? LBPlayer.position() : 0) * 10) / 10,
      dur: Math.round((LBPlayer.isReady() ? LBPlayer.duration() : 0) * 10) / 10,
    });
  },

  volume(v) {
    const n = Math.max(0, Math.min(100, Number(v) || 0));
    volumePct = n;
    LBPlayer.setVolume(n);
    return String(n);
  },

  /** Toggle a track in the favorites list. Returns "1" when it is now a favorite. */
  favorite(trackJSON) {
    let t;
    try {
      t = JSON.parse(String(trackJSON));
    } catch {
      return '0';
    }
    if (!t || !t.id) return '0';
    const list = favorites();
    const at = list.findIndex((x) => x.id === t.id);
    if (at >= 0) {
      list.splice(at, 1);
      saveFavorites(list);
      return '0';
    }
    list.unshift(slim(t));
    saveFavorites(list);
    return '1';
  },

  isFavorite(id) {
    return favorites().some((t) => t.id === String(id)) ? '1' : '0';
  },
};