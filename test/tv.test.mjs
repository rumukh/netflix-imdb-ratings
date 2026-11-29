import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildPlayRequest, originPattern, parseWebhookUrl } from '../extension/lib/tv.js';

const WEBHOOK = 'http://homeassistant.local:8123/api/webhook/netflix-play-AbC_123';

test('accepts Home Assistant webhook URLs only', () => {
  assert.equal(parseWebhookUrl(` ${WEBHOOK} `).href, WEBHOOK);
  assert.throws(() => parseWebhookUrl('homeassistant.local:8123/api/webhook/x'), /webhook URL|http/);
  assert.throws(() => parseWebhookUrl('ftp://ha.local/api/webhook/x'), /http/);
  assert.throws(() => parseWebhookUrl('http://ha.local:8123/api/services/remote/turn_on'), /api\/webhook/);
  assert.throws(() => parseWebhookUrl(''), /full webhook URL/);
});

test('originPattern covers only the webhook host', () => {
  assert.equal(originPattern(WEBHOOK), 'http://homeassistant.local:8123/*');
});

test('buildPlayRequest posts the Netflix id as JSON and rejects bad ids', () => {
  const { url, init } = buildPlayRequest(WEBHOOK, { netflixId: '81727408', title: 'Trouble' });
  assert.equal(url, WEBHOOK);
  assert.equal(init.method, 'POST');
  assert.equal(init.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(init.body), { netflix_id: '81727408', title: 'Trouble', action: 'play' });
  assert.throws(() => buildPlayRequest(WEBHOOK, { netflixId: '81727408/../x' }), /Netflix title id/);
  assert.throws(() => buildPlayRequest(WEBHOOK, {}), /Netflix title id/);
});
