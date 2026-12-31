// node --test tests/check-sources.test.mjs
// Pure source-check logic. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  collectSources,
  classifyProbe,
  isBotBlockUrl,
  shouldFallbackToGet,
  tallyResults,
  formatMarkdownReport,
  probeUrl,
} from '../tools/check-sources.mjs';

const dataPath = new URL('../tracker/data.json', import.meta.url);
const D = JSON.parse(fs.readFileSync(dataPath, 'utf8'));

test('collectSources reads each source in order and skips blank urls', () => {
  const sources = collectSources({
    entries: [
      {
        id: 'heart',
        system: 'Heart',
        sources: [{ label: 'FDA', date: '2004-10-15', url: ' https://example.com/a ' }],
      },
      {
        id: 'lungs',
        system: 'Lungs',
        sources: [{ label: 'Skip', url: '   ' }, { label: 'Paper', date: '2025-08', url: 'https://example.com/b' }],
      },
      { id: 'bad', system: 'Bad', sources: 'nope' },
    ],
  });
  assert.deepEqual(sources, [
    { id: 'heart', system: 'Heart', label: 'FDA', date: '2004-10-15', url: 'https://example.com/a' },
    { id: 'lungs', system: 'Lungs', label: 'Paper', date: '2025-08', url: 'https://example.com/b' },
  ]);
  assert.deepEqual(collectSources(null), []);
  assert.deepEqual(collectSources({}), []);
});

test('collectSources includes every url in tracker/data.json', () => {
  const sources = collectSources(D);
  const expected = D.entries.flatMap((entry) => entry.sources.map((source) => source.url));
  assert.deepEqual(sources.map((source) => source.url), expected);
  assert.ok(sources.length >= 16);
  assert.equal(sources[0].id, D.entries[0].id);
});

test('classifyProbe separates hard failures from warnings', () => {
  assert.deepEqual(classifyProbe({ status: 200, redirected: false }), { kind: 'ok', reason: '200' });
  assert.deepEqual(classifyProbe({ status: 204, redirected: false }), { kind: 'ok', reason: '204' });
  assert.deepEqual(classifyProbe({ status: 200, redirected: true }), { kind: 'redirected', reason: '200' });
  assert.deepEqual(classifyProbe({ status: 301, redirected: false }), { kind: 'redirected', reason: '301' });
  assert.deepEqual(classifyProbe({ status: 302, redirected: true }), { kind: 'redirected', reason: '302' });
  assert.deepEqual(classifyProbe({ status: 404, redirected: true }), { kind: 'broken', reason: '404' });
  assert.deepEqual(classifyProbe({ status: 410 }), { kind: 'broken', reason: '410' });
  assert.equal(isBotBlockUrl('https://www.fda.gov/apology_objects/abuse-detection-apology.html'), true);
  assert.equal(isBotBlockUrl('https://www.fda.gov/news-events/press-announcements/fda-approves-first-acellular-tissue-engineered-vessel-treat-vascular-trauma-extremities'), false);
  assert.deepEqual(
    classifyProbe({
      status: 404,
      redirected: true,
      url: 'https://www.fda.gov/news-events/press-announcements/example',
      finalUrl: 'https://www.fda.gov/apology_objects/abuse-detection-apology.html',
    }),
    { kind: 'warning', reason: 'bot-block' },
  );
  assert.deepEqual(
    classifyProbe({
      status: 200,
      redirected: true,
      finalUrl: 'https://www.fda.gov/apology_objects/abuse-detection-apology.html',
    }),
    { kind: 'warning', reason: 'bot-block' },
  );
  assert.deepEqual(classifyProbe({ status: 403 }), { kind: 'warning', reason: '403' });
  assert.deepEqual(classifyProbe({ status: 429 }), { kind: 'warning', reason: '429' });
  assert.deepEqual(classifyProbe({ status: 401 }), { kind: 'warning', reason: '401' });
  assert.deepEqual(classifyProbe({ status: 500 }), { kind: 'warning', reason: '500' });
  assert.deepEqual(classifyProbe({ status: 503 }), { kind: 'warning', reason: '503' });
  assert.deepEqual(classifyProbe({ errorCodes: ['ENOTFOUND'] }), { kind: 'broken', reason: 'dns' });
  assert.deepEqual(classifyProbe({ errorCodes: ['EAI_AGAIN'] }), { kind: 'broken', reason: 'dns' });
  assert.deepEqual(classifyProbe({ errorNames: ['TimeoutError'] }), { kind: 'warning', reason: 'timeout' });
  assert.deepEqual(classifyProbe({ errorNames: ['AbortError'] }), { kind: 'warning', reason: 'timeout' });
  assert.deepEqual(classifyProbe({ errorCodes: ['ETIMEDOUT'] }), { kind: 'warning', reason: 'timeout' });
  assert.deepEqual(classifyProbe({ errorCodes: ['UND_ERR_CONNECT_TIMEOUT'] }), { kind: 'warning', reason: 'timeout' });
  assert.deepEqual(classifyProbe({ errorCodes: ['UND_ERR_HEADERS_TIMEOUT'] }), { kind: 'warning', reason: 'timeout' });
  assert.deepEqual(classifyProbe({ errorCodes: ['ECONNRESET'] }), { kind: 'warning', reason: 'ECONNRESET' });
  assert.deepEqual(classifyProbe({ errorNames: ['TypeError'], errorCodes: [] }), { kind: 'warning', reason: 'TypeError' });
  assert.deepEqual(classifyProbe({}), { kind: 'warning', reason: 'network' });
  assert.deepEqual(
    classifyProbe({ status: 200, errorCodes: ['ENOTFOUND'] }),
    { kind: 'ok', reason: '200' },
  );
});

