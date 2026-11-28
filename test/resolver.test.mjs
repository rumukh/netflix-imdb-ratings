import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { cacheKeyOf, clearMatchCache, resolveImdbIds } from '../extension/lib/resolver.js';

let store;
let calls;
let wikidata;
let wikidataFails;
let suggestions;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

beforeEach(() => {
  store = new Map();
  calls = [];
  wikidata = {};
  wikidataFails = false;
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
    calls.push(u.hostname);
    if (u.hostname === 'query.wikidata.org') {
      if (wikidataFails) return json({}, 503);
      const asked = [...u.searchParams.get('query').matchAll(/"(\d+)"/g)].map((m) => m[1]);
      const bindings = asked.flatMap((nf) => (wikidata[nf] ?? []).map((imdb) => ({ nf: { value: nf }, imdb: { value: imdb } })));
      return json({ results: { bindings } });
    }
    if (u.hostname === 'v3.sg.media-imdb.com') {
      const q = decodeURIComponent(u.pathname.split('/').pop().replace(/\.json$/, ''));
      return json({ d: suggestions[q] ?? [], q });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
});

test('uses Wikidata for Netflix ids, caches the match and skips IMDb search', async () => {
  wikidata = { 80057281: ['tt4574334'] };
  const item = { id: '80057281', title: 'Stranger Things' };
  assert.equal((await resolveImdbIds([item])).get(cacheKeyOf(item)), 'tt4574334');
  assert.deepEqual(calls, ['query.wikidata.org']);
  assert.equal(store.get('m:80057281').src, 'wikidata');

  calls = [];
  assert.equal((await resolveImdbIds([{ ...item, title: 'Something else' }])).get(cacheKeyOf(item)), 'tt4574334');
  assert.deepEqual(calls, [], 'Wikidata matches are cached regardless of the displayed title');
});

test('picks the most voted IMDb id when Wikidata lists several', async () => {
  wikidata = { 81000001: ['tt0000010', 'tt0000020'] };
  const votes = { tt0000010: 50, tt0000020: 5000 };
  const item = { id: '81000001', title: 'X' };
  const result = await resolveImdbIds([item], { votesOf: (id) => votes[id] });
  assert.equal(result.get(cacheKeyOf(item)), 'tt0000020');
});

test('falls back to IMDb search and redoes fuzzy matches when Netflix shows more details', async () => {
  suggestions['lupin'] = [
    { id: 'tt0000001', l: 'Lupin', qid: 'movie', y: 2004 },
    { id: 'tt2531336', l: 'Lupin', qid: 'tvSeries', y: 2021 },
  ];
  const bare = { id: '80994082', title: 'Lupin' };
  assert.equal((await resolveImdbIds([bare])).get(cacheKeyOf(bare)), 'tt0000001');
  assert.deepEqual(calls, ['query.wikidata.org', 'v3.sg.media-imdb.com']);

  calls = [];
  const detailed = { id: '80994082', title: 'Lupin', year: 2026, type: 'series' };
  assert.equal((await resolveImdbIds([detailed])).get(cacheKeyOf(detailed)), 'tt2531336');
  assert.ok(calls.includes('v3.sg.media-imdb.com'));

  calls = [];
  assert.equal((await resolveImdbIds([detailed])).get(cacheKeyOf(detailed)), 'tt2531336');
  assert.deepEqual(calls, [], 'served from cache');
});

test('re-resolves a search match when the same Netflix id shows a different title', async () => {
  suggestions['old title'] = [{ id: 'tt0000111', l: 'Old Title', qid: 'movie', y: 2020 }];
  suggestions['new title'] = [{ id: 'tt0000222', l: 'New Title', qid: 'movie', y: 2021 }];
  await resolveImdbIds([{ id: '81111111', title: 'Old Title' }]);
  const result = await resolveImdbIds([{ id: '81111111', title: 'New Title' }]);
  assert.equal(result.get('m:81111111'), 'tt0000222');
});

test('title-only items never query Wikidata', async () => {
  suggestions['the good doctor'] = [{ id: 'tt6470478', l: 'The Good Doctor', qid: 'tvSeries', y: 2017 }];
  const item = { title: 'The Good Doctor' };
  assert.equal((await resolveImdbIds([item])).get(cacheKeyOf(item)), 'tt6470478');
  assert.deepEqual(calls, ['v3.sg.media-imdb.com']);
});

test('marks search matches as degraded when Wikidata is unavailable', async () => {
  wikidataFails = true;
  suggestions['squid game'] = [{ id: 'tt10919420', l: 'Squid Game', qid: 'tvSeries', y: 2021 }];
  const item = { id: '81040344', title: 'Squid Game' };
  assert.equal((await resolveImdbIds([item])).get(cacheKeyOf(item)), 'tt10919420');
  assert.equal(store.get('m:81040344').degraded, true);
  assert.equal(await clearMatchCache(), 1);
  assert.equal(store.size, 0);
});
