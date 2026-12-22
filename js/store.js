// Classic script (no ES module): file:// pages block module scripts, so every file here
// attaches its API to window.LBStore and the page loads it with a plain <script> tag.
(function () {
'use strict';
// Local-only library state: favorites and recently played, in localStorage.
// No account, no server, no sync — this player is a page, and the page remembers what you
// asked it to remember on this device.

const FAV_KEY = 'lb-music-favorites';
const RECENT_KEY = 'lb-music-recent';
const RECENT_MAX = 50;

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode or a full quota: the player keeps working, it just forgets.
  }
}

/** Minimal shape kept per track, so a stale row cannot break the UI.
 * Thumbnail is rebuilt from the id: the address of a thumbnail is not worth storing, and
 * entries saved by an older build carry an instance URL that no longer serves an image. */
function slim(track) {
  return {
    id: track.id,
    title: track.title,
    artists: track.artists || [],
    author: track.author || '',
    duration: track.duration || 0,
    thumbnail: `https://i.ytimg.com/vi/${track.id}/mqdefault.jpg`,
  };
}

function favorites() {
  return read(FAV_KEY, []);
}

function isFavorite(id) {
  return favorites().some((t) => t.id === id);
}

/** Returns true when the track ended up favorited. */
function toggleFavorite(track) {
  const list = favorites();
  const at = list.findIndex((t) => t.id === track.id);
  if (at >= 0) {
    write(FAV_KEY, list.filter((t) => t.id !== track.id));
    return false;
  }
  write(FAV_KEY, [slim(track), ...list]);
  return true;
}

function recent() {
  return read(RECENT_KEY, []);
}

function addRecent(track) {
  const list = recent().filter((t) => t.id !== track.id);
  list.unshift(slim(track));
  write(RECENT_KEY, list.slice(0, RECENT_MAX));
}

function clearRecent() {
  write(RECENT_KEY, []);
}
window.LBStore = { favorites, isFavorite, toggleFavorite, recent, addRecent, clearRecent };
})();
