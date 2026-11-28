const DEFAULTS = { showOnCards: true, showInDetails: true };
const $ = (id) => document.getElementById(id);
let pollTimer = null;

function formatDate(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
    : 'unknown date';
}

function describe(dataset, unit) {
  if (dataset?.refreshing && !dataset?.count) return 'Downloading…';
  if (dataset?.count) return `${dataset.count.toLocaleString()} ${unit} · ${formatDate(dataset.lastModified ?? dataset.fetchedAt)}`;
  return 'Not downloaded yet';
}

async function showStatus() {
  const status = await chrome.runtime.sendMessage({ type: 'status' }).catch((error) => ({ error: String(error) }));
  $('dataset').textContent = describe(status?.ratings, 'titles');
  $('netflixMap').textContent = describe(status?.netflixMap, 'titles');
  $('matches').textContent = String(status?.cachedMatches ?? 0);

  const errors = [status?.error, status?.ratings?.lastError, status?.netflixMap?.lastError].filter(Boolean);
  $('error').hidden = !errors.length;
  $('error').textContent = errors.join(' · ');

  clearTimeout(pollTimer);
  const busy = [status?.ratings, status?.netflixMap].some((d) => d?.refreshing || !d?.count);
  if (busy) pollTimer = setTimeout(showStatus, 1500);
}

async function run(button, type) {
  button.disabled = true;
  try {
    const response = await chrome.runtime.sendMessage({ type });
    if (response?.error) throw new Error(response.error);
  } catch (error) {
    $('error').hidden = false;
    $('error').textContent = String(error?.message ?? error);
  } finally {
    button.disabled = false;
    await showStatus();
  }
}

async function init() {
  const settings = await chrome.storage.sync.get(DEFAULTS);
  for (const name of Object.keys(DEFAULTS)) {
    const input = $(name);
    input.checked = Boolean(settings[name]);
    input.addEventListener('change', () => chrome.storage.sync.set({ [name]: input.checked }));
  }
  $('refresh').addEventListener('click', (event) => run(event.currentTarget, 'refresh'));
  $('clear').addEventListener('click', (event) => run(event.currentTarget, 'clearCache'));
  await showStatus();
}

init();
