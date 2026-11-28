import { normalizeTitle, pickBestCandidate } from './match.js';

// Resolves Netflix titles to IMDb ids. Wikidata (property P1874 "Netflix ID") gives exact
// matches when the Netflix title id is known; IMDb's title search is used otherwise.
const WIKIDATA_SPARQL = 'https://query.wikidata.org/sparql';
const IMDB_SUGGEST = 'https://v3.sg.media-imdb.com/suggestion/x/';
const API_USER_AGENT = 'NetflixImdbRatings/1.0 (https://github.com/rumukh/netflix-imdb-ratings)';
const CACHE_PREFIXES = ['m:', 't:'];
const DAY = 24 * 60 * 60 * 1000;
const TTL = { wikidata: 60 * DAY, search: 30 * DAY, none: 3 * DAY, degraded: 2 * DAY };
const INFO = { year: 1, type: 2 };
const WIKIDATA_BATCH = 80;

const inflight = new Map();
const searchLimiter = createLimiter(4);

/** Cache key for a lookup item: by Netflix id when known, otherwise by title/year/type. */
export function cacheKeyOf(item) {
  if (item.id) return `m:${item.id}`;
  return `t:${normalizeTitle(item.title)}|${item.year ?? ''}|${item.type ?? ''}`;
}

/**
 * @param {{id?: string|null, title?: string, year?: number|null, type?: 'movie'|'series'|null}[]} items
 * @param {{votesOf?: (imdbId: string) => number}} options
 * @returns {Promise<Map<string, string|null>>} cacheKeyOf(item) -> IMDb id (null when unknown)
 */
export async function resolveImdbIds(items, { votesOf = () => 0 } = {}) {
  const out = new Map();
  const fresh = [];
  const pending = [];
  for (const item of items) {
    const running = inflight.get(inflightKey(item));
    if (running) pending.push(running.then((imdbId) => out.set(cacheKeyOf(item), imdbId)));
    else fresh.push(item);
  }
  if (fresh.length) {
    const job = resolveBatch(fresh, votesOf);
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

async function resolveBatch(items, votesOf) {
  const result = new Map();
  const now = Date.now();
  const cached = await chrome.storage.local.get(items.map(cacheKeyOf));
  const unresolved = [];
  for (const item of items) {
    const entry = cached[cacheKeyOf(item)];
    if (entry && now - entry.t < ttlOf(entry) && !needsRefresh(item, entry)) result.set(cacheKeyOf(item), entry.imdb ?? null);
    else unresolved.push(item);
  }
  if (!unresolved.length) return result;

  const updates = {};
  const withId = unresolved.filter((item) => item.id);
  let wikidata = null;
  if (withId.length) {
    try {
      wikidata = await lookupWikidata(withId.map((item) => item.id));
    } catch (error) {
      console.warn('[netflix-imdb] Wikidata lookup failed', error);
    }
  }

  const toSearch = [];
  for (const item of unresolved) {
    const imdbIds = item.id ? wikidata?.get(item.id) : null;
    if (imdbIds?.length) {
      const imdb = mostVoted(imdbIds, votesOf);
      result.set(cacheKeyOf(item), imdb);
      updates[cacheKeyOf(item)] = { imdb, src: 'wikidata', t: now };
    } else {
      toSearch.push(item);
    }
  }

  await Promise.all(
    toSearch.map(async (item) => {
      const key = cacheKeyOf(item);
      result.set(key, null);
      const degraded = Boolean(item.id) && !wikidata;
      const base = { t: now, q: normalizeTitle(item.title), info: infoOf(item), ...(degraded ? { degraded } : {}) };
      if (!item.title) {
        if (!degraded) updates[key] = { imdb: null, src: 'none', ...base };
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

// Fuzzy matches are redone when Netflix later shows a different title for the same id,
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

async function lookupWikidata(netflixIds) {
  const map = new Map();
  const unique = [...new Set(netflixIds.filter((id) => /^\d+$/.test(id)))];
  for (let i = 0; i < unique.length; i += WIKIDATA_BATCH) {
    const values = unique.slice(i, i + WIKIDATA_BATCH).map((id) => `"${id}"`).join(' ');
    const query = `SELECT ?nf ?imdb WHERE { VALUES ?nf { ${values} } ?item wdt:P1874 ?nf; wdt:P345 ?imdb. }`;
    const response = await fetchWithTimeout(
      `${WIKIDATA_SPARQL}?format=json&query=${encodeURIComponent(query)}`,
      { headers: { Accept: 'application/sparql-results+json', 'Api-User-Agent': API_USER_AGENT } },
      20000,
    );
    if (!response.ok) throw new Error(`Wikidata HTTP ${response.status}`);
    const json = await response.json();
    for (const row of json?.results?.bindings ?? []) {
      const netflixId = row?.nf?.value;
      const imdbId = row?.imdb?.value;
      if (!netflixId || !/^tt\d+$/.test(imdbId ?? '')) continue;
      const list = map.get(netflixId) ?? [];
      if (!list.includes(imdbId)) list.push(imdbId);
      map.set(netflixId, list);
    }
  }
  return map;
}

async function searchImdb(item) {
  const query = item.title
    .replace(/[\\/?#%]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .slice(0, 100);
  if (!query) return null;
  const response = await fetchWithTimeout(`${IMDB_SUGGEST}${encodeURIComponent(query)}.json`, {}, 10000);
  if (!response.ok) throw new Error(`IMDb search HTTP ${response.status}`);
  const json = await response.json();
  return pickBestCandidate(item, json?.d);
}

function fetchWithTimeout(url, init, timeoutMs) {
  return fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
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
