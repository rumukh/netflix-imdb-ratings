import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createRatingsParser, lookupRating, numberToImdbId } from '../extension/lib/ratings-table.js';

function parse(chunks) {
  const parser = createRatingsParser();
  for (const chunk of chunks) parser.push(chunk);
  return parser.finish();
}

test('parses the dataset across arbitrary chunk boundaries and CRLF line endings', () => {
  const tsv = 'tconst\taverageRating\tnumVotes\r\ntt0000001\t5.7\t2190\r\ntt0111161\t9.3\t3112345\r\ntt10919420\t8.0\t650000';
  for (const size of [1, 3, 7, 64]) {
    const chunks = [];
    for (let i = 0; i < tsv.length; i += size) chunks.push(tsv.slice(i, i + size));
    const table = parse(chunks);
    assert.equal(table.count, 3, `chunk size ${size}`);
    assert.deepEqual(lookupRating(table, 'tt0111161'), { rating: 9.3, votes: 3112345 });
    assert.deepEqual(lookupRating(table, 'tt10919420'), { rating: 8, votes: 650000 });
  }
});

test('sorts unsorted input and skips malformed rows', () => {
  const table = parse(['tt0000300\t7.1\t10\n', 'tt0000002\t6.0\t5\n', 'garbage\n', 'tt0000005\tx\t1\n', 'tt0000100\t8.4\t99\n']);
  assert.equal(table.count, 3);
  assert.deepEqual([...table.ids], [2, 100, 300]);
  assert.deepEqual(lookupRating(table, 'tt0000300'), { rating: 7.1, votes: 10 });
});

test('lookupRating misses cleanly', () => {
  const table = parse(['tt0000001\t5.7\t2190\n']);
  assert.equal(lookupRating(table, 'tt0000002'), null);
  assert.equal(lookupRating(table, 'nm0000001'), null);
  assert.equal(lookupRating(null, 'tt0000001'), null);
});

test('numberToImdbId pads to IMDb id format', () => {
  assert.equal(numberToImdbId(111161), 'tt0111161');
  assert.equal(numberToImdbId(10919420), 'tt10919420');
});
