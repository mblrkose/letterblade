// Muzik Web — the page. No server: search goes straight to an Invidious instance, and audio
// comes from the official YouTube IFrame player. Favorites and history live in localStorage.


(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);

  // ---------- copy ----------
  const COPY = {
    tr: {
      placeholder: 'Şarkı veya sanatçı ara…',
      empty: 'Bir şarkı ara. Düşen kelimeler değil, yükselen notalar.',
      searching: 'Aranıyor…',
      noResults: 'Sonuç yok. Başka bir yazım dene.',
      error: 'Bir şey ters gitti. Bağlantıyı kontrol edip tekrar dene.',
      blocked: 'Bu kayıt gömülmeye izin vermiyor, sıradaki sürüme geçiliyor…',
      fallback: 'YouTube oynatıcı arayüzü açılmadı — doğrudan gömme kullanılıyor. Süre tahmini.',
      favorites: 'Favoriler',
      recent: 'Son Çalanlar',
      searchTab: 'Arama',
      favEmpty: 'Henüz favori yok. Kalbe dokun.',
      recentEmpty: 'Henüz bir şey çalınmadı.',
      results: (n) => `${n} sonuç`,
      clearRecent: 'Temizle',
      badge: {
        official: 'Orijinal', cover: 'Cover', live: 'Canlı', remix: 'Remix',
        altered: 'Hız Değişik', karaoke: 'Karaoke', unofficial: 'Resmî Değil', loop: 'Döngü',
      },
    },
    en: {
      placeholder: 'Search a song or artist…',
      empty: 'Search a song. Not falling words, rising notes.',
      searching: 'Searching…',
      noResults: 'No results. Try another spelling.',
      error: 'Something went wrong. Check the connection and try again.',
      blocked: 'This upload cannot be embedded — trying the next version…',
      fallback: 'The YouTube player API did not load — playing through the direct embed. Time is approximate.',
      favorites: 'Favorites',
      recent: 'Recently Played',
      searchTab: 'Search',
      favEmpty: 'No favorites yet. Tap the heart.',
      recentEmpty: 'Nothing played yet.',
      results: (n) => `${n} results`,
      clearRecent: 'Clear',
      badge: {
        official: 'Original', cover: 'Cover', live: 'Live', remix: 'Remix',
        altered: 'Sped/Slowed', karaoke: 'Karaoke', unofficial: 'Unofficial', loop: 'Loop',
      },
    },
  };

  const VISIBLE_FLAGS = new Set(['cover', 'live', 'remix', 'altered', 'karaoke', 'unofficial', 'loop']);

  // ---------- state ----------
  const state = {
    lang: localStorage.getItem('lb-music-lang') || 'tr',
    view: 'search',            // 'search' | 'favorites' | 'recent'
    results: [],               // Scored[] for the current query
    queue: [],                 // what next/prev walks through
    queueIndex: -1,
    now: null,                 // current tooltip track
    query: '',
    playable: null,            // track the player is loaded with
    blockedTried: new Set(),   // ids already skipped for this play request
    muted: false,
    lastVolume: 80,
    pollTimer: null,
  };

  // ---------- elements ----------
  const els = {
    search: $('#search'),
    list: $('#list'),
    status: $('#status'),
    tabs: $('#tabs'),
    tabSearch: $('#tab-search'),
    tabFavorites: $('#tab-favorites'),
    tabRecent: $('#tab-recent'),
    art: $('#art'),
    artFallback: $('#art-fallback'),
    nowTitle: $('#now-title'),
    nowArtist: $('#now-artist'),
    btnFav: $('#btn-fav'),
    progress: $('#progress'),
    tCur: $('#t-cur'),
    tDur: $('#t-dur'),
    btnPrev: $('#btn-prev'),
    btnPlay: $('#btn-play'),
    btnNext: $('#btn-next'),
    btnMute: $('#btn-mute'),
    volume: $('#volume'),
    btnLang: $('#btn-lang'),
    btnFavs: $('#btn-favs'),
    btnRecent: $('#btn-recent'),
    notice: $('#notice'),
    host: $('#player-host'),
  };

  const t = (key) => COPY[state.lang][key] ?? key;
  const badgeLabel = (flag) => COPY[state.lang].badge[flag] ?? flag;

  // ---------- helpers ----------
  function fmtTime(s) {
    if (!Number.isFinite(s) || s < 0) s = 0;
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${String(sec).padStart(2, '0')}`;
  }

  function setStatus(msg, kind = '') {
    els.status.textContent = msg || '';
    els.status.className = 'status' + (kind ? ' ' + kind : '');
  }

  function showNotice(msg) {
    if (!msg) {
      els.notice.hidden = true;
      return;
    }
    els.notice.textContent = msg;
    els.notice.hidden = false;
  }

  function visibleFlag(track) {
    if (track.official) return 'official';
    return (track.flags ?? []).find((f) => VISIBLE_FLAGS.has(f)) ?? null;
  }

  /** Drop a leading "Artist - " when it repeats the row's own artist. */
  function displayTitle(track) {
    const names = [...(track.artists ?? []), track.canonicalArtist].filter(Boolean).map((s) => s.toLowerCase());
    const i = track.title.indexOf(' - ');
    if (i > 0 && i <= 40) {
      const prefix = track.title.slice(0, i).toLowerCase().trim();
      if (names.some((n) => n === prefix || n.includes(prefix) || prefix.includes(n))) {
        return track.title.slice(i + 3);
      }
    }
    return track.title;
  }

  function artistLine(track) {
    return (track.artists?.length ? track.artists.join(', ') : track.author) || '';
  }

  // ---------- rendering ----------
  function renderList(items, kind) {
    els.list.innerHTML = '';
    if (!items.length) {
      const div = document.createElement('div');
      div.className = 'empty';
      const big = document.createElement('span');
      big.className = 'big';
      big.textContent = kind === 'favorites' ? '♥' : kind === 'recent' ? '↻' : '⚔';
      const msg = document.createElement('span');
      msg.textContent = kind === 'favorites' ? t('favEmpty') : kind === 'recent' ? t('recentEmpty') : t('noResults');
      div.append(big, msg);
      els.list.appendChild(div);
      return;
    }

    items.forEach((track, index) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'row' + (track.id === state.now?.id ? ' playing' : '');
      row.dataset.index = String(index);
      row.dataset.id = track.id;

      const thumb = document.createElement('img');
      thumb.className = 'rk-thumb';
      thumb.loading = 'lazy';
      thumb.alt = '';
      thumb.width = 112;
      thumb.height = 63;
      thumb.src = `https://i.ytimg.com/vi/${track.id}/mqdefault.jpg`;
      thumb.addEventListener('error', () => {
        thumb.classList.add('missing');
        thumb.removeAttribute('src');
      });

      const body = document.createElement('div');
      body.className = 'rk-body';
      const title = document.createElement('div');
      title.className = 'rk-title';
      title.textContent = displayTitle(track);
      const artist = document.createElement('div');
      artist.className = 'rk-artist';
      artist.textContent = artistLine(track);
      body.append(title, artist);

      const right = document.createElement('div');
      right.className = 'rk-right';
      const flag = visibleFlag(track);
      if (flag) {
        const badge = document.createElement('span');
        badge.className = 'badge' + (flag === 'official' ? ' good' : '');
        badge.textContent = badgeLabel(flag);
        right.appendChild(badge);
      }
      const dur = document.createElement('span');
      dur.className = 'rk-dur';
      dur.textContent = track.duration ? fmtTime(track.duration) : '';
      right.appendChild(dur);

      const play = document.createElement('span');
      play.className = 'rk-play';
      play.textContent = track.id === state.now?.id && state.now && isPlaying() ? '❚❚' : '▶';
      right.appendChild(play);

      row.append(thumb, body, right);
      row.addEventListener('click', () => playAt(index));
      els.list.appendChild(row);
    });
  }

  function setPlayingRow(id) {
    for (const row of els.list.querySelectorAll('.row')) {
      row.classList.toggle('playing', row.dataset.id === id);
      const icon = row.querySelector('.rk-play');
      if (icon) icon.textContent = row.dataset.id === id && isPlaying() ? '❚❚' : '▶';
    }
  }

  function refreshTabs() {
    els.tabs.hidden = false;
    for (const tab of els.tabs.querySelectorAll('.tab')) {
      tab.hidden = false;
      tab.classList.toggle('active', tab.dataset.view === state.view);
    }
  }

  function renderNow(track) {
    const has = !!track;
    els.nowTitle.textContent = has ? displayTitle(track) : '—';
    els.nowArtist.textContent = has ? artistLine(track) : '';
    if (has && track.thumbnail) {
      els.art.src = track.thumbnail;
      els.art.classList.add('on');
    } else {
      els.art.removeAttribute('src');
      els.art.classList.remove('on');
    }
    els.btnFav.textContent = has && LBStore.isFavorite(track.id) ? '♥' : '♡';
    els.btnFav.classList.toggle('on', has && LBStore.isFavorite(track.id));
    document.title = has ? `${displayTitle(track)} · MUSIC` : 'LETTERBLADE · MUSIC';
  }

  function setPlayIcon(playing) {
    els.btnPlay.textContent = playing ? '❚❚' : '▶';
    els.btnPlay.classList.toggle('on', playing);
    setPlayingRow(state.now?.id);
  }

  // ---------- searching ----------
  let searchSeq = 0;

  async function doSearch(query) {
    const q = String(query || '').trim();
    state.query = q;
    state.view = 'search';
    refreshTabs();
    if (!q) {
      setStatus('');
      return;
    }
    const seq = ++searchSeq;
    setStatus(t('searching'), 'busy');
    els.list.innerHTML = '';
    try {
      const raw = await LBSearch.searchVideos(q);
      if (seq !== searchSeq) return; // a newer search won
      if (!raw.length) {
        state.results = [];
        setStatus('');
        renderList([], 'search');
        return;
      }
      const candidates = raw.map(LBOrig.toCandidate);
      const canonical = LBOrig.detectCanonicalArtist(candidates, q);
      state.results = LBOrig.rankCandidates(candidates, canonical, q);
      setStatus(t('results')(state.results.length));
      renderList(state.results, 'search');
    } catch (err) {
      if (seq !== searchSeq) return;
      state.results = [];
      setStatus(t('error'), 'error');
      els.list.innerHTML = '';
      // One detail in the console is enough; the page says the rest in words.
      console.warn('[music] search failed:', err?.message || err);
    }
  }

  // ---------- playback ----------
  function currentQueueTrack() {
    return state.queue[state.queueIndex] || null;
  }

  function isPlaying() {
    if (LBPlayer.usingFallback()) return LBPlayer.isPlayingFallback();
    return LBPlayer.state() === LBPlayer.YT_STATE.PLAYING;
  }

  /**
   * Play the item at index in the visible list. The list it was clicked from becomes the queue,
   * and if the player cannot embed that upload, the next result is tried — that fallback is the
   * whole point of ranking several versions of the same song.
   */
  async function playAt(index) {
    const list = state.view === 'search' ? state.results
      : state.view === 'favorites' ? LBStore.favorites()
      : LBStore.recent();
    if (!list[index]) return;
    // Start a fresh request: remember the list as the queue, but start trying at index.
    state.queue = list.slice();
    state.queueIndex = index;
    state.blockedTried = new Set();
    await loadCurrent({ autoplay: true });
  }

  async function loadCurrent({ autoplay = true } = {}) {
    const track = currentQueueTrack();
    if (!track) return;

    // The very first play creates the player; later plays reuse it.
    if (!LBPlayer.isReady()) {
      try {
        await LBPlayer.createPlayer(els.host, {
          onReady: () => {
            // Once the API is up, load whatever the queue currently points at. The very first
            // play is a user click, so this call is still allowed to start audio.
            if (state.now) {
              LBPlayer.load(state.now.id);
              LBPlayer.play();
              LBPlayer.setVolume(state.muted ? 0 : Number(els.volume.value));
            }
          },
          onState: onPlayerState,
          onError: onPlayerError,
        });
      } catch (err) {
        setStatus(t('error'), 'error');
        console.warn('[music] player unavailable:', err?.message || err);
        return;
      }
    }

    state.now = track;
    state.blockedTried.add(track.id);
    renderNow(track);
    showNotice('');
    setStatus('');

    if (LBPlayer.usingFallback()) {
      // The API never came up: every track goes straight into the embed and the page drives
      // it over postMessage instead. The notice stays up because the clock is approximate.
      LBPlayer.fallbackLoad(track.id, { autoplay });
      showNotice(t('fallback'));
    } else {
      LBPlayer.load(track.id);
      if (autoplay) LBPlayer.play();
      LBPlayer.setVolume(state.muted ? 0 : Number(els.volume.value));
    }
    setPlayIcon(autoplay);
    startPolling();
    LBStore.addRecent(track);
    watchStartup(track.id);
    refreshTabs();
  }

  function onPlayerState(code) {
    if (code === LBPlayer.YT_STATE.PLAYING) {
      setPlayIcon(true);
      // A real PLAYING state means the API path is the one running, so any earlier fallback
      // notice is stale and goes away.
      showNotice('');
    } else if (code === LBPlayer.YT_STATE.PAUSED) {
      setPlayIcon(false);
    } else if (code === LBPlayer.YT_STATE.ENDED) {
      setPlayIcon(false);
      next(true);
    }
    if (code === LBPlayer.YT_STATE.PLAYING) setPlayingRow(state.now?.id ?? null);
    updateProgress();
    startPolling();
  }

  function onPlayerError(reason) {
    // 101/150: the uploader disallowed embedding. 100/5: gone or broken. Either way, move on
    // to the next version of the same song, which ranking usually already placed nearby.
    console.warn('[music] player error:', reason);
    if (state.queueIndex < state.queue.length - 1) {
      showNotice(t('blocked'));
      state.queueIndex += 1;
      // Skip anything already tried in this request so a bad cluster cannot loop.
      while (state.queue[state.queueIndex] && state.blockedTried.has(state.queue[state.queueIndex].id)) {
        if (state.queueIndex >= state.queue.length - 1) break;
        state.queueIndex += 1;
      }
      loadCurrent({ autoplay: true });
    } else {
      setPlayIcon(false);
      showNotice(t('blocked'));
    }
  }

  function next(auto = false) {
    if (!state.queue.length) return;
    if (state.queueIndex < state.queue.length - 1) {
      state.queueIndex += 1;
      state.blockedTried = new Set();
      loadCurrent({ autoplay: true });
    } else if (auto) {
      setPlayIcon(false); // end of the queue, nothing more to play
    }
  }

  function prev() {
    if (!state.queue.length) return;
    // A short hop back restarts the song instead of leaving it (the usual player behaviour).
    if (LBPlayer.position() > 3) {
      LBPlayer.seek(0);
      return;
    }
    if (state.queueIndex > 0) {
      state.queueIndex -= 1;
      state.blockedTried = new Set();
      loadCurrent({ autoplay: true });
    } else {
      LBPlayer.seek(0);
    }
  }

  /**
   * If the IFrame API has not reported readiness a few seconds after a play request, switch
   * to the plain-embed path so audio still starts. One retry, not a loop: a page that quietly
   * swaps sources forever would be worse than one that says it could not play.
   */
  function watchStartup(videoId) {
    clearTimeout(watchStartup.timer);
    // On a file:// page the player runs in the relay iframe, and the fallback path (a bare
    // YouTube embed) is exactly what YouTube refuses there with error-153. Wait longer, and
    // let the relay report its own errors instead of hot-swapping the source.
    const fromDisk = location.protocol === 'file:';
    watchStartup.timer = setTimeout(() => {
      if (LBPlayer.isReady() || LBPlayer.usingFallback() || state.now?.id !== videoId) return;
      if (fromDisk) return;
      if (LBPlayer.fallbackLoad(videoId)) {
        console.warn('[music] player API did not report ready; using direct embed');
        showNotice(t('fallback'));
      }
    }, fromDisk ? 20000 : 6000);
  }

  // ---------- progress ----------
  function startPolling() {
    if (state.pollTimer) return;
    // The fallback clock advances on its own, so it needs a repaint every tick just as much
    // as the API path does.
    state.pollTimer = setInterval(() => {
      if (!LBPlayer.isReady() && !LBPlayer.usingFallback()) return;
      updateProgress();
    }, 500);
  }

  function updateProgress() {
    // In fallback the embed cannot be asked for its clock, so the track's known length from
    // search is the denominator and the page's own counter is the numerator.
    const fb = LBPlayer.usingFallback();
    const dur = fb ? (state.now?.duration || 0) : LBPlayer.duration();
    const pos = fb ? LBPlayer.fallbackPosition() : LBPlayer.position();
    els.tDur.textContent = fmtTime(dur);
    if (document.activeElement !== els.progress) {
      els.progress.value = dur > 0 ? String(Math.round((pos / dur) * 1000)) : '0';
    }
    els.tCur.textContent = fmtTime(pos);
  }

  // ---------- views ----------
  function showView(view) {
    state.view = view;
    refreshTabs();
    if (view === 'search') {
      if (state.query && state.results.length) {
        renderList(state.results, 'search');
        setStatus(t('results')(state.results.length));
      } else {
        renderList([], 'search');
      }
      return;
    }
    setStatus('');
    if (view === 'favorites') renderList(LBStore.favorites(), 'favorites');
    else renderList(LBStore.recent(), 'recent');
  }

  // ---------- language ----------
  function applyLanguage() {
    els.search.placeholder = t('placeholder');
    els.btnLang.textContent = state.lang.toUpperCase();
    els.tabSearch.textContent = t('searchTab');
    els.tabFavorites.textContent = t('favorites');
    els.tabRecent.textContent = t('recent');
    document.documentElement.lang = state.lang;
    if (state.view === 'search') {
      if (state.query && state.results.length) {
        setStatus(t('results')(state.results.length));
        renderList(state.results, 'search');
      } else {
        setStatus('');
        renderList([], 'search');
      }
    } else if (!els.list.children.length || els.list.querySelector('.empty')) {
      showView(state.view);
    } else {
      showView(state.view);
    }
    renderNow(state.now);
  }

  // ---------- events ----------
  function wire() {
    els.search.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') doSearch(els.search.value);
    });
    $('#btn-search').addEventListener('click', () => doSearch(els.search.value));

    els.tabs.addEventListener('click', (e) => {
      const tab = e.target.closest('.tab');
      if (tab) showView(tab.dataset.view);
    });

    els.btnFavs.addEventListener('click', () => showView('favorites'));
    els.btnRecent.addEventListener('click', () => showView('recent'));

    els.btnPlay.addEventListener('click', () => {
      if (!state.now) {
        // Nothing loaded yet: play the top result if there is one.
        if (state.results.length) playAt(0);
        return;
      }
      LBPlayer.toggle();
    });
    els.btnNext.addEventListener('click', () => next());
    els.btnPrev.addEventListener('click', prev);

    els.btnFav.addEventListener('click', () => {
      if (!state.now) return;
      const on = LBStore.toggleFavorite(state.now);
      els.btnFav.textContent = on ? '♥' : '♡';
      els.btnFav.classList.toggle('on', on);
      if (state.view === 'favorites') renderList(LBStore.favorites(), 'favorites');
    });

    els.progress.addEventListener('input', () => {
      const dur = LBPlayer.duration();
      if (dur > 0) {
        const target = (Number(els.progress.value) / 1000) * dur;
        els.tCur.textContent = fmtTime(target);
      }
    });
    els.progress.addEventListener('change', () => {
      const dur = LBPlayer.duration();
      if (dur > 0) LBPlayer.seek((Number(els.progress.value) / 1000) * dur);
    });

    els.volume.addEventListener('input', () => {
      const v = Number(els.volume.value);
      if (v > 0 && state.muted) {
        state.muted = false;
        els.btnMute.classList.remove('muted');
      }
      LBPlayer.setVolume(v);
      if (v > 0) state.lastVolume = v;
    });
    els.btnMute.addEventListener('click', () => {
      state.muted = !state.muted;
      LBPlayer.mute(state.muted);
      els.btnMute.classList.toggle('muted', state.muted);
    });

    els.btnLang.addEventListener('click', () => {
      state.lang = state.lang === 'tr' ? 'en' : 'tr';
      localStorage.setItem('lb-music-lang', state.lang);
      applyLanguage();
    });

    els.art.addEventListener('error', () => els.art.classList.remove('on'));

    // Space toggles play anywhere outside a text field — the keys players expect.
    document.addEventListener('keydown', (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.code === 'Space') {
        e.preventDefault();
        LBPlayer.toggle();
      } else if (e.key === 'ArrowRight' && e.shiftKey) next();
      else if (e.key === 'ArrowLeft' && e.shiftKey) prev();
    });
  }

  // ---------- boot ----------
  function boot() {
    wire();
    // The "← OYUN" link only makes sense when the player is served from the game site
    // under /music/; on the standalone music site or from disk it would point at itself.
    const back = document.querySelector('.back');
    if (back && !/\/music\/?$/.test(location.pathname)) back.hidden = true;
    els.volume.value = String(state.lastVolume);
    applyLanguage();
    refreshTabs();
    renderNow(null);
    setStatus('');
    els.search.focus({ preventScroll: true });

    // Warm the player up on the first user gesture rather than at load, so the browser
    // counts the later play as coming from a click.
    const warm = () => {
      document.removeEventListener('pointerdown', warm);
      LBPlayer.loadApi().catch(() => {});
    };
    document.addEventListener('pointerdown', warm, { once: true });

    // First open: show what was played last, so the page is never a dead end.
    const history = LBStore.recent();
    if (history.length) {
      state.results = history;
      // Not "recent" as a view: this is the search column on first open, and the tabs stay on
      // "Arama". Clicking any row still plays it, the queue is the list that was clicked.
      state.view = 'search';
      renderList(history, 'recent');
    }
  }

  document.addEventListener('DOMContentLoaded', boot);

  // Small diagnostic surface: useful from the browser console, harmless in production.
  window.__lbMusic = { state, Player: LBPlayer, Store: LBStore };
})();