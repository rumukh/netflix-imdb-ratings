const DEFAULTS = { showOnCards: true, showInDetails: true };
const $ = (id) => document.getElementById(id);
let pollTimer = null;

function formatDate(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
    : 'unknown date';
}

async function showStatus() {
  const status = await chrome.runtime.sendMessage({ type: 'status' }).catch((error) => ({ error: String(error) }));
  const ratings = status?.ratings;
  if (ratings?.refreshing) $('dataset').textContent = 'Downloading…';
  else if (ratings?.count) $('dataset').textContent = `${ratings.count.toLocaleString()} titles · ${formatDate(ratings.lastModified ?? ratings.fetchedAt)}`;
  else $('dataset').textContent = 'Not downloaded yet';
  $('matches').textContent = String(status?.cachedMatches ?? 0);

  const error = status?.error ?? ratings?.lastError;
  $('error').hidden = !error;
  $('error').textContent = error ?? '';

  clearTimeout(pollTimer);
  if (ratings?.refreshing || !ratings?.count) pollTimer = setTimeout(showStatus, 1500);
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