test('shouldFallbackToGet only retries methods servers reject', () => {
  for (const status of [405, 403, 501]) assert.equal(shouldFallbackToGet(status), true);
  for (const status of [200, 301, 400, 404, 410, 429, 500, 502]) assert.equal(shouldFallbackToGet(status), false);
});

test('tallyResults fails the process only when a source is broken', () => {
  assert.deepEqual(tallyResults([]), { ok: 0, redirected: 0, warning: 0, broken: 0, exitCode: 0 });
  assert.equal(tallyResults([{ kind: 'ok' }, { kind: 'redirected' }, { kind: 'warning' }]).exitCode, 0);
  assert.equal(tallyResults([{ kind: 'warning' }, { kind: 'broken' }]).exitCode, 1);
  assert.equal(tallyResults([{ kind: 'broken', reason: '404' }, { kind: 'broken', reason: 'dns' }]).broken, 2);
});

test('markdown report lists counts and broken urls', () => {
  const markdown = formatMarkdownReport([
    { id: 'heart', label: 'FDA', url: 'https://example.com/ok', finalUrl: 'https://example.com/ok', kind: 'ok', reason: '200' },
    { id: 'lungs', label: 'Paper', url: 'https://doi.org/x', finalUrl: 'https://www.nature.com/x', kind: 'redirected', reason: '200' },
    { id: 'liver', label: 'Journal', url: 'https://example.com/missing', finalUrl: '', kind: 'broken', reason: '404' },
    { id: 'skin', label: 'Trial', url: 'https://example.com/blocked', finalUrl: '', kind: 'warning', reason: '403' },
  ]);
  assert.match(markdown, /\| OK \| 1 \|/);
  assert.match(markdown, /\| Redirected \| 1 \|/);
  assert.match(markdown, /\| Warning \| 1 \|/);
  assert.match(markdown, /\| Broken \| 1 \|/);
  assert.match(markdown, /https:\/\/example\.com\/missing/);
  assert.match(markdown, /https:\/\/doi\.org\/x/);
  assert.match(markdown, /https:\/\/www\.nature\.com\/x/);
  assert.match(markdown, /403/);
});

