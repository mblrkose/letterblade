// Classic script (no ES module): file:// pages block module scripts, so every file here
// attaches its API to window.LBPlayer and the page loads it with a plain <script> tag.
(function () {
'use strict';
// Playback: the official YouTube IFrame Player API, running entirely in the page.
//
// Why not an <audio> element fed from a proxy: there is no server here, and YouTube's signed
// stream URLs neither allow CORS nor stay valid long enough for a browser to use directly.
// The IFrame player is the one path YouTube supports from a plain web page, and it is not
// subject to the anonymous-"confirm you're not a bot" wall that blocks server-side extraction
// (the reason some well-known tracks stopped playing on the old local build).
//
// Not every video can be embedded, though. When the player reports 101/150 (embedding
// disabled), 100 (removed) or 5 (HTML5 error), the app gets onError() and moves to the next
// ranked result for the same song instead of dying silently.
//
// Opened from disk (file://) YouTube refuses the embed with error-153 because the page has
// no HTTP origin. In that one case the player runs on the hosted relay page
// (served from the game site at /music/relay.html) inside this page's iframe, and commands
// and state travel over postMessage. Served over http(s) the relay is not used.

const RELAY_URL = 'https://letterblade.netlify.app/music/relay.html';

let apiPromise = null;
let player = null;
let ready = false;
let relay = null; // { frame, ready, state, pos, dur, pendingLoad, pendingPlay, pendingVolume }
const handlers = {
  onState: () => {},
  onProgress: () => {},
  onError: () => {},
  onReady: () => {},
};

/** Load the IFrame API once and resolve when it is usable. */
function loadApi() {
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('YouTube player timed out')), 15000);
    // The API calls this global by name; it must exist before the script runs.
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timeout);
      resolve(window.YT);
    };
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    tag.async = true;
    tag.onerror = () => {
      clearTimeout(timeout);
      reject(new Error('YouTube player failed to load'));
    };
    document.head.appendChild(tag);
  });
  return apiPromise;
}

const ERROR_TEXT = {
  2: 'bad-request',
  5: 'html5-error',
  100: 'removed',
  101: 'embed-blocked',
  150: 'embed-blocked',
};

/** Create the player (once) in the given mount element. */
async function createPlayer(mountEl, callbacks = {}) {
  Object.assign(handlers, callbacks);
  // Opened from disk (file://) there is no HTTP origin for YouTube to trust: the embed
  // answers error-153 ("embedding refused"). Run the player on the hosted relay page
  // instead and drive it over postMessage.
  if (location.protocol === 'file:') return createRelay(mountEl);
  const YT = await loadApi();
  if (player) return player;

  const host = document.createElement('div');
  host.id = 'yt-host';
  mountEl.innerHTML = '';
  mountEl.appendChild(host);

  player = new YT.Player(host, {
    width: '100%',
    height: '100%',
    playerVars: {
      autoplay: 0,
      controls: 0,       // the app draws its own transport
      disablekb: 1,
      modestbranding: 1,
      rel: 0,
      playsinline: 1,
      iv_load_policy: 3,
      fs: 0,
    },
    events: {
      onReady: () => {
        ready = true;
        handlers.onReady();
      },
      onStateChange: (e) => handlers.onState(e.data),
      onError: (e) => handlers.onError(ERROR_TEXT[e.data] || `error-${e.data}`, e.data),
    },
  });
  return player;
}

// -------- relay mode (file:// pages) --------

function relaySend(msg) {
  if (!relay || !relay.frame || !relay.frame.contentWindow) return false;
  try {
    relay.frame.contentWindow.postMessage(JSON.stringify(Object.assign({ type: 'lb-relay' }, msg)), '*');
    return true;
  } catch {
    return false;
  }
}

