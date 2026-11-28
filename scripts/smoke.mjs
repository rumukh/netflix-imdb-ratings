// Live end-to-end check of the data pipeline (no browser): downloads the real IMDb dataset,
// resolves a few Netflix titles through Wikidata/IMDb search and prints their ratings.
import { performance } from 'node:perf_hooks';

import { RATINGS_URL, createRatingsParser, lookupRating } from '../extension/lib/ratings-table.js';
import { cacheKeyOf, resolveImdbIds } from '../extension/lib/resolver.js';

const memory = new Map();
// Browsers send their own User-Agent; Wikimedia rejects Node's default one.
const nodeFetch = globalThis.fetch;
globalThis.fetch = (url, init = {}) =>
  nodeFetch(url, { ...init, headers: { 'User-Agent': 'NetflixImdbRatings-smoke/1.0', ...(init.headers ?? {}) } });
globalThis.chrome = {
  storage: {
    local: {
      get: async (keys) => Object.fromEntries([].concat(keys ?? [...memory.keys()]).filter((k) => memory.has(k)).map((k) => [k, memory.get(k)])),
      set: async (values) => Object.entries(values).forEach(([k, v]) => memory.set(k, v)),
      remove: async (keys) => [].concat(keys).forEach((k) => memory.delete(k)),
    },
  },
};

let started = performance.now();
const response = await fetch(RATINGS_URL);
if (!response.ok) throw new Error(`dataset HTTP ${response.status}`);
const reader = response.body.pipeThrough(new DecompressionStream('gzip')).pipeThrough(new TextDecoderStream()).getReader();
const parser = createRatingsParser();
for (;;) {
  const { value, done } = await reader.read();
  if (done) break;
  parser.push(value);
}
const table = parser.finish();
console.log(`dataset: ${table.count.toLocaleString()} rated titles in ${Math.round(performance.now() - started)} ms`);
if (table.count < 1_000_000) throw new Error('dataset unexpectedly small');

const items = [
  { id: '80057281', title: 'Stranger Things' },
  { id: '80994082', title: 'Lupin', year: 2026, type: 'series' },
  { title: 'The Good Doctor' },
  { title: 'Dom z papieru' },
  { title: 'Enola Holmes 3', year: 2026, type: 'movie' },
  { title: "Dr. Seuss' The Grinch" },
];
started = performance.now();
const votesOf = (id) => lookupRating(table, id)?.votes ?? 0;
const ids = await resolveImdbIds(items, { votesOf });
console.log(`resolved ${items.length} titles in ${Math.round(performance.now() - started)} ms`);
let failures = 0;
for (const item of items) {
  const imdbId = ids.get(cacheKeyOf(item));
  const rating = imdbId ? lookupRating(table, imdbId) : null;
  const source = memory.get(cacheKeyOf(item))?.src;
  console.log(`${item.title.padEnd(24)} -> ${imdbId ?? 'NOT FOUND'} ${rating ? `${rating.rating}/10 (${rating.votes} votes)` : ''} [${source}]`);
  if (!imdbId) failures++;
}
process.exitCode = failures ? 1 : 0;