function fakeFetch(handlers) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push(options);
    const handler = handlers[options.method];
    if (!handler) throw Object.assign(new Error('unexpected method'), { code: 'ERR_TEST' });
    if (handler.throw) {
      const error = new TypeError('fetch failed');
      error.cause = Object.assign(new Error('cause'), {
        code: handler.throw.code,
        name: handler.throw.name,
      });
      if (handler.throw.name) error.name = handler.throw.name;
      throw error;
    }
    return {
      status: handler.status,
      redirected: !!handler.redirected,
      url: handler.finalUrl || url,
      body: { cancel: async () => { calls.at(-1).cancelled = true; } },
    };
  };
  return { fetchImpl, calls };
}

test('probeUrl uses HEAD, falls back to GET on 405/403/501, and does not fetch on DNS failure', async () => {
  const ok = fakeFetch({ HEAD: { status: 200 } });
  const okProbe = await probeUrl('https://example.com/ok', { fetch: ok.fetchImpl, timeoutMs: 50 });
  assert.equal(okProbe.status, 200);
  assert.equal(ok.calls.length, 1);
  assert.equal(ok.calls[0].method, 'HEAD');
  assert.equal(ok.calls[0].redirect, 'follow');
  assert.match(ok.calls[0].headers['User-Agent'], /Mozilla\/5\.0/);
  assert.equal(classifyProbe(okProbe).kind, 'ok');

  const fallback = fakeFetch({
    HEAD: { status: 405 },
    GET: { status: 200, redirected: true, finalUrl: 'https://example.com/final' },
  });
  const fallbackProbe = await probeUrl('https://example.com/method', { fetch: fallback.fetchImpl, timeoutMs: 50 });
  assert.deepEqual(fallback.calls.map((call) => call.method), ['HEAD', 'GET']);
  assert.equal(fallbackProbe.status, 200);
  assert.equal(fallbackProbe.redirected, true);
  assert.equal(fallbackProbe.finalUrl, 'https://example.com/final');
  assert.equal(classifyProbe(fallbackProbe).kind, 'redirected');

  const blocked = fakeFetch({ HEAD: { status: 403 }, GET: { status: 403 } });
  const blockedProbe = await probeUrl('https://example.com/blocked', { fetch: blocked.fetchImpl, timeoutMs: 50 });
  assert.deepEqual(blocked.calls.map((call) => call.method), ['HEAD', 'GET']);
  assert.equal(classifyProbe(blockedProbe).kind, 'warning');

  const missing = fakeFetch({ HEAD: { status: 404 } });
  const missingProbe = await probeUrl('https://example.com/missing', { fetch: missing.fetchImpl, timeoutMs: 50 });
  assert.equal(missing.calls.length, 1);
  assert.equal(classifyProbe(missingProbe).kind, 'broken');

  const apology = fakeFetch({
    HEAD: {
      status: 404,
      redirected: true,
      finalUrl: 'https://www.fda.gov/apology_objects/abuse-detection-apology.html',
    },
  });
  const apologyProbe = await probeUrl(
    'https://www.fda.gov/news-events/press-announcements/example',
    { fetch: apology.fetchImpl, timeoutMs: 50 },
  );
  assert.equal(apologyProbe.finalUrl, 'https://www.fda.gov/apology_objects/abuse-detection-apology.html');
  assert.deepEqual(classifyProbe(apologyProbe), { kind: 'warning', reason: 'bot-block' });

  const dns = fakeFetch({ HEAD: { throw: { code: 'ENOTFOUND' } } });
  const dnsProbe = await probeUrl('https://nope.invalid/x', { fetch: dns.fetchImpl, timeoutMs: 50 });
  assert.equal(dns.calls.length, 1);
  assert.equal(classifyProbe(dnsProbe).kind, 'broken');
  assert.equal(classifyProbe(dnsProbe).reason, 'dns');

  const timeout = fakeFetch({ HEAD: { throw: { name: 'TimeoutError', code: 'ABORT_ERR' } } });
  const timeoutProbe = await probeUrl('https://example.com/slow', { fetch: timeout.fetchImpl, timeoutMs: 50 });
  assert.equal(classifyProbe(timeoutProbe).kind, 'warning');
  assert.equal(classifyProbe(timeoutProbe).reason, 'timeout');
});