function createRelay(mountEl) {
  if (relay) return relay;
  const frame = document.createElement('iframe');
  frame.id = 'yt-host';
  frame.src = RELAY_URL;
  frame.allow = 'autoplay; encrypted-media';
  frame.title = 'YouTube music player';
  frame.style.cssText = 'width:100%;height:100%;border:0';
  mountEl.innerHTML = '';
  mountEl.appendChild(frame);

  relay = { frame, ready: false, state: -1, pos: 0, dur: 0, pendingLoad: null, pendingPlay: false, pendingVolume: null };

  window.addEventListener('message', (ev) => {
    if (ev.source !== frame.contentWindow) return;
    let d = ev.data;
    if (typeof d === 'string') {
      try { d = JSON.parse(d); } catch { return; }
    }
    if (!d || d.type !== 'lb-relay') return;
    if (d.event === 'ready') {
      relay.ready = true;
      if (relay.pendingLoad) { relaySend({ cmd: 'load', id: relay.pendingLoad }); relay.pendingLoad = null; }
      if (relay.pendingPlay) { relaySend({ cmd: 'play' }); relay.pendingPlay = false; }
      if (relay.pendingVolume !== null) { relaySend({ cmd: 'volume', v: relay.pendingVolume }); relay.pendingVolume = null; }
      handlers.onReady();
    } else if (d.event === 'state') {
      relay.state = Number(d.state);
      handlers.onState(relay.state);
    } else if (d.event === 'info') {
      relay.pos = Number(d.pos) || 0;
      relay.dur = Number(d.dur) || 0;
      if (typeof d.state === 'number') relay.state = d.state;
      handlers.onProgress();
    } else if (d.event === 'error') {
      handlers.onError(ERROR_TEXT[d.code] || d.reason || `error-${d.code}`, Number(d.code) || 0);
    }
  });
  return relay;
}

function isReady() {
  if (relay) return relay.ready;
  return ready && !!player;
}

/**
 * Load a video without the IFrame API: point the iframe straight at the embed URL.
 *
 * The API path needs onReady, and if that never fires (a privacy extension intercepting the
 * widget script, a network that stalls one request) `load()` would silently do nothing and
 * the page would look broken. This path needs nothing but the iframe, so play still works;
 * what is lost is position reporting and error events, which the UI degrades to gracefully.
 */
let fellBack = false;

function fallbackLoad(videoId, { autoplay = true } = {}) {
  const frame = document.querySelector('#yt-host');
  if (!frame || frame.tagName !== 'IFRAME') return false;
  fellBack = true;
  resetClock();
  // enablejsapi=1 keeps the postMessage command channel open, so the page's own transport
  // still drives the embed even though the widget script never announced itself.
  const params = new URLSearchParams({
    autoplay: autoplay ? '1' : '0',
    controls: '0',
    disablekb: '1',
    modestbranding: '1',
    rel: '0',
    playsinline: '1',
    iv_load_policy: '3',
    fs: '0',
    enablejsapi: '1',
    origin: location.origin,
  });
  frame.src = `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?${params}`;
  if (autoplay) play();
  return true;
}

/** Send one command over the embed's postMessage channel. */
function command(func, args = '') {
  const frame = document.querySelector('#yt-host');
  if (!frame || !frame.contentWindow) return false;
  try {
    frame.contentWindow.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
    return true;
  } catch {
    return false;
  }
}

function usingFallback() {
  return fellBack;
}

/** Replace what is loaded with a new video. Before onReady the request is deliberately
 * dropped: the app's startup watchdog decides whether to fall back to a plain embed. */
function load(videoId) {
  if (relay) {
    if (relay.ready) relaySend({ cmd: 'load', id: videoId });
    else relay.pendingLoad = videoId;
    return;
  }
  if (!player || !ready) return;
  player.loadVideoById(videoId);
}

// Fallback playback clock: without the API the page cannot ask the embed where it is, so it
// counts from the last known point while the user watches. Good enough for a progress bar;
// the truth is still in the audio.
const clock = { playing: false, anchor: 0, at: 0 };

function anchorNow(position = 0) {
  clock.anchor = position;
  clock.at = performance.now();
}

function clockPosition() {
  if (!clock.playing) return clock.anchor;
  return clock.anchor + (performance.now() - clock.at) / 1000;
}

function play() {
  if (relay) {
    // Browsers only allow sound to start from a user gesture. The relay iframe is cross-origin,
    // so a click on this page does not count as a gesture inside it. If audio is blocked the
    // relay still gets the command and the track shows as loaded; the user's Play press is
    // forwarded again from inside the relay's own frame only if we route the click there —
    // we do: the relay frame is in the page, so pointer events on it are real gestures there.
    if (relay.ready) relaySend({ cmd: 'play' });
    else relay.pendingPlay = true;
    return;
  }
  if (ready) {
    player.playVideo();
    return;
  }
  anchorNow(clockPosition());
  clock.playing = true;
  command('playVideo');
}

