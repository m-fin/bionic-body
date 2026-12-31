// node tools/check-sources.mjs
// Requests every source URL in tracker/data.json. Node built-ins only.
// Exit 1 for hard failures (404, 410, DNS). 403, 429, timeouts, and bot-block
// apology pages (for example FDA abuse-detection redirects) are warnings.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CONCURRENCY = 4;
const TIMEOUT_MS = 20000;
const FALLBACK_STATUSES = new Set([405, 403, 501]);
const TIMEOUT_CODES = new Set([
  'ETIMEDOUT',
  'ABORT_ERR',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);
const DNS_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN']);

export function collectSources(data) {
  const entries = Array.isArray(data?.entries) ? data.entries : [];
  const sources = [];
  for (const entry of entries) {
    if (!Array.isArray(entry?.sources)) continue;
    for (const source of entry.sources) {
      const url = typeof source?.url === 'string' ? source.url.trim() : '';
      if (!url) continue;
      sources.push({
        id: typeof entry.id === 'string' ? entry.id : '',
        system: typeof entry.system === 'string' ? entry.system : '',
        label: typeof source.label === 'string' ? source.label : '',
        date: source.date == null ? '' : String(source.date),
        url,
      });
    }
  }
  return sources;
}

export function shouldFallbackToGet(status) {
  return FALLBACK_STATUSES.has(status);
}

function listOf(value, extra) {
  const items = [];
  if (value) items.push(value);
  if (Array.isArray(extra)) items.push(...extra.filter(Boolean));
  return items;
}

export function isBotBlockUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.toLowerCase();
    return path.includes('/apology_objects/') || path.includes('abuse-detection');
  } catch {
    return /apology_objects|abuse-detection/i.test(url);
  }
}

export function classifyProbe(probe = {}) {
  const status = Number.isInteger(probe.status) ? probe.status : null;
  const codes = new Set(listOf(probe.errorCode, probe.errorCodes));
  const names = new Set(listOf(probe.errorName, probe.errorNames));
  if (isBotBlockUrl(probe.finalUrl) || isBotBlockUrl(probe.url)) {
    return { kind: 'warning', reason: 'bot-block' };
  }
  if (status == null) {
    if ([...codes].some((code) => DNS_CODES.has(code))) return { kind: 'broken', reason: 'dns' };
    if (names.has('TimeoutError') || names.has('AbortError') || [...codes].some((code) => TIMEOUT_CODES.has(code))) {
      return { kind: 'warning', reason: 'timeout' };
    }
    return { kind: 'warning', reason: [...codes][0] || [...names][0] || 'network' };
  }
  if (status === 404 || status === 410) return { kind: 'broken', reason: String(status) };
  if (status === 403 || status === 429) return { kind: 'warning', reason: String(status) };
  if (status >= 200 && status < 300) {
    return probe.redirected ? { kind: 'redirected', reason: String(status) } : { kind: 'ok', reason: String(status) };
  }
  if (status >= 300 && status < 400) return { kind: 'redirected', reason: String(status) };
  return { kind: 'warning', reason: String(status) };
}

export function tallyResults(results) {
  const tally = { ok: 0, redirected: 0, warning: 0, broken: 0 };
  for (const result of results) {
    if (Object.hasOwn(tally, result.kind)) tally[result.kind] += 1;
  }
  return { ...tally, exitCode: tally.broken > 0 ? 1 : 0 };
}

function cell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

export function formatMarkdownReport(rows) {
  const tally = tallyResults(rows);
  const lines = [
    '## Source check',
    '',
    '| Result | Count |',
    '| --- | ---: |',
    `| OK | ${tally.ok} |`,
    `| Redirected | ${tally.redirected} |`,
    `| Warning | ${tally.warning} |`,
    `| Broken | ${tally.broken} |`,
    '',
  ];
  const section = (title, kind) => {
    const items = rows.filter((row) => row.kind === kind);
    if (!items.length) return;
    lines.push(`### ${title}`, '', '| Result | System | Source | Reason | URL |', '| --- | --- | --- | --- | --- |');
    for (const row of items) {
      const url = row.finalUrl && row.finalUrl !== row.url ? `${row.url} → ${row.finalUrl}` : row.url;
      lines.push(`| ${cell(row.kind)} | ${cell(row.id)} | ${cell(row.label)} | ${cell(row.reason)} | ${cell(url)} |`);
    }
    lines.push('');
  };
  section('Broken', 'broken');
  section('Warnings', 'warning');
  section('Redirected', 'redirected');
  section('OK', 'ok');
  if (!tally.broken) lines.push('No hard failures (404, 410, or DNS). Warnings are bot-blocks, rate limits, and timeouts.', '');
  return lines.join('\n');
}

