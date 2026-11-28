import { netflixMapStore, ratingsStore } from './lib/datasets.js';
import { lookupNetflixMap } from './lib/netflix-map.js';
import { lookupRating } from './lib/ratings-table.js';
import { cacheKeyOf, clearMatchCache, countMatchCache, resolveImdbIds } from './lib/resolver.js';
import { TV_WEBHOOK_KEY, buildPlayRequest, originPattern } from './lib/tv.js';

const REFRESH_ALARM = 'refresh-datasets';
const MAX_ITEMS_PER_REQUEST = 60;

const warn = (error) => console.warn('[netflix-imdb]', error);

async function ensureRefreshAlarm() {
  if (!(await chrome.alarms.get(REFRESH_ALARM))) {
    await chrome.alarms.create(REFRESH_ALARM, { delayInMinutes: 1, periodInMinutes: 360 });
  }
}

/** Loads both datasets (downloading them if missing) and refreshes the stale ones. Never rejects. */
function refreshDatasets({ force = false } = {}) {
  return Promise.allSettled(
    [ratingsStore, netflixMapStore].map((store) => store.get().then(() => store.refresh({ force }))),
  );
}

// Content scripts declared in the manifest only reach pages loaded after install/update.
async function injectIntoOpenNetflixTabs() {
  const tabs = await chrome.tabs.query({ url: 'https://www.netflix.com/*' });
  await Promise.all(
    tabs.map(async (tab) => {
      try {
        await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ['content/content.css'] });
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content/content.js'] });
      } catch (error) {
        warn(error);
      }
    }),
  );
}

chrome.runtime.onInstalled.addListener(() => {
  ensureRefreshAlarm().catch(warn);
  refreshDatasets();
  injectIntoOpenNetflixTabs().catch(warn);
});

chrome.runtime.onStartup.addListener(() => {
  ensureRefreshAlarm().catch(warn);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === REFRESH_ALARM) refreshDatasets();
});

const handlers = {
  async lookup(message) {
    const items = sanitizeItems(message.items);
    const [table, netflixMap] = await Promise.all([ratingsStore.get(), netflixMapStore.get()]);
    if (ratingsStore.isRefreshDue() || netflixMapStore.isRefreshDue()) refreshDatasets();
    const votesOf = (imdbId) => (table ? (lookupRating(table, imdbId)?.votes ?? 0) : 0);
    const netflixImdbIds = (netflixId) => (netflixMap ? lookupNetflixMap(netflixMap, netflixId) : null);
    const imdbIds = await resolveImdbIds(items, { votesOf, netflixImdbIds });
    const results = {};
    for (const item of items) {
      const imdbId = imdbIds.get(cacheKeyOf(item)) ?? null;
      const rating = imdbId && table ? lookupRating(table, imdbId) : null;
      results[item.key] = imdbId ? { imdbId, rating: rating?.rating ?? null, votes: rating?.votes ?? null } : null;
    }
    return { results, ratingsAvailable: Boolean(table) };
  },
  async status() {
    const [ratings, netflixMap, cachedMatches] = await Promise.all([
      ratingsStore.status(),
      netflixMapStore.status(),
      countMatchCache(),
    ]);
    return { ratings, netflixMap, cachedMatches };
  },
  async refresh() {
    await refreshDatasets({ force: true });
    return handlers.status();
  },
  async clearCache() {
    return { removed: await clearMatchCache() };
  },
  async playOnTv(message) {
    const { [TV_WEBHOOK_KEY]: webhookUrl } = await chrome.storage.local.get(TV_WEBHOOK_KEY);
    if (!webhookUrl) throw new Error('Play on TV is not set up');
    const { url, init } = buildPlayRequest(webhookUrl, message);
    if (!(await chrome.permissions.contains({ origins: [originPattern(url)] }))) {
      throw new Error('Allow access to Home Assistant: press Save in the extension popup');
    }
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`Home Assistant answered HTTP ${response.status}`);
    return { ok: true };
  },
};

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const handler = Object.hasOwn(handlers, message?.type) ? handlers[message.type] : null;
  if (!handler) return false;
  handler(message).then(sendResponse, (error) => sendResponse({ error: String(error?.message || error) }));
  return true;
});

function sanitizeItems(raw) {
  const byKey = new Map();
  for (const item of Array.isArray(raw) ? raw.slice(0, MAX_ITEMS_PER_REQUEST) : []) {
    const key = typeof item?.key === 'string' ? item.key.slice(0, 400) : '';
    const id = /^\d{4,12}$/.test(String(item?.id ?? '')) ? String(item.id) : null;
    const title = typeof item?.title === 'string' ? item.title.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    if (!key || (!id && !title)) continue;
    const year = Number(item.year);
    byKey.set(key, {
      key,
      id,
      title,
      year: year >= 1880 && year <= 2100 ? year : null,
      type: item.type === 'series' || item.type === 'movie' ? item.type : null,
      lang: typeof item.lang === 'string' ? item.lang.slice(0, 16) : '',
    });
  }
  return [...byKey.values()];
}
