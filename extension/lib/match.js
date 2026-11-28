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
 * Picks the IMDb suggestion that matches a Netflix title, or null when unsure.
 * Only exact title matches are considered, plus IMDb's top hit, which also covers
 * localized titles (e.g. "Dom z papieru" -> "Money Heist"). With an English Netflix
 * UI the top hit must have a similar title unless year and type confirm it.
 * Year and type shown by Netflix rule out contradicting candidates.
 */
export function pickBestCandidate(query, suggestions) {
  const want = normalizeTitle(query?.title);
  const year = Number(query?.year) || null;
  const type = query?.type === 'series' || query?.type === 'movie' ? query.type : null;
  const english = !query?.lang || /^en\b/i.test(query.lang);
  const list = (Array.isArray(suggestions) ? suggestions : []).filter(
    (s) => typeof s?.id === 'string' && /^tt\d+$/.test(s.id) && (SERIES_TYPES.has(s.qid) || FILM_TYPES.has(s.qid)),
  );

  let best = null;
  let bestScore = -Infinity;
  list.forEach((s, index) => {
    const got = normalizeTitle(s.l);
    const exact = Boolean(want) && got === want;
    if (!exact) {
      if (index !== 0) return;
      if (english && !(year && type) && !similarTitles(want, got)) return;
    }

    const isSeries = SERIES_TYPES.has(s.qid);
    if (type && (type === 'series') !== isSeries) return;

    let score = (exact ? 10 : 0) - index * 0.1;
    const start = Number(s.y) || null;
    if (year && start) {
      if (isSeries) {
        // Netflix shows the year of the latest season, IMDb the first air year.
        const end = parseEndYear(s.yr);
        if (start > year + 1 || (end != null && end < year - 1)) return;
      } else {
        const diff = Math.abs(start - year);
        if (diff > 2) return;
        if (diff <= 1) score += 2;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  });

  return best ? { id: best.id, title: best.l ?? null, year: Number(best.y) || null, qid: best.qid } : null;
}

/** True when the shorter normalized title's words all appear in the longer one, covering at least half of it. */
export function similarTitles(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const ta = a.split(' ');
  const tb = b.split(' ');
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  const words = new Set(long);
  return short.every((w) => words.has(w)) && short.length / long.length >= 0.5;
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
