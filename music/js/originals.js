// Classic script (no ES module): file:// pages block module scripts, so every file here
// attaches its API to window.LBOrig and the page loads it with a plain <script> tag.
(function () {
'use strict';
// Original-vs-cover ranking, ported from muzik-calar/server/originals.ts.
// Pure functions, no network: the search layer hands in raw rows, this decides what is the
// real recording and in what order the list should appear.
//
// Two signals settle it on YouTube: the auto-generated "<Artist> - Topic" channel (official
// audio) and whether the row title actually matches what was searched. A cover artist's own
// Topic channel must not win, and a different song by the right artist must not beat the song
// named in the query.

const MATCH_BAND = 0.12;

const STOP = new Set([
  'the', 'a', 'an', 'and', 'of', 'in', 'on', 'to', 'feat', 'ft', 'with', 'official', 'video',
  'audio', 'music', 'lyrics', 'lyric', 'vevo', 'remaster', 'remastered',
]);

function norm(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ı/g, 'i')
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokens(s) {
  return norm(s).split(' ').filter((w) => w && !STOP.has(w));
}

/** The song part of an "Artist - Song" title, so a co-artist's name can't satisfy the query.
 * Also handles the mirrored form YouTube uses for artist-owned channels:
 * "Song (Official Video) - Artist". `canonical` tells which side is the artist. */
function songTitle(title, canonical = '', query = '') {
  const s = String(title);
  const i = s.indexOf(' - ');
  if (i <= 0) return s;
  const left = s.slice(0, i).trim();
  const right = s.slice(i + 3).trim();
  const nc = norm(canonical);
  const isArtistSide = (part) => {
    const np = norm(part);
    if (nc) return np.includes(nc) || nc.includes(np) || sameArtist([part], canonical);
    // No canonical yet: the artist side is the one with no query words in it.
    return tokens(query).length > 0 && !tokens(part).some((w) => tokens(query).includes(w));
  };
  if (isArtistSide(right) && !isArtistSide(left)) return left;
  return right;
}

/**
 * Drop the featuring clause. "Get Lucky (Official Audio) ft. Pharrell Williams, Nile Rodgers"
 * and "Get Lucky (Feat. Pharrell Williams)" are the same song; without this the credited
 * collaborators read as extra words and push the official upload below a re-upload.
 */
function withoutFeaturing(title) {
  return String(title)
    .replace(/\s*[\(\[]?\s*\b(?:ft|feat|featuring)\b\.?\s[^\)\]]*/gi, ' ')
    .replace(/\s*[\(\[]\s*(?:official\s*(?:audio|video|music\s*video|lyric\s*video)|lyrics?|audio|video|visualizer|hd|hq|4k)\s*[\)\]]/gi, ' ');
}

/** Fraction of the query's meaningful words that appear in the title. */
function titleMatch(title, query, canonical = '') {
  const q = tokens(query);
  if (q.length === 0) return 0;
  const t = new Set(tokens(songTitle(title, canonical, query)));
  let hit = 0;
  for (const w of q) if (t.has(w)) hit++;
  return hit / q.length;
}

/**
 * Title match that also notices extra words: "Gidiyorum" and "Gidiyorum Bu Şehirden" share
 * every query word, but the second is a different song. Each meaningful word the title adds
 * beyond the query costs a little, so the exact song sorts above the one that merely contains it.
 */
function matchQuality(title, query, canonical = '') {
  const base = titleMatch(title, query, canonical);
  const q = new Set(tokens(query));
  const extra = tokens(withoutFeaturing(songTitle(title, canonical, query))).filter((w) => !q.has(w)).length;
  return base - Math.min(extra * 0.12, 0.36);
}

function sameArtist(artists, canonical) {
  if (!canonical) return false;
  const nc = norm(canonical);
  const ncs = nc.replace(/\s+/g, '');
  return artists.some((a) => {
    const na = norm(a);
    if (!na || !nc) return false;
    if (na === nc || na.includes(nc) || nc.includes(na)) return true;
    // YouTube channels often drop the space in the artist's name ("ImagineDragons",
    // "TheWeekndVEVO"); compare with spaces removed as a last resort.
    const nas = na.replace(/\s+/g, '');
    return ncs.length >= 5 && (nas === ncs || nas.includes(ncs) || ncs.includes(nas));
  });
}

const BAD_TITLE = [
  { re: /\b(cover|covered|kapak|tribute)\b/i, flag: 'cover' },
  { re: /made popular by|in the style of|originally performed by/i, flag: 'cover' },
  { re: /\blive\b|\bcanl[ıi]\b|\bconcert\b|\bkonser\b|\bunplugged\b|\bsahne\b/i, flag: 'live' },
  { re: /\b(remix|remixed|mashup|medley|bootleg)\b/i, flag: 'remix' },
  { re: /\b(sped\s*up|speed\s*up|slowed|reverb|nightcore|8d|bass\s*boost)\b/i, flag: 'altered' },
  { re: /\b(karaoke|instrumental|enstr[üu]mental|backing\s*track|minus\s*one|playback)\b/i, flag: 'karaoke' },
  { re: /\b(parody|fan\s*made|ai\s*cover|made\s*with\s*ai)\b/i, flag: 'unofficial' },
  { re: /lyrics?\s*on\s*screen|\b1\s*hour\b/i, flag: 'loop' },
];

const BAD_AUTHOR = [
  { re: /\b(karaoke|instrumental|backing|minus\s*one)\b/i, flag: 'karaoke' },
  { re: /party\s*tyme|sing\s*king|ktv|sing\s*along|the\s*karaoke\s*channel/i, flag: 'karaoke' },
  { re: /\b(reuploads?|compilations?|lyrics?|music\s*nation|vibes)\b/i, flag: 'unofficial' },
];

function looksJunkish(c) {
  if (BAD_TITLE.some(({ re }) => re.test(c.title))) return true;
  if (BAD_AUTHOR.some(({ re }) => re.test(c.author || ''))) return true;
  return false;
}

/** The artist the query is about: the one credited on the most clean result rows. */
function detectCanonicalArtist(candidates, query) {
  const counts = new Map();
  const clean = candidates.filter((c) => !looksJunkish(c));
  const pool = clean.length >= 2 ? clean : candidates;
  for (const c of pool) {
    for (const a of c.artists || []) {
      const key = norm(a);
      if (!key) continue;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }

  const qWords = new Set(tokens(query));
  let best = '';
  let bestScore = -1;
  for (const [artist, n] of counts) {
    const nameWords = tokens(artist);
    const inQuery = nameWords.filter((w) => qWords.has(w)).length;
    const prefixHit = nameWords.some((w) => w.length >= 4 && [...qWords].some((qw) => qw.startsWith(w) || w.startsWith(qw)));
    const score = n + (inQuery > 0 ? 100 : 0) + (prefixHit ? 30 : 0);
    if (score > bestScore) { bestScore = score; best = artist; }
  }
  if (!best) return '';
  for (const c of candidates) for (const a of c.artists || []) if (norm(a) === best) return a;
  return best;
}

/** The query minus words that belong to the canonical artist. Also drops words that spell a
 * space-free channel name: "Imagine Dragons" is removed from the query when the canonical
 * artist came back as the channel "ImagineDragons". */
function titlePart(query, canonicalArtist) {
  if (!canonicalArtist) return query;
  const artistWords = new Set(tokens(canonicalArtist));
  const ncs = norm(canonicalArtist).replace(/\s+/g, '');
  const q = tokens(query);
  const covered = new Set();
  if (ncs.length >= 5) {
    let remaining = ncs;
    for (const w of q) {
      if (!artistWords.has(w) && w.length >= 3 && remaining.includes(w)) {
        covered.add(w);
        remaining = remaining.replace(w, '');
      }
    }
    if (remaining !== '') covered.clear(); // not a clean spelling of the artist's name
  }
  const kept = q.filter((w) => !artistWords.has(w) && !covered.has(w));
  return kept.length ? kept.join(' ') : query;
}

function scoreCandidate(c, canonicalArtist, query) {
  let score = 0;
  const flags = [];

  const tm = titleMatch(c.title, titlePart(query, canonicalArtist), canonicalArtist);
  score += tm * 8;
  if (tm < 0.5 && sameArtist(c.artists, canonicalArtist)) flags.push('other-song');

  const anyTopic = !!c.author && /-\s*Topic$/i.test(c.author);
  const topicForCanonical =
    anyTopic && canonicalArtist
      ? sameArtist([(c.author || '').replace(/\s*-\s*Topic$/i, '')], canonicalArtist)
      : false;
  if (topicForCanonical) score += 6;
  else if (anyTopic) { score -= 5; if (!flags.includes('cover')) flags.push('cover'); }

  const same = sameArtist(c.artists, canonicalArtist) || sameArtist([c.titledArtist || ''], canonicalArtist);
  if (same) score += 2;
  else if (canonicalArtist && (c.artists || []).length > 0) {
    score -= 4;
    if (!flags.includes('cover')) flags.push('cover');
  }

  for (const { re, flag } of BAD_TITLE) {
    if (re.test(c.title)) { score -= 7; if (!flags.includes(flag)) flags.push(flag); }
  }
  for (const { re, flag } of BAD_AUTHOR) {
    if (re.test(c.author || '')) { score -= 5; if (!flags.includes(flag)) flags.push(flag); }
  }

  if (c.duration > 0) {
    if (c.duration > 600) score -= 1;
    if (c.duration < 40) score -= 3;
  }

  // "official" for the UI badge is stricter than "trusted": the recording must be right AND sit
  // on a channel that can only be the artist's (the auto-generated "- Topic" shelf, the artist's
  // own channel, or a VEVO channel). A fan re-upload of the same recording ranks high but gets
  // no badge, because nothing about the row proves it is the official release.
  const ownChannel = sameArtist(c.artists, canonicalArtist) || /\bvevo$/i.test((c.author || '').replace(/\s+/g, ''));
  const official = same && tm >= 0.5 && flags.length === 0 && (topicForCanonical || ownChannel);
  return { ...c, official, score, flags };
}

function rankCandidates(candidates, canonicalArtist = '', query = '') {
  const nc = norm(canonicalArtist);
  const isTrusted = (c) =>
    !!nc &&
    [...(c.artists || []), c.titledArtist || ''].some((a) => {
      const na = norm(a);
      return na && (na === nc || na.includes(nc) || nc.includes(na));
    });

  const songPart = titlePart(query, canonicalArtist);
  const scored = candidates.map((c) => {
    const quality = matchQuality(c.title, songPart, canonicalArtist);
    return {
      ...scoreCandidate(c, canonicalArtist, query),
      _trusted: isTrusted(c),
      // A band, not a continuous score: sorting stays transitive, and titles within one
      // band (say "Official Audio" vs "Official Video") are free to be ordered by badge.
      _band: Math.round(quality / MATCH_BAND),
    };
  });

  scored.sort((a, b) => {
    if (a._trusted !== b._trusted) return a._trusted ? -1 : 1;
    if (a._trusted) {
      // A clearly better song-title match leads: "Gidiyorum Bu Şehirden" is a different song
      // from "Gidiyorum", even though both are official. Within the same match band, a
      // provably official release leads, so a lyrics re-upload cannot sit above the artist's
      // own upload of the same song.
      if (a._band !== b._band) return b._band - a._band;
      if (a.official !== b.official) return a.official ? -1 : 1;
      const aHard = a.flags.filter((f) => f !== 'cover').length;
      const bHard = b.flags.filter((f) => f !== 'cover').length;
      if (aHard !== bHard) return aHard - bHard;
      if (b.score !== a.score) return b.score - a.score;
      return a.duration - b.duration;
    }
    const aBad = a.flags.length > 0 ? 1 : 0;
    const bBad = b.flags.length > 0 ? 1 : 0;
    if (aBad !== bBad) return aBad - bBad;
    if (b.score !== a.score) return b.score - a.score;
    return a.duration - b.duration;
  });

  return scored.map(({ _trusted, _band, ...s }) => s);
}

/**
 * The artist named in a "Artist - Song" title, when there is one. Re-uploads of the original
 * recording usually sit on a random channel but keep the artist in the title; without this the
 * ranking wrongly badges them "Cover" just because the uploader is a stranger.
 */
function titleArtist(title) {
  const i = String(title).indexOf(' - ');
  if (i <= 0 || i > 60) return '';
  const prefix = String(title).slice(0, i).trim();
  // A prefix that is the whole song name ("Blinding Lights - The Weeknd (Cover)") is not an artist.
  return prefix.split(/\s+/).length <= 6 ? prefix : '';
}

/** Map one Invidious search row to a candidate. Pure parse, no network. */
function toCandidate(row) {
  const channel = row.author || '';
  // Invidious video rows carry the uploader channel, not structured artists. Strip a
  // "- Topic" suffix so the row still shows the artist's name.
  const artists = channel ? [channel.replace(/\s*-\s*Topic$/i, '').trim()].filter(Boolean) : [];
  // Kept apart from `artists`: it counts for "is this the right artist's recording" but not
  // for choosing which artist the query is about, so a flood of re-uploads cannot hijack it.
  const titledArtist = titleArtist(row.title);
  // Thumbnails come from i.ytimg.com, not the Invidious instance: instances proxy images
  // through an HTML page (text/html), which the browser blocks as an ORB violation.
  const thumb = `https://i.ytimg.com/vi/${row.videoId}/mqdefault.jpg`;
  return {
    id: row.videoId,
    title: String(row.title || ''),
    artists,
    author: channel,
    duration: Number(row.lengthSeconds) || 0,
    views: row.viewCountText || row.viewCount || '',
    published: row.publishedText || '',
    live: !!row.liveNow,
    thumbnail: thumb,
    titledArtist,
    source: 'video',
  };
}
window.LBOrig = { norm, titleMatch, detectCanonicalArtist, titlePart, rankCandidates, toCandidate };
})();
