import { normalizeTitle, pickBestCandidate } from './match.js';

// Resolves Netflix titles to IMDb ids: the Wikidata Netflix-id map first (exact),
// IMDb's title search otherwise. Search results are cached in chrome.storage.local.
const IMDB_SUGGEST = 'https://v3.sg.media-imdb.com/suggestion/x/';
const CACHE_PREFIXES = ['m:', 't:'];
const DAY = 24 * 60 * 60 * 1000;
const TTL = { wikidata: 60 * DAY, search: 30 * DAY, none: 3 * DAY, degraded: 2 * DAY };
const INFO = { year: 1, type: 2 };

const inflight = new Map();
const searchLimiter = createLimiter(6);

/** Cache key for a lookup item: by Netflix id when known, otherwise by title/year/type. */
export function cacheKeyOf(item) {
  if (item.id) return `m:${item.id}`;
  return `t:${normalizeTitle(item.title)}|${item.year ?? ''}|${item.type ?? ''}`;
}

/**
 * @param {{id?: string|null, title?: string, year?: number|null, type?: 'movie'|'series'|null, lang?: string}[]} items
 * @param {{votesOf?: (imdbId: string) => number, netflixImdbIds?: (netflixId: string) => string[]|null}} options
 *   netflixImdbIds returns the mapped IMDb ids, [] when unknown, or null while the map is unavailable.
 * @returns {Promise<Map<string, string|null>>} cacheKeyOf(item) -> IMDb id (null when unknown)
 */
export async function resolveImdbIds(items, { votesOf = () => 0, netflixImdbIds = () => null } = {}) {
  const out = new Map();
  const toSearch = [];
  for (const item of items) {
    const mapped = item.id ? netflixImdbIds(item.id) : null;
    if (mapped?.length) out.set(cacheKeyOf(item), mostVoted(mapped, votesOf));
    else toSearch.push({ ...item, degraded: Boolean(item.id) && mapped == null });
  }

  const fresh = [];
  const pending = [];
  for (const item of toSearch) {
    const running = inflight.get(inflightKey(item));
    if (running) pending.push(running.then((imdbId) => out.set(cacheKeyOf(item), imdbId)));
    else fresh.push(item);
  }
  if (fresh.length) {
    const job = searchBatch(fresh);
    for (const item of fresh) {
      inflight.set(inflightKey(item), job.then((resolved) => resolved.get(cacheKeyOf(item)) ?? null, () => null));
    }
    try {
      for (const [key, imdbId] of await job) out.set(key, imdbId);
    } finally {
      for (const item of fresh) inflight.delete(inflightKey(item));
    }
  }
  await Promise.all(pending);
  return out;
}

function inflightKey(item) {
  return `${cacheKeyOf(item)}\n${normalizeTitle(item.title)}`;
}

async function searchBatch(items) {
  const result = new Map();
  const now = Date.now();
  const cached = await chrome.storage.local.get(items.map(cacheKeyOf));
  const updates = {};

  await Promise.all(
    items.map(async (item) => {
      const key = cacheKeyOf(item);
      const entry = cached[key];
      if (entry && now - entry.t < ttlOf(entry) && !needsRefresh(item, entry)) {
        result.set(key, entry.imdb ?? null);
        return;
      }
      result.set(key, null);
      const base = { t: now, q: normalizeTitle(item.title), info: infoOf(item), ...(item.degraded ? { degraded: true } : {}) };
      if (!item.title) {
        updates[key] = { imdb: null, src: 'none', ...base };
        return;
      }
      try {
        const hit = await searchLimiter(() => searchImdb(item));
        result.set(key, hit?.id ?? null);
        updates[key] = { imdb: hit?.id ?? null, src: hit ? 'search' : 'none', ...base };
      } catch (error) {
        console.warn('[netflix-imdb] IMDb search failed for', item.title, error);
      }
    }),
  );

  if (Object.keys(updates).length) await chrome.storage.local.set(updates);
  return result;
}

function infoOf(item) {
  return (item.year ? INFO.year : 0) | (item.type ? INFO.type : 0);
}

// Search matches are redone when Netflix later shows a different title for the same id,
// or more details (year/type) than the match was made with.
function needsRefresh(item, entry) {
  if (entry.src === 'wikidata') return false;
  if (item.title && entry.q !== normalizeTitle(item.title)) return true;
  return (infoOf(item) & ~(entry.info ?? 0)) !== 0;
}

function ttlOf(entry) {
  if (entry.degraded) return TTL.degraded;
  return TTL[entry.src] ?? TTL.none;
}

function mostVoted(imdbIds, votesOf) {
  return [...imdbIds].sort((a, b) => (votesOf(b) || 0) - (votesOf(a) || 0))[0];
}

async function searchImdb(item) {
  const query = item.title
    .replace(/[\\/?#%]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .slice(0, 100);
  if (!query) return null;
  const response = await fetch(`${IMDB_SUGGEST}${encodeURIComponent(query)}.json`, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`IMDb search HTTP ${response.status}`);
  const json = await response.json();
  return pickBestCandidate(item, json?.d);
}

function createLimiter(max) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= max || !queue.length) return;
    active++;
    const { task, resolve, reject } = queue.shift();
    task()
      .then(resolve, reject)
      .finally(() => {
        active--;
        next();
      });
  };
  return (task) =>
    new Promise((resolve, reject) => {
      queue.push({ task, resolve, reject });
      next();
    });
}

async function matchCacheKeys() {
  const all = await chrome.storage.local.get(null);
  return Object.keys(all).filter((key) => CACHE_PREFIXES.some((prefix) => key.startsWith(prefix)));
}

export async function clearMatchCache() {
  const keys = await matchCacheKeys();
  if (keys.length) await chrome.storage.local.remove(keys);
  return keys.length;
}

export async function countMatchCache() {
  return (await matchCacheKeys()).length;
}
