// node --test tests/validate-data.test.mjs
// Fixture checks for tracker/data.json rules. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validateTracker } from './validate-data.mjs';

const NOW = new Date('2026-12-03T15:00:00Z');

function data(sources, extra = {}, updated = '2026-10-12') {
  return {
    updated,
    levels: {
      0: 'Idea',
      1: 'Lab / animal',
      2: 'First human',
      3: 'Human clinical trials',
      4: 'Approved, limited use',
      5: 'Routine clinical use',
    },
    entries: [
      {
        id: 'heart',
        system: 'Heart',
        type: 'Mechanical',
        example: 'Pump',
        status: 'Approved bridge',
        bottleneck: 'Power',
        level: 4,
        sources,
        ...extra,
      },
    ],
  };
}

const source = (url, date = '2004-10-15', label = 'FDA') => ({ label, date, url });

function messages(sources, extra, now = NOW, updated) {
  return validateTracker(data(sources, extra, updated), { now }).join('\n');
}

test('a dated https source passes', () => {
  assert.deepEqual(validateTracker(data([source('https://example.com/a')]), { now: NOW }), []);
});

test('duplicate source urls in one entry fail', () => {
  const errs = messages([
    source('https://example.com/a', '2004-10-15', 'First'),
    source('https://example.com/a', '2005-01-01', 'Second'),
  ]);
  assert.match(errs, /duplicate url https:\/\/example\.com\/a/);
  const across = validateTracker({
    ...data([source('https://example.com/a')]),
    entries: [
      data([source('https://example.com/shared')]).entries[0],
      {
        ...data([source('https://example.com/shared')]).entries[0],
        id: 'lungs',
        system: 'Lungs',
      },
    ],
  }, { now: NOW });
  assert.equal(across.length, 0);
});

test('source dates in the future fail and today does not', () => {
  const updated = '2026-12-03';
  assert.match(messages([source('https://example.com/a', '2027')], {}, NOW, updated), /2027 is in the future/);
  assert.match(messages([source('https://example.com/a', '2027-01')], {}, NOW, updated), /2027-01 is in the future/);
  assert.match(messages([source('https://example.com/a', '2026-12-04')], {}, NOW, updated), /2026-12-04 is in the future/);
  assert.equal(messages([source('https://example.com/a', '2026')], {}, NOW, updated), '');
  assert.equal(messages([source('https://example.com/a', '2026-12')], {}, NOW, updated), '');
  assert.equal(messages([source('https://example.com/a', '2026-12-03')], {}, NOW, updated), '');
  assert.equal(messages([source('https://example.com/a', '2026-11')], {}, NOW, updated), '');
});

test('malformed source dates fail and real calendar dates pass', () => {
  assert.match(messages([source('https://example.com/a', '2026-13')]), /not a real calendar date/);
  assert.match(messages([source('https://example.com/a', '2026-00')]), /not a real calendar date/);
  assert.match(messages([source('https://example.com/a', '2026-02-31')]), /not a real calendar date/);
  assert.match(messages([source('https://example.com/a', '2026-02-29')]), /not a real calendar date/);
  assert.match(messages([source('https://example.com/a', '1900-02-29')]), /not a real calendar date/);
  assert.match(messages([source('https://example.com/a', 'nope')]), /date should be YYYY/);
  assert.equal(messages([source('https://example.com/a', '2024-02-29')]), '');
  assert.equal(messages([source('https://example.com/a', '2000-02-29')]), '');
  assert.equal(messages([source('https://example.com/a', '2026')]), '');
});

test('existing source rules still fail', () => {
  assert.match(messages([source('http://example.com/a')]), /url should be https/);
  assert.match(messages([]), /needs at least one source/);
  assert.match(messages([source('https://example.com/a', '2026-11-01')]), /after "updated"/);
  const badLevel = data([source('https://example.com/a')]);
  badLevel.entries[0].level = 9;
  assert.match(validateTracker(badLevel, { now: NOW }).join('\n'), /level 9 is not 0-5/);
});

test('tracker/data.json passes', () => {
  const tracker = JSON.parse(fs.readFileSync(new URL('../tracker/data.json', import.meta.url), 'utf8'));
  assert.deepEqual(validateTracker(tracker, { now: NOW }), []);
});
