import { getRatingsStatus, getRatingsTable, isRefreshDue, refreshRatings } from './lib/ratings-store.js';
import { lookupRating } from './lib/ratings-table.js';
import { cacheKeyOf, clearMatchCache, countMatchCache, resolveImdbIds } from './lib/resolver.js';

const REFRESH_ALARM = 'refresh-imdb-ratings';
const MAX_ITEMS_PER_REQUEST = 60;

const warn = (error) => console.warn('[netflix-imdb]', error);

async function ensureRefreshAlarm() {
  if (!(await chrome.alarms.get(REFRESH_ALARM))) {
    await chrome.alarms.create(REFRESH_ALARM, { delayInMinutes: 1, periodInMinutes: 360 });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  ensureRefreshAlarm().catch(warn);
  getRatingsTable()
    .then(() => refreshRatings())
    .catch(warn);
});

chrome.runtime.onStartup.addListener(() => {
  ensureRefreshAlarm().catch(warn);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === REFRESH_ALARM) refreshRatings().catch(warn);
});

const handlers = {
  async lookup(message) {
    const items = sanitizeItems(message.items);
    const table = await getRatingsTable();
    if (table && isRefreshDue()) refreshRatings().catch(warn);
    const votesOf = (imdbId) => (table ? (lookupRating(table, imdbId)?.votes ?? 0) : 0);
    const imdbIds = await resolveImdbIds(items, { votesOf });
    const results = {};
    for (const item of items) {
      const imdbId = imdbIds.get(cacheKeyOf(item)) ?? null;
      const rating = imdbId && table ? lookupRating(table, imdbId) : null;
      results[item.key] = imdbId ? { imdbId, rating: rating?.rating ?? null, votes: rating?.votes ?? null } : null;
    }
    return { results, ratingsAvailable: Boolean(table) };
  },
  async status() {
    return { ratings: await getRatingsStatus(), cachedMatches: await countMatchCache() };
  },
  async refresh() {
    await refreshRatings({ force: true });
    return handlers.status();
  },
  async clearCache() {
    return { removed: await clearMatchCache() };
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
    });
  }
  return [...byKey.values()];
}
