import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { cacheKeyOf, clearMatchCache, resolveImdbIds } from '../extension/lib/resolver.js';

let store;
let searches;
let suggestions;

beforeEach(() => {
  store = new Map();
  searches = [];
  suggestions = {};
  globalThis.chrome = {
    storage: {
      local: {
        async get(keys) {
          if (keys === null) return Object.fromEntries(store);
          return Object.fromEntries([].concat(keys).filter((k) => store.has(k)).map((k) => [k, structuredClone(store.get(k))]));
        },
        async set(values) {
          for (const [k, v] of Object.entries(values)) store.set(k, structuredClone(v));
        },
        async remove(keys) {
          for (const k of [].concat(keys)) store.delete(k);
        },
      },
    },
  };
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    if (u.hostname !== 'v3.sg.media-imdb.com') throw new Error(`unexpected fetch ${url}`);
    const q = decodeURIComponent(u.pathname.split('/').pop().replace(/\.json$/, ''));
    searches.push(q);
    return new Response(JSON.stringify({ d: suggestions[q] ?? [], q }), { headers: { 'content-type': 'application/json' } });
  };
});

const mapOf = (pairs) => (netflixId) => pairs[netflixId] ?? [];

test('uses the Netflix id map without searching or caching', async () => {
  const item = { id: '81727408', title: 'Trouble' };
  const result = await resolveImdbIds([item], { netflixImdbIds: mapOf({ 81727408: ['tt30217143'] }) });
  assert.equal(result.get(cacheKeyOf(item)), 'tt30217143');
  assert.deepEqual(searches, []);
  assert.equal(store.size, 0);
});

test('picks the most voted IMDb id when the map lists several', async () => {
  const item = { id: '81000001', title: 'X' };
  const votes = { tt0000010: 50, tt0000020: 5000 };
  const result = await resolveImdbIds([item], {
    votesOf: (id) => votes[id],
    netflixImdbIds: mapOf({ 81000001: ['tt0000010', 'tt0000020'] }),
  });
  assert.equal(result.get(cacheKeyOf(item)), 'tt0000020');
});

test('falls back to IMDb search and redoes the match when Netflix shows more details', async () => {
  suggestions['lupin'] = [
    { id: 'tt0000001', l: 'Lupin', qid: 'movie', y: 2004 },
    { id: 'tt2531336', l: 'Lupin', qid: 'tvSeries', y: 2021 },
  ];
  const map = mapOf({});
  const bare = { id: '80994082', title: 'Lupin', lang: 'en' };
  assert.equal((await resolveImdbIds([bare], { netflixImdbIds: map })).get(cacheKeyOf(bare)), 'tt0000001');

  const detailed = { ...bare, year: 2026, type: 'series' };
  assert.equal((await resolveImdbIds([detailed], { netflixImdbIds: map })).get(cacheKeyOf(detailed)), 'tt2531336');
  assert.equal(searches.length, 2);

  assert.equal((await resolveImdbIds([detailed], { netflixImdbIds: map })).get(cacheKeyOf(detailed)), 'tt2531336');
  assert.equal(searches.length, 2, 'served from cache');
});

test('re-resolves a search match when the same Netflix id shows a different title', async () => {
  suggestions['old title'] = [{ id: 'tt0000111', l: 'Old Title', qid: 'movie', y: 2020 }];
  suggestions['new title'] = [{ id: 'tt0000222', l: 'New Title', qid: 'movie', y: 2021 }];
  const map = mapOf({});
  await resolveImdbIds([{ id: '81111111', title: 'Old Title' }], { netflixImdbIds: map });
  const result = await resolveImdbIds([{ id: '81111111', title: 'New Title' }], { netflixImdbIds: map });
  assert.equal(result.get('m:81111111'), 'tt0000222');
});

test('the id map takes precedence over an earlier cached search match', async () => {
  suggestions['trouble'] = [{ id: 'tt9999999', l: 'Trouble', qid: 'movie', y: 2024 }];
  const item = { id: '81727408', title: 'Trouble' };
  assert.equal((await resolveImdbIds([item], { netflixImdbIds: () => null })).get(cacheKeyOf(item)), 'tt9999999');
  assert.equal(store.get('m:81727408').degraded, true, 'search made without the map expires sooner');
  const later = await resolveImdbIds([item], { netflixImdbIds: mapOf({ 81727408: ['tt30217143'] }) });
  assert.equal(later.get(cacheKeyOf(item)), 'tt30217143');
});

test('title-only items are matched by search and cached by title', async () => {
  suggestions['the good doctor'] = [{ id: 'tt6470478', l: 'The Good Doctor', qid: 'tvSeries', y: 2017 }];
  const item = { title: 'The Good Doctor' };
  assert.equal((await resolveImdbIds([item])).get(cacheKeyOf(item)), 'tt6470478');
  assert.ok(store.has(cacheKeyOf(item)));
  assert.equal(await clearMatchCache(), 1);
  assert.equal(store.size, 0);
});
