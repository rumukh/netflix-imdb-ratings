(() => {
  'use strict';

  // The script is injected again into open tabs when the extension is installed or updated;
  // the newest copy takes over from the previous one.
  try {
    window.__netflixImdbRatings?.stop();
  } catch {
    // The previous copy belongs to an unloaded version of the extension.
  }

  const CARD_SELECTOR = [
    'a[data-uia$="-card"][aria-label]',
    '.moreLikeThis--container .titleCard--container[aria-label]',
  ].join(',');
  const MODAL_SELECTOR = '.previewModal--container';
  const BILLBOARD_SELECTOR = 'section[data-uia="billboard"][aria-label]';
  const OWNER = Math.random().toString(36).slice(2);
  const BATCH_DELAY_MS = 100;
  const MAX_BATCH = 20;
  const RETRY_AFTER_MS = 30_000;
  const SERIES_HINT =
    /(season|part|episode|series|volume|collection|chapter|staffel|folge|sezon|odcin|сезон|сери|эпизод|temporada|episodio|saison|épisode|stagion|episod|seizoen|aflevering|säsong|sæson|sesong|kausi|jakso)/iu;
  const SERIES_WORD = /^(show|tv show|series|serial|serie|séries?|сериал|сериалы|dizi|seriál)$/iu;
  const MOVIE_WORD = /^(movie|film|filme|película|pelicula|фильм|filmy?)$/iu;

  const results = new Map();
  const queued = new Map();
  const inflight = new Set();
  const failedAt = new Map();
  let settings = { showOnCards: true, showInDetails: true };
  let flushTimer = null;
  let scanTimer = null;
  let observer = null;
  let stopped = false;

  // ---------- extraction ----------

  function netflixIdFrom(value) {
    const s = String(value ?? '');
    const m = /\/(?:watch|title)\/(\d{4,})/.exec(s) || /[?&]jbv=(\d{4,})/.exec(s);
    return m ? m[1] : null;
  }

  // "More Like This" cards have no link; Netflix's tracking data on their descendants names the title.
  function trackingVideoId(root) {
    const ids = new Set();
    for (const node of root.querySelectorAll('[data-ui-tracking-context]')) {
      const raw = node.getAttribute('data-ui-tracking-context') ?? '';
      let context = null;
      try {
        context = JSON.parse(decodeURIComponent(raw));
      } catch {
        try {
          context = JSON.parse(raw);
        } catch {
          continue;
        }
      }
      const id = String(context?.video_id ?? '');
      if (/^\d{4,12}$/.test(id)) ids.add(id);
    }
    return ids.size === 1 ? [...ids][0] : null;
  }

  function currentDetailId() {
    return netflixIdFrom(location.pathname) || netflixIdFrom(location.search);
  }

  function cleanTitle(value) {
    return String(value ?? '').replace(/\s+/g, ' ').trim();
  }

  function yearFrom(root) {
    const text = root?.querySelector('.year')?.textContent ?? '';
    const m = /\b(19|20)\d{2}\b/.exec(text);
    return m ? Number(m[0]) : null;
  }

  function typeFromDuration(text) {
    const s = cleanTitle(text);
    if (!s) return null;
    if (SERIES_HINT.test(s)) return 'series';
    return /\d/.test(s) ? 'movie' : null;
  }

  function makeItem({ id = null, title = '', year = null, type = null }) {
    title = cleanTitle(title);
    if (!id && !title) return null;
    const key = id ? `id:${id}|${title.toLowerCase()}` : `t:${title.toLowerCase()}|${year ?? ''}|${type ?? ''}`;
    return { key, id, title, year, type, lang: document.documentElement.lang || '' };
  }

  function cardItem(card) {
    const title = card.getAttribute('aria-label');
    const id = netflixIdFrom(card.getAttribute('href'));
    if (card.matches('.titleCard--container')) {
      return makeItem({
        id: id ?? trackingVideoId(card),
        title,
        year: yearFrom(card),
        type: typeFromDuration(card.querySelector('.duration')?.textContent),
      });
    }
    return makeItem({ id, title });
  }

  function modalTitle(modal) {
    const candidates = [
      modal.querySelector('img.playerModel--player__storyArt')?.getAttribute('alt'),
      modal.querySelector('img.previewModal--player-titleTreatment-logo')?.getAttribute('alt'),
      modal.querySelector('.about-header strong')?.textContent,
    ];
    return cleanTitle(candidates.find((t) => cleanTitle(t)));
  }

  function modalItem(modal) {
    const title = modalTitle(modal);
    const isDetail = modal.classList.contains('detail-modal');
    const id = isDetail ? currentDetailId() : null;
    const metadata = modal.querySelector('.previewModal--detailsMetadata, .previewModal--info') ?? modal;
    let type = modal.querySelector('[data-uia="episode-selector"], .episodeSelector') ? 'series' : null;
    type ??= typeFromDuration(metadata.querySelector('.videoMetadata--container .duration')?.textContent);
    return makeItem({ id, title, year: yearFrom(metadata.querySelector('.videoMetadata--container')), type });
  }

  function billboardItem(billboard) {
    const label = cleanTitle(billboard.getAttribute('aria-label'));
    let title = label.includes(': ') ? label.slice(label.indexOf(': ') + 2) : label;
    // "Lupin, Part 1" / "Wednesday: Season 2" -> the show's own title.
    const suffix = /[,:]\s+([^,:]+)$/.exec(title);
    if (suffix && /\d/.test(suffix[1]) && SERIES_HINT.test(suffix[1])) title = title.slice(0, suffix.index);
    const parts = [...billboard.querySelectorAll('[data-uia="attributes-elements"] span')].map((s) => cleanTitle(s.textContent));
    const yearText = parts.find((p) => /^(19|20)\d{2}$/.test(p));
    let type = null;
    if (parts.some((p) => SERIES_WORD.test(p))) type = 'series';
    else if (parts.some((p) => MOVIE_WORD.test(p))) type = 'movie';
    else type = parts.map(typeFromDuration).find((t) => t === 'series') ?? null;
    // The billboard year is the original release year, which matches IMDb for films and series alike.
    return makeItem({ title, year: yearText ? Number(yearText) : null, type });
  }

  // ---------- lookups ----------

  function request(item) {
    if (!item || stopped) return;
    if (results.has(item.key) || inflight.has(item.key) || queued.has(item.key)) return;
    if (Date.now() - (failedAt.get(item.key) ?? 0) < RETRY_AFTER_MS) return;
    queued.set(item.key, item);
    flushTimer ??= setTimeout(flush, BATCH_DELAY_MS);
  }

  async function flush() {
    flushTimer = null;
    const batch = [...queued.values()].slice(0, MAX_BATCH);
    for (const item of batch) {
      queued.delete(item.key);
      inflight.add(item.key);
    }
    if (queued.size) flushTimer = setTimeout(flush, BATCH_DELAY_MS);
    try {
      const response = await chrome.runtime.sendMessage({ type: 'lookup', items: batch });
      if (!response || response.error) throw new Error(response?.error || 'No response from extension');
      for (const item of batch) results.set(item.key, response.results?.[item.key] ?? null);
    } catch (error) {
      if (/context invalidated/i.test(String(error?.message))) {
        stop();
        return;
      }
      console.debug('[netflix-imdb] lookup failed', error);
      for (const item of batch) failedAt.set(item.key, Date.now());
    } finally {
      for (const item of batch) inflight.delete(item.key);
    }
    renderAll();
  }

  // ---------- rendering ----------

  function tierClass(rating) {
    if (rating >= 8) return 'nir-tier-great';
    if (rating >= 7) return 'nir-tier-good';
    if (rating >= 6) return 'nir-tier-ok';
    return 'nir-tier-poor';
  }

  function formatVotes(n) {
    const v = Number(n);
    if (!Number.isFinite(v) || v <= 0) return '';
    if (v >= 1e6) return `${(v / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
    if (v >= 1e4) return `${Math.round(v / 1e3)}K`;
    if (v >= 1e3) return `${(v / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
    return String(Math.round(v));
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function imdbUrl(result) {
    return `https://www.imdb.com/title/${result.imdbId}/`;
  }

  function ensurePositioned(host) {
    if (!host.hasAttribute('data-nir-pos') && getComputedStyle(host).position === 'static') {
      host.setAttribute('data-nir-pos', '');
    }
  }

  function renderCard(card) {
    const key = card.dataset.nirKey;
    const result = results.get(key);
    const host = card.querySelector(':scope > [data-uia="card-image-focus-host"], :scope .titleCard-imageWrapper') ?? card;
    let badge = card.querySelector('.nir-badge');
    if (badge && badge.parentElement !== host) {
      badge.remove();
      badge = null;
    }
    if (!settings.showOnCards || !result || result.rating == null) {
      badge?.remove();
      return;
    }
    if (badge) badge.dataset.nirOwner = OWNER;
    const state = `${key}|${result.rating}`;
    if (badge?.dataset.state === state) return;
    if (!badge) {
      badge = el('span', 'nir-badge');
      badge.setAttribute('aria-hidden', 'true');
      badge.dataset.nirOwner = OWNER;
      ensurePositioned(host);
      host.append(badge);
    }
    // "More Like This" images carry the runtime/season count in their top-right corner.
    const corner = host.matches('.titleCard-imageWrapper') ? ' nir-badge-bottom' : '';
    badge.dataset.state = state;
    badge.className = `nir-badge${corner} ${tierClass(result.rating)}`;
    badge.title = `IMDb ${result.rating.toFixed(1)}/10${result.votes ? ` · ${formatVotes(result.votes)} votes` : ''}`;
    badge.replaceChildren(el('span', 'nir-logo', 'IMDb'), el('span', 'nir-score', result.rating.toFixed(1)));
  }

  function fillDetails(node, key, title, variant) {
    const result = results.get(key);
    let state;
    if (!results.has(key)) state = 'loading';
    else if (!result) state = 'missing';
    else state = `${result.imdbId}|${result.rating}|${result.votes}`;
    if (node.dataset.state === `${key}|${state}`) return;
    node.dataset.state = `${key}|${state}`;

    const base = `nir-details ${variant}`;
    const logo = el('span', 'nir-logo', 'IMDb');
    if (state === 'loading') {
      node.removeAttribute('href');
      node.className = `${base} nir-loading`;
      node.replaceChildren(logo, el('span', 'nir-muted', 'Looking up rating…'));
    } else if (state === 'missing') {
      node.href = `https://www.imdb.com/find/?q=${encodeURIComponent(title)}`;
      node.className = `${base} nir-missing`;
      node.replaceChildren(logo, el('span', 'nir-muted', 'No IMDb match – search IMDb'));
    } else if (result.rating == null) {
      node.href = imdbUrl(result);
      node.className = base;
      node.replaceChildren(logo, el('span', 'nir-muted', 'Not rated yet'));
    } else {
      node.href = imdbUrl(result);
      node.className = `${base} ${tierClass(result.rating)}`;
      const votes = formatVotes(result.votes);
      node.replaceChildren(
        logo,
        el('span', 'nir-star', '★'),
        el('span', 'nir-score', result.rating.toFixed(1)),
        el('span', 'nir-outof', '/10'),
        ...(votes ? [el('span', 'nir-votes', `${votes} votes`)] : []),
      );
    }
    node.title = state === 'missing' ? 'Search IMDb for this title' : 'Open on IMDb';
  }

  function detailsNode(anchor, where) {
    const existing = where === 'after' ? anchor.nextElementSibling : anchor.lastElementChild;
    if (existing?.classList.contains('nir-details')) {
      existing.dataset.nirOwner = OWNER;
      return existing;
    }
    const node = el('a', 'nir-details');
    node.target = '_blank';
    node.rel = 'noopener noreferrer';
    node.dataset.nirOwner = OWNER;
    if (where === 'after') anchor.after(node);
    else anchor.append(node);
    return node;
  }

  function renderModal(modal) {
    const anchor = modal.querySelector('.previewModal--detailsMetadata-info');
    const existing = modal.querySelectorAll('.nir-details');
    if (!settings.showInDetails || !anchor) {
      existing.forEach((n) => n.remove());
      return;
    }
    const node = detailsNode(anchor, 'after');
    existing.forEach((n) => n !== node && n.remove());
    fillDetails(node, modal.dataset.nirKey, modal.dataset.nirTitle ?? '', 'nir-modal');
  }

  function renderBillboard(billboard) {
    const anchor = billboard.querySelector('[data-uia="billboard-title"]');
    const existing = billboard.querySelectorAll('.nir-details');
    if (!settings.showInDetails || !anchor) {
      existing.forEach((n) => n.remove());
      return;
    }
    const node = detailsNode(anchor, 'append');
    existing.forEach((n) => n !== node && n.remove());
    fillDetails(node, billboard.dataset.nirKey, billboard.dataset.nirTitle ?? '', 'nir-billboard');
  }

  function renderAll() {
    if (stopped) return;
    document.querySelectorAll('[data-nir-kind="card"]').forEach(renderCard);
    document.querySelectorAll('[data-nir-kind="modal"]').forEach(renderModal);
    document.querySelectorAll('[data-nir-kind="billboard"]').forEach(renderBillboard);
  }

  // ---------- scanning ----------

  function bind(node, kind, item) {
    if (!item) return;
    if (node.dataset.nirKey !== item.key) {
      node.dataset.nirKey = item.key;
      node.dataset.nirTitle = item.title;
      node.dataset.nirKind = kind;
    }
    request(item);
  }

  function scan() {
    scanTimer = null;
    if (stopped) return;
    if (!chrome.runtime?.id) {
      stop();
      return;
    }
    if (settings.showOnCards) document.querySelectorAll(CARD_SELECTOR).forEach((card) => bind(card, 'card', cardItem(card)));
    if (settings.showInDetails) {
      document.querySelectorAll(MODAL_SELECTOR).forEach((modal) => bind(modal, 'modal', modalItem(modal)));
      document.querySelectorAll(BILLBOARD_SELECTOR).forEach((b) => bind(b, 'billboard', billboardItem(b)));
    }
    renderAll();
  }

  function scheduleScan() {
    scanTimer ??= setTimeout(scan, 150);
  }

  function stop() {
    stopped = true;
    observer?.disconnect();
    clearTimeout(scanTimer);
    clearTimeout(flushTimer);
    window.removeEventListener('popstate', scheduleScan);
    document.querySelectorAll(`[data-nir-owner="${OWNER}"]`).forEach((n) => n.remove());
    if (window.__netflixImdbRatings?.owner === OWNER) delete window.__netflixImdbRatings;
  }

  function start() {
    window.__netflixImdbRatings = { owner: OWNER, stop };
    chrome.storage.sync.get(settings).then((stored) => {
      settings = { ...settings, ...stored };
      scan();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync') return;
      for (const [name, { newValue }] of Object.entries(changes)) {
        if (name in settings) settings[name] = newValue;
      }
      scan();
    });
    observer = new MutationObserver(scheduleScan);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-label', 'href'],
    });
    window.addEventListener('popstate', scheduleScan);
  }

  start();
})();
