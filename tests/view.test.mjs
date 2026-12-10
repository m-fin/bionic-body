// node --test tests/view.test.mjs
// Pure view logic: query-string state, slugs, and the tracker's filter/sort.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  parseView,
  serializeView,
  slugify,
  filterEntries,
  sortEntries,
  latestSource,
  readinessSummary,
} from '../tracker/view.js';

const dataPath = new URL('../tracker/data.json', import.meta.url);
const D = JSON.parse(fs.readFileSync(dataPath, 'utf8'));

test('round-trips view state through the query string', () => {
  const states = [
    { q: '', level: 'all', sort: 'level' },
    { q: 'heart', level: 'all', sort: 'level' },
    { q: 'heart', level: '4', sort: 'name' },
    { q: 'a&b=c', level: '2', sort: 'level-asc' },
    { q: 'Eyes / retina', level: '0', sort: 'level' },
    { q: '', level: '0', sort: 'level' },
  ];
  for (const state of states) {
    assert.deepEqual(parseView(serializeView(state)), state);
  }
});

test('omits default search, level, and sort', () => {
  assert.equal(serializeView({ q: '', level: 'all', sort: 'level' }), '');
  assert.equal(serializeView({}), '');
  assert.equal(serializeView({ q: 'heart', level: 'all', sort: 'level' }), '?q=heart');
  assert.equal(serializeView({ q: '', level: '2', sort: 'level' }), '?level=2');
  assert.equal(serializeView({ q: '', level: '0', sort: 'level' }), '?level=0');
  assert.equal(serializeView({ q: '', level: 'all', sort: 'name' }), '?sort=name');
  assert.equal(serializeView({ q: '', level: 'all', sort: 'level-asc' }), '?sort=level-asc');
});

test('example link ?q=heart&level=3&sort=level restores a stable view', () => {
  const view = parseView('?q=heart&level=3&sort=level');
  // 3 is a readiness score inside the "in humans, not approved" group (levels 2–3).
  assert.deepEqual(view, { q: 'heart', level: '2', sort: 'level' });
  assert.deepEqual(parseView(serializeView(view)), view);
  assert.deepEqual(
    parseView('https://m-fin.github.io/bionic-body/tracker/?q=heart&level=3&sort=level#heart'),
    view,
  );
});

test('drops invalid params and keeps an unknown hash out of the query', () => {
  assert.deepEqual(parseView(''), { q: '', level: 'all', sort: 'level' });
  assert.deepEqual(parseView(undefined), { q: '', level: 'all', sort: 'level' });
  assert.deepEqual(parseView('?q=%20%20&level=nope&sort=newest&extra=1'), {
    q: '',
    level: 'all',
    sort: 'level',
  });
  assert.deepEqual(parseView('?level=9&sort='), { q: '', level: 'all', sort: 'level' });
  assert.deepEqual(parseView('?level=3.5&sort=az'), { q: '', level: 'all', sort: 'level' });
  assert.equal(parseView('?q=bad%0Aword%7F').q, 'badword');
  assert.equal(parseView('?q=' + 'x'.repeat(500) + '#heart').q.length, 200);
  assert.deepEqual(parseView('?q=heart#lungs'), { q: 'heart', level: 'all', sort: 'level' });
});

test('accepts readiness scores and sort aliases, ignoring case', () => {
  assert.equal(parseView('?level=5').level, '4');
  assert.equal(parseView('?level=4').level, '4');
  assert.equal(parseView('?level=4-5').level, '4');
  assert.equal(parseView('?level=2').level, '2');
  assert.equal(parseView('?level=3').level, '2');
  assert.equal(parseView('?level=2-3').level, '2');
  assert.equal(parseView('?level=0').level, '0');
  assert.equal(parseView('?level=1').level, '0');
  assert.equal(parseView('?level=0-1').level, '0');
  assert.equal(parseView('?LEVEL=5').level, '4');
  assert.equal(parseView('?LEVEL=ALL').level, 'all');
  assert.equal(parseView('?sort=level-desc').sort, 'level');
  assert.equal(parseView('?sort=LEVEL-ASC').sort, 'level-asc');
  assert.equal(parseView('?SORT=Name').sort, 'name');
});

