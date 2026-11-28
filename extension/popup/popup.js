import { TV_WEBHOOK_KEY, originPattern, parseWebhookUrl } from '../lib/tv.js';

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

function showTvStatus(text, isError = false) {
  $('tvStatus').textContent = text;
  $('tvStatus').classList.toggle('error', isError);
}

async function initTv() {
  const { [TV_WEBHOOK_KEY]: saved = '' } = await chrome.storage.local.get(TV_WEBHOOK_KEY);
  $('tvWebhookUrl').value = saved;
  if (saved) {
    const granted = await chrome.permissions.contains({ origins: [originPattern(saved)] }).catch(() => false);
    showTvStatus(granted ? 'On' : 'Access not allowed yet: press Save', !granted);
  }
  $('tvSave').addEventListener('click', saveTv);
}

function saveTv() {
  const raw = $('tvWebhookUrl').value.trim();
  if (!raw) {
    chrome.storage.local.remove(TV_WEBHOOK_KEY).then(() => showTvStatus('Off'));
    return;
  }
  let url;
  try {
    url = parseWebhookUrl(raw);
  } catch (error) {
    showTvStatus(error.message, true);
    return;
  }
  // Store first and ask for access in the same click: the permission prompt can close the popup.
  const saving = chrome.storage.local.set({ [TV_WEBHOOK_KEY]: url.href });
  chrome.permissions
    .request({ origins: [originPattern(url)] })
    .then(async (granted) => {
      await saving;
      showTvStatus(granted ? 'Saved' : 'Saved, but access to Home Assistant was not allowed', !granted);
    })
    .catch((error) => showTvStatus(String(error?.message ?? error), true));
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
  await initTv();
  await showStatus();
}

init();
