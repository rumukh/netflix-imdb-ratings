import assert from 'node:assert/strict';
import { test } from 'node:test';

import { lookupNetflixMap, parseNetflixMapTsv } from '../extension/lib/netflix-map.js';

test('parses SPARQL TSV from Wikidata and QLever, skipping headers, junk and duplicates', () => {
  const tsv = [
    '?nf\t?imdb',
    '"81727408"\t"tt30217143"',
    '"80057281"\t"tt4574334"\r',
    '"80057281"\t"tt4574334"',
    '"70143836"\t"tt0903747"',
    '"80000001"\t"tt0000002"',
    '"80000001"\t"tt0000001"',
    '"not-a-number"\t"tt1"',
    '"123"\t"nm0000001"',
    '',
  ].join('\n');
  const map = parseNetflixMapTsv(tsv);
  assert.equal(map.count, 5);
  assert.deepEqual([...map.netflixIds], [70143836, 80000001, 80000001, 80057281, 81727408]);
  assert.deepEqual(lookupNetflixMap(map, '81727408'), ['tt30217143']);
  assert.deepEqual(lookupNetflixMap(map, '80057281'), ['tt4574334']);
  assert.deepEqual(lookupNetflixMap(map, '80000001'), ['tt0000001', 'tt0000002']);
  assert.deepEqual(lookupNetflixMap(map, '99999999'), []);
  assert.deepEqual(lookupNetflixMap(null, '80057281'), []);
});