test('slugify builds stable anchors from system names', () => {
  assert.equal(slugify('Heart'), 'heart');
  assert.equal(slugify('Pancreas / insulin'), 'pancreas-insulin');
  assert.equal(slugify('  Spine / nerve interfaces '), 'spine-nerve-interfaces');
  assert.equal(slugify('Arms / hands'), 'arms-hands');
  assert.equal(slugify('Blood vessels'), 'blood-vessels');
  assert.equal(slugify('Össur Power Knee'), 'ossur-power-knee');
  assert.equal(slugify('???'), '');
});

test('every system in data.json has a unique non-empty slug', () => {
  const slugs = D.entries.map((entry) => slugify(entry.system));
  assert.ok(slugs.length >= 1);
  assert.equal(new Set(slugs).size, slugs.length);
  for (const slug of slugs) {
    assert.match(slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  }
  assert.equal(slugify('Pancreas / insulin'), 'pancreas-insulin');
  assert.ok(slugs.includes('pancreas-insulin'));
  assert.ok(slugs.includes('spine-nerve-interfaces'));
});

test('filter keeps the readiness groups and searches visible card text only', () => {
  const levels = {
    1: 'Lab / animal',
    2: 'First human',
    3: 'Human clinical trials',
    4: 'Approved, limited use',
    5: 'Routine clinical use',
  };
  const entries = [
    { system: 'Heart', type: 'Mechanical', example: 'Pump', status: 'Approved bridge', bottleneck: 'Power', level: 4, sources: [{ label: 'FDA', url: 'https://example.com/secret-token' }] },
    { system: 'Kidneys', type: 'Xeno', example: 'UKidney', status: 'In a trial', bottleneck: 'Rejection', level: 3, goal: 'Commercial 2030', sources: [{ label: 'eGenesis' }] },
    { system: 'Lungs', type: 'Xeno', example: 'Pig lung', status: 'Decedent study', bottleneck: 'Edema', level: 2, sources: [{ label: 'Nature' }] },
    { system: 'Muscles', type: 'Biohybrid', example: 'Hand', status: 'Lab only', bottleneck: 'Fatigue', level: 1, sources: [{ label: 'UTokyo', url: 'https://example.com/not-searchable' }] },
    { system: 'Ears', type: 'Bionic', example: 'Implant', status: 'Routine', bottleneck: 'Music', level: 5, aboveNeck: true, sources: [{ label: 'NIDCD' }] },
  ];

  const ids = (list) => list.map((entry) => entry.system);

  assert.deepEqual(ids(filterEntries(entries, { q: '', level: 'all' }, levels)), ids(entries));
  assert.deepEqual(ids(filterEntries(entries, { q: '   ', level: 'all' }, levels)), ids(entries));
  assert.deepEqual(ids(filterEntries(entries, { q: '', level: '4' }, levels)), ['Heart', 'Ears']);
  assert.deepEqual(ids(filterEntries(entries, { q: '', level: '2' }, levels)), ['Kidneys', 'Lungs']);
  assert.deepEqual(ids(filterEntries(entries, parseView('?level=3'), levels)), ['Kidneys', 'Lungs']);
  assert.deepEqual(ids(filterEntries(entries, { q: '', level: '0' }, levels)), ['Muscles']);
  assert.deepEqual(ids(filterEntries(entries, { q: '', level: 'nope' }, levels)), ids(entries));

  assert.deepEqual(ids(filterEntries(entries, { q: 'HeArT', level: 'all' }, levels)), ['Heart']);
  assert.deepEqual(ids(filterEntries(entries, { q: 'heart', level: '4' }, levels)), ['Heart']);
  assert.deepEqual(ids(filterEntries(entries, { q: 'heart', level: '2' }, levels)), []);
  assert.deepEqual(ids(filterEntries(entries, { q: 'above the neck', level: 'all' }, levels)), ['Ears']);
  assert.deepEqual(ids(filterEntries(entries, { q: 'routine clinical', level: 'all' }, levels)), ['Ears']);
  assert.deepEqual(ids(filterEntries(entries, { q: '2030', level: 'all' }, levels)), ['Kidneys']);
  assert.deepEqual(ids(filterEntries(entries, { q: 'secret-token', level: 'all' }, levels)), []);
  assert.deepEqual(ids(filterEntries(entries, { q: 'not-searchable', level: 'all' }, levels)), []);
  assert.deepEqual(ids(filterEntries(entries, { q: 'utokyo', level: 'all' }, levels)), ['Muscles']);

  assert.deepEqual(entries.map((entry) => entry.system), ['Heart', 'Kidneys', 'Lungs', 'Muscles', 'Ears']);
});

test('sort orders by readiness or name without mutating the input', () => {
  const entries = [
    { system: 'B', level: 2 },
    { system: 'A', level: 4 },
    { system: 'C', level: 2 },
  ];
  assert.deepEqual(sortEntries(entries, 'level').map((entry) => entry.system), ['A', 'B', 'C']);
  assert.deepEqual(sortEntries(entries, 'level-desc').map((entry) => entry.system), ['A', 'B', 'C']);
  assert.deepEqual(sortEntries(entries, 'level-asc').map((entry) => entry.system), ['B', 'C', 'A']);
  assert.deepEqual(sortEntries(entries, 'name').map((entry) => entry.system), ['A', 'B', 'C']);
  assert.deepEqual(sortEntries(entries, 'nope').map((entry) => entry.system), ['A', 'B', 'C']);
  assert.deepEqual(entries.map((entry) => entry.system), ['B', 'A', 'C']);
});

test('filter and sort agree with the readiness groups in data.json', () => {
  const ready = filterEntries(D.entries, { q: '', level: '4' }, D.levels);
  assert.deepEqual(
    ready.map((entry) => entry.id),
    D.entries.filter((entry) => entry.level >= 4).map((entry) => entry.id),
  );

  const mid = filterEntries(D.entries, parseView('?level=3'), D.levels);
  assert.deepEqual(
    mid.map((entry) => entry.id).sort(),
    D.entries.filter((entry) => entry.level === 2 || entry.level === 3).map((entry) => entry.id).sort(),
  );

  const lab = filterEntries(D.entries, { q: '', level: '0' }, D.levels);
  assert.deepEqual(
    lab.map((entry) => entry.id),
    D.entries.filter((entry) => entry.level <= 1).map((entry) => entry.id),
  );

  const visible = (entry) => [
    entry.system,
    entry.type,
    entry.example,
    entry.status,
    entry.bottleneck,
    entry.goal || '',
    D.levels[entry.level],
    entry.aboveNeck ? 'above the neck' : '',
    ...entry.sources.map((source) => source.label),
  ].join(' ').toLowerCase();

  assert.deepEqual(
    filterEntries(D.entries, { q: 'HeArT', level: 'all' }, D.levels).map((entry) => entry.id),
    D.entries.filter((entry) => visible(entry).includes('heart')).map((entry) => entry.id),
  );
  assert.ok(filterEntries(D.entries, { q: 'heart', level: 'all' }, D.levels).some((entry) => entry.id === 'heart'));

  const byLevel = sortEntries(D.entries, 'level');
  for (let i = 1; i < byLevel.length; i++) assert.ok(byLevel[i - 1].level >= byLevel[i].level);
  const byAsc = sortEntries(D.entries, 'level-asc');
  for (let i = 1; i < byAsc.length; i++) assert.ok(byAsc[i - 1].level <= byAsc[i].level);
  const byName = sortEntries(D.entries, 'name').map((entry) => entry.system);
  assert.deepEqual(byName, [...byName].sort((a, b) => a.localeCompare(b)));
  assert.deepEqual(D.entries.map((entry) => entry.id), JSON.parse(fs.readFileSync(dataPath, 'utf8')).entries.map((entry) => entry.id));
});

test('latestSource uses the newest dated source and formats Mon YYYY', () => {
  assert.equal(latestSource(null), null);
  assert.equal(latestSource([]), null);
  assert.equal(latestSource([{ date: 'nope' }, { date: '' }, { date: '2026-13' }, { date: '2026-02-31' }]), null);
  assert.deepEqual(latestSource([{ date: '2024-02-29' }]), { label: 'Feb 2024', datetime: '2024-02-29' });
  assert.deepEqual(
    latestSource([
      { date: '2004-10-15', label: 'old' },
      { date: '2026', label: 'year' },
    ]),
    { label: '2026', datetime: '2026' },
  );
  assert.deepEqual(
    latestSource([
      { date: '2026', label: 'year' },
      { date: '2026-07', label: 'month' },
    ]),
    { label: 'Jul 2026', datetime: '2026-07' },
  );
  assert.deepEqual(
    latestSource([
      { date: '2025-11', label: 'nov' },
      { date: '2026-07-22', label: 'day' },
      { date: '2024-01-02', label: 'old' },
    ]),
    { label: 'Jul 2026', datetime: '2026-07-22' },
  );
  assert.deepEqual(
    latestSource([{ date: '2026-07' }, { date: '2026-07-22' }]),
    { label: 'Jul 2026', datetime: '2026-07-22' },
  );
  assert.deepEqual(latestSource([{ date: '1999-01' }]), { label: 'Jan 1999', datetime: '1999-01' });
  assert.deepEqual(latestSource([{ date: '2026-12-03' }]), { label: 'Dec 2026', datetime: '2026-12-03' });

  const sources = [{ date: '2020-01-01', label: 'kept' }];
  latestSource(sources);
  assert.deepEqual(sources, [{ date: '2020-01-01', label: 'kept' }]);
});

test('search matches the latest source line and still ignores source urls', () => {
  const levels = { 4: 'Approved, limited use' };
  const entries = [
    {
      system: 'Heart',
      type: 'Mechanical',
      example: 'Pump',
      status: 'Approved',
      bottleneck: 'Power',
      level: 4,
      sources: [
        { label: 'FDA', date: '2004-10-15', url: 'https://example.com/secret-token' },
        { label: 'Trial', date: '2026-03', url: 'https://example.com/newer' },
      ],
    },
  ];
  assert.equal(filterEntries(entries, { q: 'mar 2026', level: 'all' }, levels).length, 1);
  assert.equal(filterEntries(entries, { q: 'latest source', level: 'all' }, levels).length, 1);
  assert.equal(filterEntries(entries, { q: 'oct 2004', level: 'all' }, levels).length, 0);
  assert.equal(filterEntries(entries, { q: 'secret-token', level: 'all' }, levels).length, 0);
});

test('readiness summary counts every level and the groups sum to the entry count', () => {
  const levels = {
    0: 'Idea',
    1: 'Lab / animal',
    2: 'First human',
    3: 'Human clinical trials',
    4: 'Approved, limited use',
    5: 'Routine clinical use',
  };
  const entries = [0, 0, 1, 2, 3, 3, 3, 4, 5, 5].map((level, index) => ({
    system: `S${index}`,
    level,
  }));
  const summary = readinessSummary(entries, levels);
  assert.deepEqual(summary.byLevel.map((row) => row.level), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(summary.byLevel.map((row) => row.name), Object.values(levels));
  assert.deepEqual(summary.byLevel.map((row) => row.count), [2, 1, 1, 3, 1, 2]);
  assert.deepEqual(
    summary.groups.map((group) => [group.level, group.name, group.range, group.count]),
    [
      ['4', 'Available now', '4–5', 3],
      ['2', 'In humans, not approved', '2–3', 4],
      ['0', 'Lab or idea', '0–1', 3],
    ],
  );
  assert.equal(summary.groups.reduce((sum, group) => sum + group.count, 0), entries.length);
  assert.equal(summary.byLevel.reduce((sum, row) => sum + row.count, 0), entries.length);
  assert.equal(summary.counted, entries.length);
  for (const group of summary.groups) {
    assert.equal(filterEntries(entries, { level: group.level }, levels).length, group.count);
  }
  const snapshot = JSON.stringify(entries);
  readinessSummary(entries, levels);
  assert.equal(JSON.stringify(entries), snapshot);
});

test('readiness summary counts the full data set, not a search subset', () => {
  const summary = readinessSummary(D.entries, D.levels);
  assert.equal(summary.byLevel.length, 6);
  for (const row of summary.byLevel) {
    assert.equal(row.name, D.levels[String(row.level)]);
    assert.equal(row.count, D.entries.filter((entry) => entry.level === row.level).length);
  }
  assert.equal(summary.groups.reduce((sum, group) => sum + group.count, 0), D.entries.length);
  assert.equal(summary.counted, D.entries.length);
  const searched = filterEntries(D.entries, { q: 'heart', level: 'all' }, D.levels);
  assert.ok(searched.length < D.entries.length);
  assert.equal(summary.counted, D.entries.length);
  for (const group of summary.groups) {
    assert.equal(
      group.count,
      filterEntries(D.entries, { level: group.level }, D.levels).length,
    );
  }
});

test('readiness summary handles empty data and ignores invalid levels', () => {
  const levels = {
    0: 'Idea',
    1: 'Lab / animal',
    2: 'First human',
    3: 'Human clinical trials',
    4: 'Approved, limited use',
    5: 'Routine clinical use',
  };
  for (const entries of [[], null, undefined]) {
    const summary = readinessSummary(entries, levels);
    assert.deepEqual(summary.byLevel.map((row) => row.count), [0, 0, 0, 0, 0, 0]);
    assert.equal(summary.counted, 0);
    assert.equal(summary.groups.reduce((sum, group) => sum + group.count, 0), 0);
  }
  assert.equal(readinessSummary([{ level: 4 }, { level: 1 }], null).counted, 0);
  assert.equal(readinessSummary([{ level: 4 }], {}).counted, 0);

  // Same rejection as validate-data: not an integer, or not a key of levels.
  const mixed = [
    { level: 4 },
    { level: 1 },
    { level: 0 },
    { level: 1.5 },
    { level: '5' },
    { level: '4' },
    { level: 6 },
    { level: 9 },
    { level: -1 },
    { level: null },
    { level: undefined },
    { level: Number.NaN },
    { level: true },
    {},
    null,
    'nope',
  ];
  const summary = readinessSummary(mixed, levels);
  assert.deepEqual(summary.byLevel.map((row) => row.count), [1, 1, 0, 0, 1, 0]);
  assert.equal(summary.counted, 3);
  assert.equal(summary.groups.reduce((sum, group) => sum + group.count, 0), summary.counted);
  assert.equal(summary.groups.find((group) => group.level === '4').count, 1);
  assert.equal(summary.groups.find((group) => group.level === '2').count, 0);
  assert.equal(summary.groups.find((group) => group.level === '0').count, 2);

  const partial = { 0: 'Idea', 1: 'Lab / animal', 2: 'First human', 3: 'Trials', 5: 'Routine' };
  const skipped = readinessSummary([{ level: 4 }, { level: 5 }, { level: 2 }], partial);
  assert.equal(skipped.byLevel.find((row) => row.level === 4).count, 0);
  assert.equal(skipped.byLevel.find((row) => row.level === 5).count, 1);
  assert.equal(skipped.byLevel.find((row) => row.level === 2).count, 1);
  assert.equal(skipped.counted, 2);
  assert.equal(skipped.groups.reduce((sum, group) => sum + group.count, 0), skipped.counted);
});

test('every system in data.json has a latest source label', () => {
  for (const entry of D.entries) {
    const latest = latestSource(entry.sources);
    assert.ok(latest, entry.id);
    assert.match(latest.label, /^(?:[A-Z][a-z]{2} \d{4}|\d{4})$/);
    assert.match(latest.datetime, /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/);
  }
});
