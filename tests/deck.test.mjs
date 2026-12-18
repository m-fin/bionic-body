// node --test tests/deck.test.mjs
// Pure outline logic for the deck: labels, keyboard movement, and index jumps.
// No browser. The page imports the same helpers from deck/outline.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  slideLabel,
  outlineItems,
  slidesFromHtml,
  outlineToggleKey,
  nextOutlineIndex,
  outlineAction,
  blocksDeckNavigation,
  allowDeckPointer,
  jumpTarget,
} from '../deck/outline.js';

const deckUrl = new URL('../deck/index.html', import.meta.url);
const deckHtml = fs.readFileSync(deckUrl, 'utf8');

const DECK_LABELS = [
  'Title',
  'Two paths',
  'Why I care',
  'On sale today',
  'In human trials',
  'Timeline',
  'Bottlenecks',
  'The 3 builders',
  'The twist',
  'The flywheel',
  'Company stack',
  'Master plan',
  "What I'm building now",
  'Close',
];

function cssBlock(source, header) {
  const start = source.indexOf(header);
  assert.ok(start >= 0, `missing ${header}`);
  let depth = 0;
  for (let i = source.indexOf('{', start); i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`unclosed ${header}`);
}

test('slide labels prefer aria-label, then the heading, then Slide N', () => {
  assert.equal(slideLabel({ ariaLabel: '  Two   paths\n' }, 1), 'Two paths');
  assert.equal(
    slideLabel({ ariaLabel: 'Title', heading: 'Ignored heading' }, 0),
    'Title',
  );
  assert.equal(slideLabel({ ariaLabel: '   ', heading: '  Why   I\ncare  ' }, 2), 'Why I care');
  assert.equal(slideLabel({ heading: '' }, 0), 'Slide 1');
  assert.equal(slideLabel(null, 4), 'Slide 5');
  assert.equal(slideLabel({}, 13), 'Slide 14');
  assert.equal(
    slideLabel({
      getAttribute(name) {
        return name === 'aria-label' ? ' ' : '';
      },
      querySelector() {
        return { textContent: 'On sale\ttoday' };
      },
    }, 3),
    'On sale today',
  );
});

test('outline items are 1-based and mark the active slide', () => {
  const items = outlineItems(
    [
      { ariaLabel: 'Title' },
      { heading: 'Fallback heading' },
      {},
    ],
    1,
  );
  assert.deepEqual(items, [
    { index: 0, number: 1, label: 'Title', current: false },
    { index: 1, number: 2, label: 'Fallback heading', current: true },
    { index: 2, number: 3, label: 'Slide 3', current: false },
  ]);
  assert.deepEqual(outlineItems(null), []);
});

test('HTML extraction keeps slide order and ignores other sections', () => {
  const html = `
    <!-- <section class="slide" aria-label="Commented"></section> -->
    <section class="note">Not a slide</section>
    <section class="slide s-title" data-hole="right" aria-label="A &amp; B">
      <h2>Ignored <span>heading</span></h2>
    </section>
    <section class='slide extra'>
      <h3>Hello <span class="o">world</span></h3>
    </section>
    <section class="slide" aria-label="   "><p>No heading</p></section>
  `;
  assert.deepEqual(
    outlineItems(slidesFromHtml(html), 2).map((item) => ({
      number: item.number,
      label: item.label,
      current: item.current,
    })),
    [
      { number: 1, label: 'A & B', current: false },
      { number: 2, label: 'Hello world', current: false },
      { number: 3, label: 'Slide 3', current: true },
    ],
  );
});

test('the published deck outlines all 14 slides by aria-label', () => {
  const items = outlineItems(slidesFromHtml(deckHtml));
  assert.deepEqual(
    items.map((item) => item.label),
    DECK_LABELS,
  );
  assert.deepEqual(
    items.map((item) => item.number),
    DECK_LABELS.map((_, index) => index + 1),
  );
  const current = outlineItems(slidesFromHtml(deckHtml), 8);
  assert.equal(current.find((item) => item.current).label, 'The twist');
});

