import { RATINGS_URL, createRatingsParser } from './ratings-table.js';
import { idbGet, idbSet } from './idb.js';

const CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;
const RETRY_AFTER_FAILURE_MS = 5 * 60 * 1000;

let table = null;
let meta = null;
let loading = null;
let refreshing = null;
let lastFailureAt = 0;
let lastError = null;

/** Returns the ratings table, loading it from IndexedDB or downloading it on first use. */
export function getRatingsTable() {
  if (table) return Promise.resolve(table);
  loading ??= (async () => {
    const stored = await idbGet('ratings').catch(() => null);
    meta = (await idbGet('ratingsMeta').catch(() => null)) || meta;
    if (stored?.count) {
      table = stored;
      return table;
    }
    if (Date.now() - lastFailureAt < RETRY_AFTER_FAILURE_MS) return null;
    await refreshRatings({ force: true }).catch(() => null);
    return table;
  })().finally(() => {
    loading = null;
  });
  return loading;
}

/** Downloads the daily dataset when the stored copy is stale (conditional request via ETag). */
export function refreshRatings({ force = false } = {}) {
  refreshing ??= doRefresh(force).finally(() => {
    refreshing = null;
  });
  return refreshing;
}

export function isRefreshDue() {
  return !meta?.checkedAt || Date.now() - meta.checkedAt >= CHECK_INTERVAL_MS;
}

async function doRefresh(force) {
  meta = (await idbGet('ratingsMeta').catch(() => null)) || meta || {};
  if (!force && meta.checkedAt && Date.now() - meta.checkedAt < CHECK_INTERVAL_MS) return { updated: false };

  const hasStoredTable = Boolean(table?.count || (await idbGet('ratings').catch(() => null))?.count);
  const headers = {};
  if (hasStoredTable && meta.etag) headers['If-None-Match'] = meta.etag;

  try {
    const response = await fetch(RATINGS_URL, { headers, cache: 'no-store' });
    if (response.status === 304) {
      meta = { ...meta, checkedAt: Date.now() };
      await idbSet('ratingsMeta', meta);
      lastError = null;
      return { updated: false };
    }
    if (!response.ok) throw new Error(`IMDb dataset download failed (HTTP ${response.status})`);

    const parsed = await parseRatingsResponse(response);
    if (parsed.count < 100000) throw new Error(`IMDb dataset looks truncated (${parsed.count} rows)`);

    await idbSet('ratings', parsed);
    meta = {
      etag: response.headers.get('etag'),
      lastModified: response.headers.get('last-modified'),
      fetchedAt: Date.now(),
      checkedAt: Date.now(),
      count: parsed.count,
    };
    await idbSet('ratingsMeta', meta);
    table = parsed;
    lastError = null;
    return { updated: true };
  } catch (error) {
    lastFailureAt = Date.now();
    lastError = String(error?.message || error);
    throw error;
  }
}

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

export async function getRatingsStatus() {
  meta = (await idbGet('ratingsMeta').catch(() => null)) || meta;
  return {
    loaded: Boolean(table?.count),
    count: table?.count ?? meta?.count ?? 0,
    lastModified: meta?.lastModified ?? null,
    fetchedAt: meta?.fetchedAt ?? null,
    checkedAt: meta?.checkedAt ?? null,
    refreshing: Boolean(refreshing),
    lastError,
  };
}
