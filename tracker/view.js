// Pure tracker view logic: query string, slugs, filter, sort, source freshness,
// and readiness counts. No DOM, so Node tests and the page share one implementation.

const MAX_QUERY = 200;

// Readiness filter groups match the Show menu: 4–5, 2–3, and 0–1.
const LEVEL_BUCKET = {
  all: 'all',
  '0': '0',
  '1': '0',
  '0-1': '0',
  '2': '2',
  '3': '2',
  '2-3': '2',
  '4': '4',
  '5': '4',
  '4-5': '4',
};

const SORTS = {
  level: 'level',
  'level-desc': 'level',
  'level-asc': 'level-asc',
  name: 'name',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

// Newest known source date. A month in a year is newer than a year-only date in
// that same year, and a later year beats both. Year-only dates stay as the year
// so the card does not invent a month.
export function latestSource(sources) {
  if (!Array.isArray(sources)) return null;
  let best = null;
  let bestKey = '';
  for (const source of sources) {
    const text = String(source?.date ?? '');
    const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(text);
    if (!match) continue;
    const year = Number(match[1]);
    const month = match[2] == null ? null : Number(match[2]);
    const day = match[3] == null ? null : Number(match[3]);
    if (month != null && (month < 1 || month > 12)) continue;
    if (day != null && (month == null || day < 1 || day > daysInMonth(year, month))) continue;
    const key = [
      String(year).padStart(4, '0'),
      month == null ? '00' : String(month).padStart(2, '0'),
      day == null ? '00' : String(day).padStart(2, '0'),
    ].join('-');
    if (key <= bestKey) continue;
    bestKey = key;
    best = {
      label: month == null ? String(year) : `${MONTHS[month - 1]} ${year}`,
      datetime: text,
    };
  }
  return best;
}

export function slugify(name) {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizeQuery(value) {
  if (value == null) return '';
  return String(value).replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, MAX_QUERY);
}

function normalizeLevel(value) {
  if (value == null) return 'all';
  return LEVEL_BUCKET[String(value).trim().toLowerCase()] || 'all';
}

function normalizeSort(value) {
  if (value == null) return 'level';
  return SORTS[String(value).trim().toLowerCase()] || 'level';
}

function param(params, name) {
  for (const [key, value] of params) {
    if (key.toLowerCase() === name) return value;
  }
  return null;
}

function searchParamsFrom(input) {
  if (input == null) return new URLSearchParams();
  if (typeof input !== 'string') {
    if (typeof input.search === 'string') return new URLSearchParams(input.search);
    return new URLSearchParams();
  }
  const trimmed = input.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      return new URL(trimmed).searchParams;
    } catch {
      return new URLSearchParams();
    }
  }
  const bare = trimmed.startsWith('?') ? trimmed.slice(1) : trimmed;
  const hashAt = bare.indexOf('#');
  return new URLSearchParams(hashAt === -1 ? bare : bare.slice(0, hashAt));
}

export function parseView(input) {
  const params = searchParamsFrom(input);
  return {
    q: normalizeQuery(param(params, 'q')),
    level: normalizeLevel(param(params, 'level')),
    sort: normalizeSort(param(params, 'sort')),
  };
}

export function serializeView(view = {}) {
  const params = new URLSearchParams();
  const q = normalizeQuery(view.q);
  const level = normalizeLevel(view.level);
  const sort = normalizeSort(view.sort);
  if (q) params.set('q', q);
  if (level !== 'all') params.set('level', level);
  if (sort !== 'level') params.set('sort', sort);
  const serialized = params.toString();
  return serialized ? `?${serialized}` : '';
}

// Same fields a reader can see on the card. URLs and JSON keys stay out, so
// "url" or "level" do not match every entry.
export function searchText(entry, levels = {}) {
  const sources = Array.isArray(entry.sources) ? entry.sources.map((source) => source.label) : [];
  const latest = latestSource(entry.sources);
  return [
    entry.system,
    entry.type,
    entry.example,
    entry.status,
    entry.bottleneck,
    entry.goal || '',
    levels?.[entry.level],
    entry.aboveNeck ? 'above the neck' : '',
    ...sources,
    latest ? `latest source ${latest.label}` : '',
  ].join(' ').toLowerCase();
}

function matchesLevel(entryLevel, filter) {
  if (filter === '4') return entryLevel >= 4;
  if (filter === '2') return entryLevel >= 2 && entryLevel <= 3;
  if (filter === '0') return entryLevel <= 1;
  return true;
}

export function filterEntries(entries, view = {}, levels) {
  const level = normalizeLevel(view.level);
  const q = normalizeQuery(view.q).toLowerCase();
  return entries.filter((entry) => {
    if (!matchesLevel(entry.level, level)) return false;
    if (!q) return true;
    return searchText(entry, levels).includes(q);
  });
}

export function sortEntries(entries, sort) {
  const mode = normalizeSort(sort);
  return entries.slice().sort((a, b) => {
    if (mode === 'name') return a.system.localeCompare(b.system);
    if (mode === 'level-asc') return a.level - b.level;
    return b.level - a.level;
  });
}

// Same rule as validate-data: a level counts only when it is an integer key of
// the levels map. Scores outside 0–5 are not part of the summary.
function isCountedLevel(level, levels) {
  return Number.isInteger(level) && level >= 0 && level <= 5 && String(level) in (levels || {});
}

// Counts for the whole data set. Search and the readiness filter do not apply.
export function readinessSummary(entries, levels = {}) {
  const counts = [0, 0, 0, 0, 0, 0];
  const list = Array.isArray(entries) ? entries : [];
  for (const entry of list) {
    const level = entry?.level;
    if (!isCountedLevel(level, levels)) continue;
    counts[level] += 1;
  }
  const byLevel = counts.map((count, level) => ({
    level,
    name: levels?.[String(level)] == null ? '' : String(levels[String(level)]),
    count,
  }));
  const groups = [
    { level: '4', name: 'Available now', range: '4–5', count: counts[4] + counts[5] },
    { level: '2', name: 'In humans, not approved', range: '2–3', count: counts[2] + counts[3] },
    { level: '0', name: 'Lab or idea', range: '0–1', count: counts[0] + counts[1] },
  ];
  const counted = counts.reduce((sum, count) => sum + count, 0);
  return { byLevel, groups, counted };
}
