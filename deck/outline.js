// Pure slide-outline logic for the deck. No DOM, so Node tests and the page
// share one implementation.

const TOGGLE_KEYS = new Set(['g', 'G', 'o', 'O']);
const MOVE_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End']);
const DECK_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'PageDown',
  'PageUp',
  ' ',
  'Enter',
  'Home',
  'End',
  'Backspace',
  'f',
]);
const EDITABLE = new Set(['input', 'textarea', 'select']);

function normalizeLabelText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)));
}

function stripTags(value) {
  return String(value ?? '').replace(/<[^>]*>/g, ' ');
}

function tagNameOf(target) {
  if (!target) return '';
  return String(target.tagName || target.tag || '').toLowerCase();
}

function readSlide(slide) {
  if (!slide || typeof slide !== 'object') return { ariaLabel: '', heading: '' };
  if (typeof slide.getAttribute === 'function') {
    const headingEl = typeof slide.querySelector === 'function' ? slide.querySelector('h1, h2, h3') : null;
    return {
      ariaLabel: slide.getAttribute('aria-label') || '',
      heading: headingEl && headingEl.textContent ? headingEl.textContent : '',
    };
  }
  return {
    ariaLabel: slide.ariaLabel ?? slide['aria-label'] ?? '',
    heading: slide.heading ?? '',
  };
}

export function slideLabel(slide, index) {
  const number = Number.isInteger(index) && index >= 0 ? index + 1 : 1;
  const { ariaLabel, heading } = readSlide(slide);
  const fromAria = normalizeLabelText(ariaLabel);
  if (fromAria) return fromAria;
  const fromHeading = normalizeLabelText(heading);
  if (fromHeading) return fromHeading;
  return `Slide ${number}`;
}

export function outlineItems(slides, currentIndex = -1) {
  if (!Array.isArray(slides)) return [];
  return slides.map((slide, index) => ({
    index,
    number: index + 1,
    label: slideLabel(slide, index),
    current: index === currentIndex,
  }));
}

function attr(attrs, name) {
  const match = String(attrs || '').match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
  if (!match) return '';
  return decodeEntities(match[1] ?? match[2] ?? '');
}

export function slidesFromHtml(html) {
  const source = String(html || '').replace(/<!--[\s\S]*?-->/g, '');
  const slides = [];
  const re = /<section\b([^>]*)>([\s\S]*?)<\/section>/gi;
  let match;
  while ((match = re.exec(source))) {
    const classes = attr(match[1], 'class').split(/\s+/).filter(Boolean);
    if (!classes.includes('slide')) continue;
    const headingMatch = match[2].match(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i);
    const heading = headingMatch ? stripTags(decodeEntities(headingMatch[1])) : '';
    slides.push({
      ariaLabel: attr(match[1], 'aria-label'),
      heading,
    });
  }
  return slides;
}

export function outlineToggleKey(event) {
  if (!event || event.altKey || event.ctrlKey || event.metaKey) return false;
  if (EDITABLE.has(tagNameOf(event.target))) return false;
  return TOGGLE_KEYS.has(event.key);
}

export function clampIndex(index, count) {
  const total = Number.isFinite(count) ? Math.trunc(count) : 0;
  if (total < 1) return 0;
  if (!Number.isFinite(index)) return 0;
  const i = Math.trunc(index);
  if (i < 0) return 0;
  if (i > total - 1) return total - 1;
  return i;
}

export function nextOutlineIndex(index, count, key) {
  const total = Number.isFinite(count) ? Math.trunc(count) : 0;
  if (total < 1) return 0;
  if (key === 'Home') return 0;
  if (key === 'End') return total - 1;
  const onItem = Number.isInteger(index) && index >= 0 && index < total;
  if (key === 'ArrowDown') return onItem ? Math.min(total - 1, index + 1) : 0;
  if (key === 'ArrowUp') return onItem ? Math.max(0, index - 1) : total - 1;
  return onItem ? index : 0;
}

function isActivationKey(key) {
  return key === 'Enter' || key === ' ';
}

export function blocksDeckNavigation(event, outlineOpen) {
  if (!outlineOpen || !event) return false;
  if (event.altKey || event.ctrlKey || event.metaKey) return false;
  return DECK_KEYS.has(event.key);
}

export function outlineAction(event, state = {}) {
  const key = event && event.key;
  const count = state.count ?? 0;
  const index = state.index ?? -1;
  const onItem = !!state.onItem && Number.isInteger(index) && index >= 0;
  if (key === 'Escape') return { type: 'close' };
  if (MOVE_KEYS.has(key)) {
    return { type: 'focus', index: nextOutlineIndex(onItem ? index : -1, count, key) };
  }
  if (isActivationKey(key) && onItem) return { type: 'activate', index };
  if (isActivationKey(key) && state.onControl) return { type: 'ignore' };
  if (blocksDeckNavigation(event, true)) return { type: 'block' };
  return { type: 'ignore' };
}

export function allowDeckPointer(outlineOpen) {
  return !outlineOpen;
}

export function slideHash(index) {
  const n = Number.isFinite(index) ? Math.trunc(index) : 0;
  return `#${n + 1}`;
}

export function jumpTarget(index, count) {
  const clamped = clampIndex(index, count);
  return { index: clamped, hash: slideHash(clamped) };
}
