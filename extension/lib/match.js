// Pure helpers shared by the service worker and the unit tests.

const SERIES_TYPES = new Set(['tvSeries', 'tvMiniSeries']);
const FILM_TYPES = new Set(['movie', 'tvMovie', 'video', 'tvSpecial', 'short', 'tvShort']);

export function normalizeTitle(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/^(the|a|an) /, '');
}

export function parseEndYear(range) {
  const m = /^\s*\d{4}\s*[-–]\s*(\d{4})\s*$/.exec(String(range ?? ''));
  return m ? Number(m[1]) : null;
}

/**
 * Picks the IMDb suggestion that best matches a Netflix title.
 * IMDb already ranks suggestions by relevance/popularity and resolves
 * localized titles (e.g. "Dom z papieru" -> "Money Heist"), so the rank is
 * the base score and the year/type shown by Netflix are used to disambiguate.
 */
export function pickBestCandidate(query, suggestions) {
  const want = normalizeTitle(query?.title);
  const year = Number(query?.year) || null;
  const type = query?.type === 'series' || query?.type === 'movie' ? query.type : null;
  const list = (Array.isArray(suggestions) ? suggestions : []).filter(
    (s) => typeof s?.id === 'string' && /^tt\d+$/.test(s.id) && (SERIES_TYPES.has(s.qid) || FILM_TYPES.has(s.qid)),
  );

  let best = null;
  let bestScore = -Infinity;
  list.forEach((s, index) => {
    let score = [3, 2, 1.5][index] ?? 1;
    const got = normalizeTitle(s.l);
    if (want && got === want) score += 3;
    else if (want && got && (got.includes(want) || want.includes(got))) score += 1;

    const isSeries = SERIES_TYPES.has(s.qid);
    if (type) score += (type === 'series') === isSeries ? 2 : -4;

    const start = Number(s.y) || null;
    if (year && start) {
      if (isSeries) {
        // Netflix shows the year of the latest season, IMDb the first air year.
        const end = parseEndYear(s.yr);
        score += start <= year + 1 && (end == null || end >= year - 1) ? 2 : -3;
      } else {
        const diff = Math.abs(start - year);
        score += diff <= 1 ? 3 : diff === 2 ? 0.5 : -3;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  });

  if (!best || bestScore < 3) return null;
  return { id: best.id, title: best.l ?? null, year: Number(best.y) || null, qid: best.qid, score: bestScore };
}

export function parseNetflixId(url) {
  const s = String(url ?? '');
  const m = /\/(?:watch|title)\/(\d{4,})/.exec(s) || /[?&]jbv=(\d{4,})/.exec(s);
  return m ? m[1] : null;
}

export function formatVotes(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return '';
  if (v >= 1e6) return `${(v / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
  if (v >= 1e4) return `${Math.round(v / 1e3)}K`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
  return String(Math.round(v));
}