test('the slide counter is an outline button and the dialog starts hidden', () => {
  assert.match(
    deckHtml,
    /<button id="count" type="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="outline">1 \/ 14<\/button>/,
  );
  assert.match(
    deckHtml,
    /<div id="outline" role="dialog" aria-modal="true" aria-label="Slide outline" hidden>/,
  );
  assert.match(deckHtml, /from '\.\/outline\.js'/);
  assert.match(deckHtml, /outlineToggleKey\(/);
  assert.match(deckHtml, /outlineAction\(/);
  assert.match(deckHtml, /allowDeckPointer\(/);
  assert.match(deckHtml, /jumpTarget\(/);
});

test('print hides the outline and motion is reduced when requested', () => {
  const printCss = cssBlock(deckHtml, '@media print');
  assert.match(printCss, /#outline/);
  assert.match(printCss, /display:\s*none/);
  const reduce = cssBlock(deckHtml, '@media (prefers-reduced-motion:reduce)');
  assert.match(reduce, /#outline/);
  assert.match(reduce, /animation:\s*none/);
  const motionOk = cssBlock(deckHtml, '@media (prefers-reduced-motion:no-preference)');
  assert.match(motionOk, /#outline/);
});

test('g and o toggle the outline unless a modifier is down or a field is focused', () => {
  for (const key of ['g', 'G', 'o', 'O']) {
    assert.equal(outlineToggleKey({ key, target: { tagName: 'BODY' } }), true);
    assert.equal(outlineToggleKey({ key, altKey: true }), false);
    assert.equal(outlineToggleKey({ key, ctrlKey: true }), false);
    assert.equal(outlineToggleKey({ key, metaKey: true }), false);
  }
  for (const tagName of ['INPUT', 'textarea', 'SELECT']) {
    assert.equal(outlineToggleKey({ key: 'g', target: { tagName } }), false);
    assert.equal(outlineToggleKey({ key: 'o', target: { tag: tagName } }), false);
  }
  assert.equal(outlineToggleKey({ key: 'g', target: { tagName: 'BUTTON' } }), true);
  assert.equal(outlineToggleKey({ key: 'ArrowRight' }), false);
  assert.equal(outlineToggleKey(null), false);
});

test('arrow keys, Home, and End move through outline items and stop at the ends', () => {
  const count = DECK_LABELS.length;
  assert.equal(nextOutlineIndex(-1, count, 'ArrowDown'), 0);
  assert.equal(nextOutlineIndex(-1, count, 'ArrowUp'), count - 1);
  assert.equal(nextOutlineIndex(0, count, 'ArrowUp'), 0);
  assert.equal(nextOutlineIndex(0, count, 'ArrowDown'), 1);
  assert.equal(nextOutlineIndex(count - 1, count, 'ArrowDown'), count - 1);
  assert.equal(nextOutlineIndex(count - 1, count, 'ArrowUp'), count - 2);
  assert.equal(nextOutlineIndex(4, count, 'Home'), 0);
  assert.equal(nextOutlineIndex(4, count, 'End'), count - 1);
  assert.equal(nextOutlineIndex(2, 0, 'End'), 0);
});

test('Enter and Space pick the focused slide; Escape closes; deck keys stay put', () => {
  const count = 5;
  assert.deepEqual(outlineAction({ key: 'ArrowDown' }, { index: -1, count, onItem: false }), {
    type: 'focus',
    index: 0,
  });
  assert.deepEqual(outlineAction({ key: 'End' }, { index: 1, count, onItem: true }), {
    type: 'focus',
    index: 4,
  });
  assert.deepEqual(outlineAction({ key: 'Enter' }, { index: 3, count, onItem: true }), {
    type: 'activate',
    index: 3,
  });
  assert.deepEqual(outlineAction({ key: ' ' }, { index: 3, count, onItem: true }), {
    type: 'activate',
    index: 3,
  });
  assert.deepEqual(outlineAction({ key: 'Escape' }, { index: 3, count, onItem: true }), {
    type: 'close',
  });
  assert.deepEqual(outlineAction({ key: ' ' }, { index: -1, count, onItem: false, onControl: true }), {
    type: 'ignore',
  });
  for (const key of ['ArrowLeft', 'ArrowRight', 'PageDown', 'PageUp', 'Home', 'End', 'Backspace', 'f', ' ']) {
    const action = outlineAction({ key }, { index: 1, count, onItem: key === 'Home' || key === 'End' });
    if (key === 'Home' || key === 'End') assert.equal(action.type, 'focus');
    else if (key === ' ') assert.equal(action.type, 'block');
    else assert.deepEqual(action, { type: 'block' });
  }
  assert.equal(outlineAction({ key: 'Enter' }, { index: 1, count, onItem: false, onControl: true }).type, 'ignore');
});

test('deck shortcuts and pointer gestures do not advance while the outline is open', () => {
  for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' ', 'Enter', 'Home', 'End', 'f', 'PageDown', 'Backspace']) {
    assert.equal(blocksDeckNavigation({ key }, true), true, key);
    assert.equal(blocksDeckNavigation({ key }, false), false, key);
  }
  assert.equal(blocksDeckNavigation({ key: 'ArrowRight', altKey: true }, true), false);
  assert.equal(blocksDeckNavigation({ key: 'ArrowLeft', metaKey: true }, true), false);
  assert.equal(blocksDeckNavigation({ key: 'g' }, true), false);
  assert.equal(allowDeckPointer(true), false);
  assert.equal(allowDeckPointer(false), true);
});

test('choosing an outline item jumps to that 1-based hash and clamps the index', () => {
  assert.deepEqual(jumpTarget(0, 14), { index: 0, hash: '#1' });
  assert.deepEqual(jumpTarget(13, 14), { index: 13, hash: '#14' });
  assert.deepEqual(jumpTarget(2.9, 14), { index: 2, hash: '#3' });
  assert.deepEqual(jumpTarget(-4, 14), { index: 0, hash: '#1' });
  assert.deepEqual(jumpTarget(99, 14), { index: 13, hash: '#14' });
  assert.deepEqual(jumpTarget(Number.NaN, 14), { index: 0, hash: '#1' });
  assert.deepEqual(jumpTarget(3, 0), { index: 0, hash: '#1' });
});
