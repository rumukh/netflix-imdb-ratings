// Netflix title id -> IMDb id pairs from Wikidata (property P1874 "Netflix ID" with P345 "IMDb ID"),
// about 32k titles. Downloaded with a single query and kept as sorted typed arrays (~260 KB).

export const NETFLIX_MAP_QUERY =
  'PREFIX wdt: <http://www.wikidata.org/prop/direct/> ' +
  'SELECT ?nf ?imdb WHERE { ?item wdt:P1874 ?nf . ?item wdt:P345 ?imdb . FILTER(STRSTARTS(?imdb, "tt")) }';

export const NETFLIX_MAP_SOURCES = [
  {
    name: 'Wikidata Query Service',
    url: `https://query.wikidata.org/sparql?query=${encodeURIComponent(NETFLIX_MAP_QUERY)}`,
    headers: { Accept: 'text/tab-separated-values' },
  },
  {
    name: 'QLever (Wikidata mirror)',
    url: `https://qlever.dev/api/wikidata?query=${encodeURIComponent(NETFLIX_MAP_QUERY)}&action=tsv_export`,
    headers: {},
  },
];

const MAX_UINT32 = 0xffffffff;

/** Parses SPARQL TSV results (`"80057281"\t"tt4574334"` rows) into sorted parallel arrays. */
export function parseNetflixMapTsv(text) {
  const pairs = [];
  for (const line of String(text ?? '').split('\n')) {
    const [rawNetflix, rawImdb] = line.split('\t');
    const netflix = /^"?(\d{1,10})"?\s*$/.exec(rawNetflix ?? '');
    const imdb = /^"?tt(\d{1,10})"?\s*$/.exec(rawImdb ?? '');
    if (!netflix || !imdb) continue;
    const n = Number(netflix[1]);
    const i = Number(imdb[1]);
    if (n > 0 && n <= MAX_UINT32 && i > 0 && i <= MAX_UINT32) pairs.push([n, i]);
  }
  pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const netflixIds = new Uint32Array(pairs.length);
  const imdbIds = new Uint32Array(pairs.length);
  let count = 0;
  for (const [n, i] of pairs) {
    if (count && netflixIds[count - 1] === n && imdbIds[count - 1] === i) continue;
    netflixIds[count] = n;
    imdbIds[count] = i;
    count++;
  }
  return { netflixIds: netflixIds.slice(0, count), imdbIds: imdbIds.slice(0, count), count };
}

/** All IMDb ids Wikidata lists for a Netflix title id ([] when unknown). */
export function lookupNetflixMap(map, netflixId) {
  const key = Number(netflixId);
  if (!map?.count || !(key > 0)) return [];
  const { netflixIds } = map;
  let lo = 0;
  let hi = map.count;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (netflixIds[mid] < key) lo = mid + 1;
    else hi = mid;
  }
  const out = [];
  for (let i = lo; i < map.count && netflixIds[i] === key; i++) out.push(`tt${String(map.imdbIds[i]).padStart(7, '0')}`);
  return out;
}
