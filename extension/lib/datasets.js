import { createDatasetStore } from './dataset-store.js';
import { NETFLIX_MAP_SOURCES, parseNetflixMapTsv } from './netflix-map.js';
import { RATINGS_URL, createRatingsParser } from './ratings-table.js';

const HOUR = 60 * 60 * 1000;
const API_USER_AGENT = 'NetflixImdbRatings/1.1 (https://github.com/rumukh/netflix-imdb-ratings)';

/** IMDb's daily title.ratings dataset; re-checked every 12 hours via ETag. */
export const ratingsStore = createDatasetStore({
  key: 'ratings',
  checkIntervalMs: 12 * HOUR,
  retryAfterFailureMs: 10 * 60 * 1000,
  minCount: 100000,
  async download({ etag }) {
    const response = await fetch(RATINGS_URL, { headers: etag ? { 'If-None-Match': etag } : {}, cache: 'no-store' });
    if (response.status === 304) return { notModified: true };
    if (!response.ok) throw new Error(`IMDb dataset download failed (HTTP ${response.status})`);
    return {
      data: await parseRatingsResponse(response),
      meta: { etag: response.headers.get('etag'), lastModified: response.headers.get('last-modified') },
    };
  },
});

/** Wikidata's Netflix id -> IMDb id pairs; downloaded with one query per week. */
export const netflixMapStore = createDatasetStore({
  key: 'netflixMap',
  checkIntervalMs: 7 * 24 * HOUR,
  retryAfterFailureMs: HOUR,
  minCount: 1000,
  async download() {
    const failures = [];
    for (const source of NETFLIX_MAP_SOURCES) {
      try {
        const response = await fetch(source.url, {
          headers: { ...source.headers, 'Api-User-Agent': API_USER_AGENT },
          cache: 'no-store',
          signal: AbortSignal.timeout(45000),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = parseNetflixMapTsv(await response.text());
        if (data.count < 1000) throw new Error(`only ${data.count} rows`);
        return { data, meta: { source: source.name, lastModified: new Date().toUTCString() } };
      } catch (error) {
        failures.push(`${source.name}: ${error?.message || error}`);
      }
    }
    throw new Error(`Netflix-to-IMDb id download failed (${failures.join('; ')})`);
  },
});

async function parseRatingsResponse(response) {
  const bytes = new Uint8Array(await response.arrayBuffer());
  let stream = new Blob([bytes]).stream();
  // The file is served as application/octet-stream, so it normally arrives still gzipped.
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) stream = stream.pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
  const parser = createRatingsParser();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    parser.push(value);
  }
  return parser.finish();
}
