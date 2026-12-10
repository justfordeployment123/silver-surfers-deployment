import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { NextRequest } from 'next/server.js';
import { middleware } from '../middleware.js';
import { getLegalDocument } from '../lib/publicApi.js';

// Google indexed staging.silversurfers.ai and reported a Soft 404 on it
// (Search Console, 2026-12-07). Staging must stay out of search results,
// production must not be affected, and a missing page must say 404.

const request = (url, host = new URL(url).host) => new NextRequest(url, { headers: { host } });

test('staging pages tell search engines not to index them', () => {
  const response = middleware(request('https://staging.silversurfers.ai/explore'));
  assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
});

test('staging robots.txt blocks every crawler', async () => {
  const response = middleware(request('https://staging.silversurfers.ai/robots.txt'));
  assert.match(await response.text(), /User-agent: \*\s+Disallow: \/\s*$/);
});

test('the host forwarded by the proxy is respected', () => {
  const forwarded = new NextRequest('http://127.0.0.1:8086/explore', {
    headers: { host: '127.0.0.1:8086', 'x-forwarded-host': 'staging.silversurfers.ai' },
  });
  assert.equal(middleware(forwarded).headers.get('x-robots-tag'), 'noindex, nofollow');
});

test('production is left alone', () => {
  for (const host of ['silversurfers.ai', 'www.silversurfers.ai']) {
    const response = middleware(request(`https://${host}/explore`));
    assert.equal(response.headers.get('x-robots-tag'), null, host);
    assert.equal(middleware(request(`https://${host}/robots.txt`)).headers.get('x-middleware-next'), '1', host);
  }
});

test('a legal document that does not exist comes back as not found', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: 'Legal document not found' }), { status: 404 }));
  assert.equal(await getLegalDocument('accessibility-guides'), null);
});

test('a server problem is still shown as an error, not hidden as missing', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: 'boom' }), { status: 500 }));
  assert.deepEqual(await getLegalDocument('terms-of-use'), { error: 'boom' });
});

test('a missing legal page returns a real 404 status', () => {
  const view = readFileSync(new URL('../components/legal/LegalDocumentView.js', import.meta.url), 'utf8');
  assert.match(view, /import \{ notFound \} from 'next\/navigation'/);
  assert.match(view, /if \(!result\) notFound\(\);/);
});
