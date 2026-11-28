import { idbGet, idbSet } from './idb.js';

/**
 * A downloaded dataset kept in IndexedDB and refreshed periodically.
 * `download({etag})` resolves to `{notModified: true}` or `{data, meta}` where `data.count` is the row count.
 */
export function createDatasetStore({ key, checkIntervalMs, retryAfterFailureMs, minCount, download }) {
  const metaKey = `${key}Meta`;
  let data = null;
  let meta = {};
  let loading = null;
  let refreshing = null;
  let lastError = null;

  async function readMeta() {
    meta = (await idbGet(metaKey).catch(() => null)) || meta || {};
    return meta;
  }

  async function writeMeta(next) {
    meta = next;
    await idbSet(metaKey, meta);
  }

  function recentlyFailed() {
    return Boolean(meta.failedAt) && Date.now() - meta.failedAt < retryAfterFailureMs;
  }

  /** Resolves to the dataset, loading it from IndexedDB or downloading it on first use (null if unavailable). */
  function get() {
    if (data) return Promise.resolve(data);
    loading ??= (async () => {
      const stored = await idbGet(key).catch(() => null);
      await readMeta();
      if (stored?.count) {
        data = stored;
        return data;
      }
      if (!recentlyFailed()) await refresh({ force: true }).catch(() => null);
      return data;
    })().finally(() => {
      loading = null;
    });
    return loading;
  }

  function refresh({ force = false } = {}) {
    refreshing ??= doRefresh(force).finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  function isRefreshDue() {
    if (recentlyFailed()) return false;
    return !meta.checkedAt || Date.now() - meta.checkedAt >= checkIntervalMs;
  }

  async function doRefresh(force) {
    await readMeta();
    if (!force && (recentlyFailed() || (meta.checkedAt && Date.now() - meta.checkedAt < checkIntervalMs))) {
      return { updated: false };
    }
    const hasData = Boolean(data?.count || (await idbGet(key).catch(() => null))?.count);
    try {
      const result = await download({ etag: hasData ? meta.etag : null });
      if (result.notModified) {
        await writeMeta({ ...meta, checkedAt: Date.now(), failedAt: null });
        lastError = null;
        return { updated: false };
      }
      if (!(result.data?.count >= minCount)) throw new Error(`${key} download looks truncated (${result.data?.count ?? 0} rows)`);
      await idbSet(key, result.data);
      data = result.data;
      await writeMeta({ ...result.meta, fetchedAt: Date.now(), checkedAt: Date.now(), failedAt: null, count: data.count });
      lastError = null;
      return { updated: true };
    } catch (error) {
      lastError = String(error?.message || error);
      await writeMeta({ ...meta, failedAt: Date.now() }).catch(() => {});
      throw error;
    }
  }

  async function status() {
    await readMeta();
    return {
      loaded: Boolean(data?.count),
      count: data?.count ?? meta.count ?? 0,
      lastModified: meta.lastModified ?? null,
      fetchedAt: meta.fetchedAt ?? null,
      checkedAt: meta.checkedAt ?? null,
      refreshing: Boolean(refreshing),
      lastError,
    };
  }

  return { get, refresh, isRefreshDue, status };
}
