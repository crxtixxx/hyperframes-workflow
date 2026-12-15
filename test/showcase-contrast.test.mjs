// DA-009 / DA-010 / DA-013 — showcase readability tokens.
//
// Run from the `source/` directory with:
//
//   node --test test/showcase-contrast.test.mjs
//
// These are static-content assertions over the bundled frame-preset showcase
// pages: no browser, no network, no CLI.
//
// Contract under test:
//
//   * Blue Professional's 13 px cover metadata reads in `var(--muted)`
//     (#6b6b6b, 5.08:1 on #fdfae7), never in the decorative `var(--light)`
//     (#9a9a9a, 2.68:1). `--light` itself is untouched.
//   * Code Editorial's upcoming caption words are a single ink/canvas mix, the
//     same percentage in `frame-showcase.html` (`.capdemo .w`) and in
//     `caption-skin.html` (`.caption-word`), and that mix clears 4.5:1 on cream.
//   * Spoken words stay full ink and the active word keeps the coral underline.
//   * The five responsive showcase grids keep a narrow-screen stack with
//     `minmax(0, 1fr)` tracks and token wrapping, so the pages do not scroll
//     horizontally at 320 CSS px.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PACK = path.join(HERE, '..', 'pack');
const PRESETS = path.join(PACK, 'skills', 'hyperframes', 'assets', 'frame-presets');

// The audited cream/ink pair the caption mix is measured against.
const INK = [0x14, 0x14, 0x13];
const CANVAS = [0xfa, 0xf9, 0xf5];

const RESPONSIVE_SHOWCASES = [
  'blue-professional',
  'biennale-yellow',
  'blockframe',
  'cartesian',
  'daisy-days',
  'code-editorial',
];

function readPreset(preset, file = 'frame-showcase.html') {
  return readFileSync(path.join(PRESETS, preset, file), 'utf8');
}

/** First CSS rule body for an exact selector, e.g. `.cover .meta { ... }`. */
function ruleBody(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  return match ? match[1] : null;
}

/** First percentage inside the rule's `color-mix(in srgb, …)` — the ink share. */
function mixPercent(body) {
  if (!body) return null;
  const start = body.indexOf('color-mix(');
  if (start === -1) return null;
  const mix = body.slice(start);
  const match = mix.match(/(\d+(?:\.\d+)?)%/);
  return match ? Number(match[1]) : null;
}

