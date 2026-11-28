import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatVotes, normalizeTitle, parseNetflixId, pickBestCandidate, similarTitles } from '../extension/lib/match.js';

const s = (id, l, qid, y, yr) => ({ id, l, qid, y, ...(yr ? { yr } : {}) });

test('normalizeTitle folds case, accents, punctuation and leading articles', () => {
  assert.equal(normalizeTitle('Spider-Man: Across the Spider-Verse'), 'spider man across the spider verse');
  assert.equal(normalizeTitle('Élite'), 'elite');
  assert.equal(normalizeTitle('The Witcher'), 'witcher');
  assert.equal(normalizeTitle("Don't Look Up"), 'dont look up');
  assert.equal(normalizeTitle('Fast & Furious'), 'fast and furious');
});

test('trusts IMDb ranking for localized titles that differ from the IMDb title', () => {
  const hit = pickBestCandidate({ title: 'Dom z papieru', lang: 'pl' }, [
    s('tt6468322', 'Money Heist', 'tvSeries', 2017, '2017-2021'),
    s('tt13696452', 'Money Heist: Korea - Joint Economic Area', 'tvSeries', 2022, '2022-2022'),
  ]);
  assert.equal(hit?.id, 'tt6468322');
});

test('with an English UI, rejects a top hit whose title differs unless year and type confirm it', () => {
  const suggestions = [
    s('tt2083383', 'Trouble with the Curve', 'movie', 2012),
    s('tt30459064', 'Trouble Man', 'movie', 2025),
  ];
  assert.equal(pickBestCandidate({ title: 'Trouble', lang: 'en' }, suggestions), null);
  assert.equal(pickBestCandidate({ title: 'Trouble', lang: 'en', year: 2024, type: 'movie' }, suggestions), null);
  const grinch = [s('tt2709692', 'The Grinch', 'movie', 2018)];
  assert.equal(pickBestCandidate({ title: "Dr. Seuss' The Grinch", lang: 'en', year: 2018, type: 'movie' }, grinch)?.id, 'tt2709692');
});

test('similarTitles requires the shorter title to cover at least half of the longer one', () => {
  assert.equal(similarTitles('scooby doo mystery incorporated', 'scooby doo mystery incorporated'), true);
  assert.equal(similarTitles('office', 'office u s'), false);
  assert.equal(similarTitles('blacklist', 'blacklist redemption'), true);
  assert.equal(similarTitles('trouble', 'trouble with curve'), false);
});

test('uses the year shown by Netflix to pick between same-named films', () => {
  const suggestions = [
    s('tt11286314', "Don't Look Up", 'movie', 2021),
    s('tt1034305', "Don't Look Up", 'movie', 2009),
    s('tt0229499', "Don't Look Up", 'movie', 1996),
  ];
  assert.equal(pickBestCandidate({ title: "Don't Look Up", year: 2021, type: 'movie' }, suggestions)?.id, 'tt11286314');
  assert.equal(pickBestCandidate({ title: "Don't Look Up", year: 2009, type: 'movie' }, suggestions)?.id, 'tt1034305');
});

test('matches series by run years because Netflix shows the latest season year', () => {
  const suggestions = [
    s('tt0417299', 'Avatar: The Last Airbender', 'tvSeries', 2005, '2005-2008'),
    s('tt18259538', 'Avatar Aang: The Last Airbender', 'movie', 2026),
    s('tt9018736', 'Avatar: The Last Airbender', 'tvSeries', 2024),
  ];
  assert.equal(pickBestCandidate({ title: 'Avatar: The Last Airbender', year: 2026, type: 'series' }, suggestions)?.id, 'tt9018736');
  assert.equal(pickBestCandidate({ title: 'Avatar: The Last Airbender', year: 2008, type: 'series' }, suggestions)?.id, 'tt0417299');
});

test('rejects a match whose type contradicts Netflix', () => {
  assert.equal(pickBestCandidate({ title: 'Kingdom', type: 'series' }, [s('tt9000001', 'Kingdom', 'movie', 2019)]), null);
});

test('ignores people, games and malformed suggestions', () => {
  const hit = pickBestCandidate({ title: 'The Witcher' }, [
    { id: 'nm1234567', l: 'The Witcher' },
    s('tt5000001', 'The Witcher 3: Wild Hunt', 'videoGame', 2015),
    { l: 'no id' },
    s('tt5180504', 'The Witcher', 'tvSeries', 2019),
  ]);
  assert.equal(hit?.id, 'tt5180504');
  assert.equal(pickBestCandidate({ title: 'x' }, undefined), null);
});

test('parseNetflixId reads watch, title and jbv URLs', () => {
  assert.equal(parseNetflixId('/watch/80057281?trackId=14170286'), '80057281');
  assert.equal(parseNetflixId('https://www.netflix.com/title/81040344'), '81040344');
  assert.equal(parseNetflixId('https://www.netflix.com/browse?jbv=80994082'), '80994082');
  assert.equal(parseNetflixId('/browse'), null);
});

test('formatVotes abbreviates vote counts', () => {
  assert.equal(formatVotes(1234567), '1.2M');
  assert.equal(formatVotes(1000000), '1M');
  assert.equal(formatVotes(45678), '46K');
  assert.equal(formatVotes(1234), '1.2K');
  assert.equal(formatVotes(999), '999');
  assert.equal(formatVotes(0), '');
});
