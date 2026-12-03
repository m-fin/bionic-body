// node tests/validate-data.mjs -> checks tracker/data.json (exit 0 = valid)
// Every entry needs a known readiness level, the text fields the cards render, and at least one
// dated https source, so the page never shows "undefined" and every claim stays sourced.
// A source date also has to be a real calendar date, not in the future (compared in UTC), and
// its URL cannot repeat on the same entry.
import fs from 'fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DATE_RE = /^\d{4}(-\d{2}(-\d{2})?)?$/;

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

// null means the text is not a real calendar date. Callers check the shape first.
function parseSourceDate(value) {
  const text = String(value ?? '');
  if (!DATE_RE.test(text)) return null;
  const [yearText, monthText, dayText] = text.split('-');
  const year = Number(yearText);
  if (monthText == null) return { year };
  const month = Number(monthText);
  if (month < 1 || month > 12) return null;
  if (dayText == null) return { year, month };
  const day = Number(dayText);
  if (day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

function isFutureSourceDate(parsed, now) {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  const day = now.getUTCDate();
  if (parsed.year > year) return true;
  if (parsed.month == null || parsed.year < year) return false;
  if (parsed.month > month) return true;
  if (parsed.day == null || parsed.month < month) return false;
  return parsed.day > day;
}

export function validateTracker(D, options = {}) {
  const now = options.now instanceof Date && !Number.isNaN(options.now.getTime()) ? options.now : new Date();
  const errs = [];
  const err = (m) => errs.push(m);
  const isDate = (s) => DATE_RE.test(s);
  if (!isDate(D.updated) || D.updated.length !== 10) err(`updated: want YYYY-MM-DD, got ${JSON.stringify(D.updated)}`);
  const levels = Object.keys(D.levels || {}).map(Number);
  if (levels.join() !== '0,1,2,3,4,5') err(`levels: want keys 0-5, got ${levels.join()}`);
  if (!Array.isArray(D.entries) || !D.entries.length) err('entries: missing or empty');
  const ids = new Set(), systems = new Set();
  for (const [i, e] of (D.entries || []).entries()) {
    const at = `entries[${i}] (${e.id || '?'})`;
    for (const k of ['id', 'system', 'type', 'example', 'status', 'bottleneck']) if (typeof e[k] !== 'string' || !e[k].trim()) err(`${at}: ${k} missing`);
    if (!/^[a-z0-9-]+$/.test(e.id || '')) err(`${at}: id should be lowercase-kebab`);
    if (ids.has(e.id)) err(`${at}: duplicate id`); ids.add(e.id);
    if (systems.has(e.system)) err(`${at}: duplicate system "${e.system}"`); systems.add(e.system);
    if (!Number.isInteger(e.level) || !(String(e.level) in (D.levels || {}))) err(`${at}: level ${e.level} is not 0-5`);
    if ('goal' in e && (typeof e.goal !== 'string' || !e.goal.trim())) err(`${at}: goal present but empty`);
    if ('aboveNeck' in e && typeof e.aboveNeck !== 'boolean') err(`${at}: aboveNeck must be true/false`);
    if (!Array.isArray(e.sources) || !e.sources.length) { err(`${at}: needs at least one source`); continue; }
    const seenUrls = new Set();
    for (const [j, s] of e.sources.entries()) {
      if (!s.label || !String(s.label).trim()) err(`${at} source ${j}: label missing`);
      const dateText = String(s.date || '');
      if (!isDate(dateText)) err(`${at} source ${j}: date should be YYYY, YYYY-MM or YYYY-MM-DD, got ${JSON.stringify(s.date)}`);
      else {
        const parsed = parseSourceDate(dateText);
        if (!parsed) err(`${at} source ${j}: date ${dateText} is not a real calendar date`);
        else {
          if (isFutureSourceDate(parsed, now)) err(`${at} source ${j}: date ${dateText} is in the future`);
          if (D.updated && dateText > D.updated) err(`${at} source ${j}: date ${dateText} is after "updated" ${D.updated}`);
        }
      }
      try { if (new URL(s.url).protocol !== 'https:') err(`${at} source ${j}: url should be https`); } catch { err(`${at} source ${j}: bad url ${JSON.stringify(s.url)}`); }
      if (typeof s.url === 'string' && s.url && seenUrls.has(s.url)) err(`${at} source ${j}: duplicate url ${s.url}`);
      if (typeof s.url === 'string' && s.url) seenUrls.add(s.url);
    }
  }
  return errs;
}

function invokedDirectly() {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(path.resolve(entry)).href;
}

if (invokedDirectly()) {
  const D = JSON.parse(fs.readFileSync(new URL('../tracker/data.json', import.meta.url), 'utf8'));
  const errs = validateTracker(D);
  const n = (D.entries || []).length, sum = (D.entries || []).reduce((a, e) => a + (e.level || 0), 0);
  console.log(errs.length ? errs.map((m) => 'FAIL ' + m).join('\n') : `PASS ${n} systems, ${sum}/${n * 5} points (${Math.round(sum / (n * 5) * 100)}% on the meter)`);
  process.exit(errs.length ? 1 : 0);
}