function channelLuminance(value) {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(rgb) {
  return (
    0.2126 * channelLuminance(rgb[0]) +
    0.7152 * channelLuminance(rgb[1]) +
    0.0722 * channelLuminance(rgb[2])
  );
}

function contrastRatio(a, b) {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** color-mix in srgb, opaque ink N% over opaque canvas. */
function mixRgb(inkPercent) {
  const p = inkPercent / 100;
  return INK.map((v, i) => Math.round(p * v + (1 - p) * CANVAS[i]));
}

test('blue-professional cover metadata uses --muted, not --light', () => {
  const css = readPreset('blue-professional');
  const body = ruleBody(css, '.cover .meta');
  assert.ok(body, 'expected a `.cover .meta` rule');
  assert.match(body, /font-size:\s*13px/, 'cover metadata stays 13 px');
  assert.match(body, /color:\s*var\(--muted\)/, 'cover metadata must read var(--muted)');
  assert.doesNotMatch(body, /var\(--light\)/, 'cover metadata must not read var(--light)');

  // --light stays a global token; only this rule was re-scoped.
  assert.match(css, /--light:\s*#9a9a9a/, '--light token must stay defined');
  assert.match(css, /--muted:\s*#6b6b6b/, '--muted token must stay #6b6b6b');

  const ratio = contrastRatio([0x6b, 0x6b, 0x6b], [0xfd, 0xfa, 0xe7]);
  assert.ok(ratio >= 4.5, `muted on cream must clear 4.5:1 (got ${ratio.toFixed(2)}:1)`);
});

test('code-editorial upcoming caption keeps one synced mix in preview and skin', () => {
  const showcase = readPreset('code-editorial');
  const skin = readPreset('code-editorial', 'caption-skin.html');

  const previewWord = ruleBody(showcase, '.capdemo .w');
  const skinWord = ruleBody(skin, '.caption-word');
  assert.ok(previewWord, 'expected a `.capdemo .w` rule in frame-showcase.html');
  assert.ok(skinWord, 'expected a `.caption-word` rule in caption-skin.html');

  const previewMix = mixPercent(previewWord);
  const skinMix = mixPercent(skinWord);
  assert.ok(previewMix !== null, 'preview upcoming word must declare a color-mix');
  assert.ok(skinMix !== null, 'skin upcoming word must declare a color-mix');
  assert.equal(
    previewMix,
    skinMix,
    `preview (${previewMix}%) and skin (${skinMix}%) must use the same ink mix`,
  );
  assert.ok(previewMix >= 60, `upcoming ink mix must be >= 60% (got ${previewMix}%)`);
  assert.ok(previewMix <= 65, `upcoming ink mix must be <= 65% (got ${previewMix}%)`);

  const ratio = contrastRatio(mixRgb(previewMix), CANVAS);
  assert.ok(
    ratio >= 4.5,
    `${previewMix}% ink on cream must clear 4.5:1 (got ${ratio.toFixed(2)}:1)`,
  );

  // Spoken words stay full ink; the active word keeps the coral underline.
  assert.match(
    ruleBody(showcase, '.capdemo .w.spoken') || '',
    /color:\s*var\(--cap-ink\)/,
    'spoken preview words stay full ink',
  );
  const activePreview = ruleBody(showcase, '.capdemo .w.active') || '';
  assert.match(activePreview, /color:\s*var\(--cap-ink\)/, 'active preview word stays full ink');
  assert.match(
    activePreview,
    /border-bottom:[^;]*var\(--cap-accent\)/,
    'active preview word keeps the coral underline',
  );
  assert.match(
    ruleBody(skin, '.caption-word.is-spoken') || '',
    /color:\s*var\(--cap-ink/,
    'spoken skin words stay full ink',
  );
  const activeSkin = ruleBody(skin, '.caption-word.is-active') || '';
  assert.match(activeSkin, /color:\s*var\(--cap-ink/, 'active skin word stays full ink');
  assert.match(
    activeSkin,
    /border-bottom:[^;]*var\(--cap-accent/,
    'active skin word keeps the coral underline',
  );
});

test('the six showcases keep their narrow-screen type grid', () => {
  for (const preset of RESPONSIVE_SHOWCASES) {
    const css = readPreset(preset);

    const media = css.indexOf('@media (max-width: 760px)');
    assert.ok(media > -1, `${preset}: expected a ` + "'@media (max-width: 760px)'" + ' block');

    const narrow = css.slice(media);
    assert.match(
      narrow,
      /\.type-row\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/,
      `${preset}: .type-row must stack in one minmax(0, 1fr) track`,
    );
    assert.match(
      narrow,
      /overflow-wrap:\s*anywhere/,
      `${preset}: long typography tokens must be allowed to wrap`,
    );
    assert.match(narrow, /min-width:\s*0/, `${preset}: grid children must be allowed to shrink`);
  }
});

test('the fixed frame composition selectors are not re-declared narrow', () => {
  for (const preset of RESPONSIVE_SHOWCASES) {
    const css = readPreset(preset);
    const media = css.slice(css.indexOf('@media (max-width: 760px)'));
    assert.doesNotMatch(media, /(^|\n)\s*\.frame\s*\{/, `${preset}: .frame geometry must stay fixed`);
    assert.doesNotMatch(
      media,
      /caption-stage|caption-band-height/,
      `${preset}: the 16.67cqh caption band must stay fixed`,
    );
  }
});
