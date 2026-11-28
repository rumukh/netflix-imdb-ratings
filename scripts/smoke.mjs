// Live end-to-end check of the data pipeline (no browser): downloads the real IMDb ratings dataset
// and the Wikidata Netflix-id map, then resolves sample Netflix titles and prints their ratings.
import { performance } from 'node:perf_hooks';

import { NETFLIX_MAP_SOURCES, lookupNetflixMap, parseNetflixMapTsv } from '../extension/lib/netflix-map.js';
import { RATINGS_URL, createRatingsParser, lookupRating } from '../extension/lib/ratings-table.js';
import { cacheKeyOf, resolveImdbIds } from '../extension/lib/resolver.js';

const memory = new Map();
// Browsers send their own User-Agent; Wikimedia rejects Node's default one.
const nodeFetch = globalThis.fetch;
globalThis.fetch = (url, init = {}) =>
  nodeFetch(url, { ...init, headers: { 'User-Agent': 'NetflixImdbRatings-smoke/1.1', ...(init.headers ?? {}) } });
globalThis.chrome = {
  storage: {
    local: {
      get: async (keys) => Object.fromEntries([].concat(keys ?? [...memory.keys()]).filter((k) => memory.has(k)).map((k) => [k, memory.get(k)])),
      set: async (values) => Object.entries(values).forEach(([k, v]) => memory.set(k, v)),
      remove: async (keys) => [].concat(keys).forEach((k) => memory.delete(k)),
    },
  },
};

async function timed(label, fn) {
  const started = performance.now();
  const value = await fn();
  console.log(`${label} in ${Math.round(performance.now() - started)} ms`);
  return value;
}

const table = await timed('ratings dataset', async () => {
  const response = await fetch(RATINGS_URL);
  if (!response.ok) throw new Error(`dataset HTTP ${response.status}`);
  const reader = response.body.pipeThrough(new DecompressionStream('gzip')).pipeThrough(new TextDecoderStream()).getReader();
  const parser = createRatingsParser();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    parser.push(value);
  }
  return parser.finish();
});
console.log(`  ${table.count.toLocaleString()} rated titles`);
if (table.count < 1_000_000) throw new Error('ratings dataset unexpectedly small');

const netflixMap = await timed('Netflix id map', async () => {
  for (const source of NETFLIX_MAP_SOURCES) {
    const response = await fetch(source.url, { headers: source.headers }).catch((error) => ({ ok: false, status: error.message }));
    if (!response.ok) {
      console.log(`  ${source.name}: HTTP ${response.status}, trying next source`);
      continue;
    }
    const map = parseNetflixMapTsv(await response.text());
    console.log(`  ${map.count.toLocaleString()} pairs from ${source.name}`);
    return map;
  }
  throw new Error('no Netflix id map source answered');
});

const items = [
  { id: '80057281', title: 'Stranger Things', lang: 'en' },
  { id: '80994082', title: 'Lupin', year: 2026, type: 'series', lang: 'en' },
  { id: '81727408', title: 'Trouble', lang: 'en' },
  { id: '80996790', title: "Dr. Seuss' The Grinch", lang: 'en' },
  { title: 'The Good Doctor', lang: 'en' },
  { title: 'Dom z papieru', lang: 'pl' },
  { title: 'Enola Holmes 3', year: 2026, type: 'movie', lang: 'en' },
  { title: 'Trouble', year: 2024, type: 'movie', lang: 'en', expectNone: true },
];
const votesOf = (id) => lookupRating(table, id)?.votes ?? 0;
const ids = await timed(`resolved ${items.length} titles`, () =>
  resolveImdbIds(items, { votesOf, netflixImdbIds: (id) => lookupNetflixMap(netflixMap, id) }),
);
let failures = 0;
for (const item of items) {
  const imdbId = ids.get(cacheKeyOf(item));
  const rating = imdbId ? lookupRating(table, imdbId) : null;
  const via = item.id && lookupNetflixMap(netflixMap, item.id).length ? 'id map' : 'search';
  const ok = item.expectNone ? !imdbId : Boolean(imdbId);
  if (!ok) failures++;
  console.log(
    `${ok ? 'ok  ' : 'FAIL'} ${item.title.padEnd(24)} -> ${imdbId ?? 'no match'} ${rating ? `${rating.rating}/10 (${rating.votes} votes)` : ''} [${via}]`,
  );
}
process.exitCode = failures ? 1 : 0;
