// Compact in-memory index of IMDb's official title.ratings dataset
// (https://developer.imdb.com/non-commercial-datasets/), about 1.6M rows.
// Rows are kept in parallel typed arrays sorted by numeric title id (~15 MB).

export const RATINGS_URL = 'https://datasets.imdbws.com/title.ratings.tsv.gz';

export function imdbIdToNumber(id) {
  const m = /^tt(\d+)$/.exec(String(id ?? ''));
  return m ? Number(m[1]) : 0;
}

export function numberToImdbId(n) {
  return `tt${String(n).padStart(7, '0')}`;
}

export function createRatingsParser() {
  let capacity = 1 << 21;
  let ids = new Uint32Array(capacity);
  let ratings = new Uint8Array(capacity);
  let votes = new Uint32Array(capacity);
  let count = 0;
  let previous = 0;
  let sorted = true;
  let rest = '';

  function grow() {
    capacity *= 2;
    const nextIds = new Uint32Array(capacity);
    const nextRatings = new Uint8Array(capacity);
    const nextVotes = new Uint32Array(capacity);
    nextIds.set(ids);
    nextRatings.set(ratings);
    nextVotes.set(votes);
    ids = nextIds;
    ratings = nextRatings;
    votes = nextVotes;
  }

  function parseLine(line) {
    // tconst \t averageRating \t numVotes ; the header line fails the "tt" check.
    if (line.charCodeAt(0) !== 116 || line.charCodeAt(1) !== 116) return;
    const t1 = line.indexOf('\t');
    const t2 = line.indexOf('\t', t1 + 1);
    if (t1 < 3 || t2 < 0) return;
    const id = Number(line.slice(2, t1));
    const rating = Math.round(Number(line.slice(t1 + 1, t2)) * 10);
    const voteCount = Number(line.slice(t2 + 1));
    if (!(id > 0) || !(rating >= 0 && rating <= 100) || !(voteCount >= 0)) return;
    if (count === capacity) grow();
    if (id < previous) sorted = false;
    previous = id;
    ids[count] = id;
    ratings[count] = rating;
    votes[count] = voteCount;
    count++;
  }

  return {
    push(chunk) {
      const text = rest + chunk;
      let start = 0;
      let nl;
      while ((nl = text.indexOf('\n', start)) !== -1) {
        const end = nl > start && text.charCodeAt(nl - 1) === 13 ? nl - 1 : nl;
        if (end > start) parseLine(text.slice(start, end));
        start = nl + 1;
      }
      rest = text.slice(start);
    },
    finish() {
      if (rest) parseLine(rest.replace(/\r$/, ''));
      rest = '';
      const table = {
        ids: ids.slice(0, count),
        ratings: ratings.slice(0, count),
        votes: votes.slice(0, count),
        count,
      };
      return sorted ? table : sortTable(table);
    },
  };
}

function sortTable(table) {
  const order = Array.from({ length: table.count }, (_, i) => i).sort((a, b) => table.ids[a] - table.ids[b]);
  const ids = new Uint32Array(table.count);
  const ratings = new Uint8Array(table.count);
  const votes = new Uint32Array(table.count);
  order.forEach((from, to) => {
    ids[to] = table.ids[from];
    ratings[to] = table.ratings[from];
    votes[to] = table.votes[from];
  });
  return { ids, ratings, votes, count: table.count };
}

export function lookupRating(table, imdbId) {
  const key = imdbIdToNumber(imdbId);
  if (!key || !table?.count) return null;
  const { ids } = table;
  let lo = 0;
  let hi = table.count - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const value = ids[mid];
    if (value === key) return { rating: table.ratings[mid] / 10, votes: table.votes[mid] };
    if (value < key) lo = mid + 1;
    else hi = mid - 1;
  }
  return null;
}