const TEXT_LABEL = { ok: 'OK', redirected: 'REDIRECTED', warning: 'WARNING', broken: 'BROKEN' };

export function formatTextReport(rows) {
  const tally = tallyResults(rows);
  const order = { broken: 0, warning: 1, redirected: 2, ok: 3 };
  const lines = rows.slice().sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9) || a.id.localeCompare(b.id)).map((row) => {
    const target = row.finalUrl && row.finalUrl !== row.url ? `${row.url} -> ${row.finalUrl}` : row.url;
    const label = TEXT_LABEL[row.kind] || String(row.kind).toUpperCase();
    return `${label.padEnd(10)} ${String(row.id || '').padEnd(12)} ${String(row.reason || '').padEnd(8)} ${(row.label || '').slice(0, 42).padEnd(42)}  ${target}`;
  });
  lines.push('');
  lines.push(`${rows.length} sources: ${tally.ok} ok, ${tally.redirected} redirected, ${tally.warning} warning, ${tally.broken} broken`);
  return lines.join('\n');
}

function errorDetails(error) {
  const codes = [];
  const names = [];
  const seen = new Set();
  const visit = (err) => {
    if (!err || typeof err !== 'object' || seen.has(err)) return;
    seen.add(err);
    if (err.name) names.push(err.name);
    if (err.code) codes.push(err.code);
    if (err.cause) visit(err.cause);
    if (Array.isArray(err.errors)) for (const item of err.errors) visit(item);
  };
  visit(error);
  return { status: null, redirected: false, finalUrl: '', errorCodes: codes, errorNames: names };
}

async function release(response) {
  try {
    if (response?.body?.cancel) await response.body.cancel();
  } catch {
    // The status line is enough. A cancelled body is not a source failure.
  }
}

export async function probeUrl(url, options = {}) {
  const fetchImpl = options.fetch || globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  const userAgent = options.userAgent ?? USER_AGENT;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { status: null, redirected: false, finalUrl: '', errorCodes: ['ERR_INVALID_URL'], errorNames: ['TypeError'] };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { status: null, redirected: false, finalUrl: '', errorCodes: ['ERR_INVALID_URL'], errorNames: ['TypeError'] };
  }

  const once = async (method) => {
    try {
      const response = await fetchImpl(url, {
        method,
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'User-Agent': userAgent,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      return { response };
    } catch (error) {
      return { error };
    }
  };

  const head = await once('HEAD');
  if (head.error) return errorDetails(head.error);
  const headStatus = head.response.status;
  if (!shouldFallbackToGet(headStatus)) {
    const outcome = {
      status: headStatus,
      redirected: !!head.response.redirected,
      finalUrl: head.response.url || url,
      errorCodes: [],
      errorNames: [],
    };
    await release(head.response);
    return outcome;
  }
  await release(head.response);
  const get = await once('GET');
  if (get.error) return errorDetails(get.error);
  const outcome = {
    status: get.response.status,
    redirected: !!get.response.redirected,
    finalUrl: get.response.url || url,
    errorCodes: [],
    errorNames: [],
  };
  await release(get.response);
  return outcome;
}

async function mapPool(items, limit, fn) {
  if (!items.length) return;
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index;
      index += 1;
      await fn(items[current], current);
    }
  });
  await Promise.all(workers);
}

export async function checkSources(sources, options = {}) {
  const concurrency = options.concurrency ?? CONCURRENCY;
  const cache = new Map();
  const unique = [];
  for (const source of sources) {
    if (cache.has(source.url)) continue;
    cache.set(source.url, null);
    unique.push(source.url);
  }
  await mapPool(unique, concurrency, async (url) => {
    cache.set(url, await probeUrl(url, options));
  });
  return sources.map((source) => {
    const probe = cache.get(source.url) || { status: null, redirected: false, finalUrl: '', errorCodes: [], errorNames: [] };
    return { ...source, finalUrl: probe.finalUrl || '', ...classifyProbe(probe) };
  });
}

function invokedDirectly() {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(path.resolve(entry)).href;
}

async function main() {
  const dataPath = new URL('../tracker/data.json', import.meta.url);
  const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  const sources = collectSources(data);
  console.log(`Checking ${sources.length} sources (${CONCURRENCY} at a time, ${TIMEOUT_MS / 1000}s timeout)`);
  const rows = await checkSources(sources);
  const text = formatTextReport(rows);
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${formatMarkdownReport(rows)}\n`);
  }
  const tally = tallyResults(rows);
  process.exitCode = tally.exitCode;
}

if (invokedDirectly()) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