function pause() {
  if (relay) {
    relay.pendingPlay = false;
    relaySend({ cmd: 'pause' });
    return;
  }
  if (ready) {
    player.pauseVideo();
    return;
  }
  anchorNow(clockPosition());
  clock.playing = false;
  command('pauseVideo');
}

function toggle() {
  if (relay) {
    relaySend({ cmd: 'toggle' });
    return;
  }
  if (ready) {
    // state(), not player.getPlayerState(): on github.io the raw state channel can stay at
    // -1 while audio plays, and reading it here turned every pause click into another play.
    if (state() === YT_STATE.PLAYING) player.pauseVideo();
    else player.playVideo();
    return;
  }
  if (clock.playing) pause();
  else play();
}

function seek(seconds) {
  if (relay) {
    relaySend({ cmd: 'seek', s: seconds });
    return;
  }
  if (ready) {
    player.seekTo(seconds, true);
    return;
  }
  anchorNow(seconds);
  if (clock.playing) clock.at = performance.now();
  command('seekTo', [seconds, true]);
}

function setVolume(percent) {
  if (relay) {
    if (relay.ready) relaySend({ cmd: 'volume', v: percent });
    else relay.pendingVolume = percent;
    return;
  }
  if (ready) player.setVolume(percent);
  else command('setVolume', [percent]);
}

function mute(on) {
  if (relay) {
    relaySend({ cmd: 'mute', on: !!on });
    return;
  }
  if (ready) {
    if (on) player.mute();
    else player.unMute();
    return;
  }
  command(on ? 'mute' : 'unMute');
}

/** True while the fallback clock believes audio is running. */
function isPlayingFallback() {
  return clock.playing;
}

/** Reset the fallback clock for a fresh track. */
function resetClock() {
  clock.playing = false;
  anchorNow(0);
}

function fallbackPosition() {
  return clockPosition();
}

function duration() {
  if (relay) return relay.dur;
  return ready ? player.getDuration() || 0 : 0;
}

function position() {
  if (relay) return relay.pos;
  return ready ? player.getCurrentTime() || 0 : 0;
}

// On github.io the YouTube embed's postMessage state channel is unreliable: after a track is
// loaded it keeps reporting playerState -1 while currentTime advances and the audio plays.
// The audio clock is the ground truth: a moving position means playing, a still one paused.
// The probe samples the clock at most every 250 ms and HOLDS its last verdict in between —
// the pause-menu panel polls every 150 ms, and re-baselining on each call would leave the
// verdict permanently at -1. A seek jumps far more than real time and is ignored.
const probe = { at: 0, pos: 0, last: -1, decided: false };

function state() {
  if (relay) return relay.state;
  if (!ready) return -1;
  const s = player.getPlayerState();
  if (s !== -1) {
    probe.at = 0;
    probe.decided = false;
    return s;
  }
  const pos = player.getCurrentTime() || 0;
  const now = performance.now();
  if (!probe.at) {
    probe.at = now;
    probe.pos = pos;
    return probe.decided ? probe.last : s;
  }
  const dt = now - probe.at;
  if (dt < 250) return probe.decided ? probe.last : s;
  const moved = pos - probe.pos;
  probe.at = now;
  probe.pos = pos;
  if (moved > 0.05 && moved < dt / 1000 + 1.5) {
    probe.last = YT_STATE.PLAYING;
    probe.decided = true;
  } else if (Math.abs(moved) < 0.05) {
    probe.last = YT_STATE.PAUSED;
    probe.decided = true;
  }
  return probe.decided ? probe.last : s;
}

// YouTube's state numbers, named so the UI does not sprinkle magic numbers around.
const YT_STATE = { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };

function destroy() {
  if (player && player.destroy) player.destroy();
  player = null;
  ready = false;
}

window.LBPlayer = { loadApi, createPlayer, isReady, fallbackLoad, usingFallback, load, play, pause, toggle, seek, setVolume, mute, isPlayingFallback, resetClock, fallbackPosition, duration, position, state, YT_STATE, destroy };
})();