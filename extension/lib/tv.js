// "Play on TV": the extension posts the Netflix title id to a Home Assistant webhook, whose
// automation opens the title in the TV's Netflix app (Android TV Remote integration).

export const TV_WEBHOOK_KEY = 'tvWebhookUrl';

export function parseWebhookUrl(raw) {
  let url;
  try {
    url = new URL(String(raw ?? '').trim());
  } catch {
    throw new Error('Enter the full webhook URL');
  }
  if (!/^https?:$/.test(url.protocol)) throw new Error('The webhook URL must start with http:// or https://');
  if (!/\/api\/webhook\/[\w-]+$/.test(url.pathname)) {
    throw new Error('Expected a Home Assistant webhook URL ending in /api/webhook/<id>');
  }
  return url;
}

/** Host permission pattern needed to call the webhook from the service worker. */
export function originPattern(url) {
  return `${new URL(url).origin}/*`;
}

export function buildPlayRequest(webhookUrl, { netflixId, title }) {
  const url = parseWebhookUrl(webhookUrl);
  const id = String(netflixId ?? '');
  if (!/^\d{4,12}$/.test(id)) throw new Error('Unknown Netflix title id');
  return {
    url: url.href,
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ netflix_id: id, title: String(title ?? '').slice(0, 200), action: 'play' }),
    },
  };
}
