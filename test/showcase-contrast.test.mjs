// DA-009 / DA-010 / DA-013 — showcase readability tokens and narrow-screen rules.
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
//   * Blue Professional's 13 px cover metadata and the delivery-frame eyebrow
//     (`.gf1 .ey`) read in `var(--muted)`, never in the decorative
//     `var(--light)` (2.68:1 on cream). `--light` itself stays defined.
//   * Code Editorial's upcoming caption words are a single ink/canvas mix, the
//     same percentage in `frame-showcase.html` (`.capdemo .w`) and in
//     `caption-skin.html` (`.caption-word`), and that mix clears 4.5:1 on cream.
//     The skin's literal fallbacks must equal the preset's `--ink` / `--cream`.
//   * Spoken words stay full ink and the active word keeps the coral underline.
//   * Every showcase keeps a narrow-screen block (`760px`, plus the `480px`
//     specimen step) whose `.type-row` stacks in one `minmax(0, 1fr)` track and
//     lets long tokens wrap.
//   * `zoom` is scoped to display-scale specimens only (`spec-xl` markup
//     marker). Body copy (`p`), `.micro`, `.label`, `.eyebrow`, `.tok`, `.m`
//     and blanket `.spec > *` selectors must never be scaled.
//   * Fixed composition geometry (`.frame` sizing, the `16.67cqh` caption band)
//     is never re-declared in a narrow block.
//
// Hex values and mix percentages are parsed out of the files, so a colour or
// token drift fails here instead of passing on a hard-coded expectation.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PACK = path.join(HERE, '..', 'pack');
const PRESETS = path.join(PACK, 'skills', 'hyperframes', 'assets', 'frame-presets');

const RESPONSIVE_SHOWCASES = [
  'blue-professional',
  'biennale-yellow',
  'blockframe',
  'cartesian',
  'daisy-days',
  'code-editorial',
];

// Text that must keep its authored size on a narrow screen — never zoomed.
const UNSCALED_TEXT = ['.micro', '.label', '.eyebrow', '.tok', '.m', 'p', '.spec > *'];

function readPreset(preset, file = 'frame-showcase.html') {
  return readFileSync(path.join(PRESETS, preset, file), 'utf8');
}

/** First CSS rule body for an exact selector, e.g. `.cover .meta { ... }`. */
function ruleBody(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  return match ? match[1] : null;
}

/** Parsed `--token: #rrggbb` values; repeated declarations must agree. */
function tokenHex(css, token) {
  const re = new RegExp(`${token}\\s*:\\s*(#[0-9a-fA-F]{6})`, 'g');
  const values = [...css.matchAll(re)].map((m) => m[1].toLowerCase());
  assert.ok(values.length > 0, `expected ${token} to be defined`);
  const unique = [...new Set(values)];
  assert.equal(unique.length, 1, `${token} is declared with conflicting values: ${unique.join(', ')}`);
  return unique[0];
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16));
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

/** `var(--cap-ink, #141413)` → '#141413'; null when the rule has no fallback. */
function varFallback(body, token) {
  if (!body) return null;
  const match = body.match(new RegExp(`var\\(\\s*${token}\\s*,\\s*(#[0-9a-fA-F]{6})\\s*\\)`));
  return match ? match[1].toLowerCase() : null;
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
function mixRgb(ink, canvas, inkPercent) {
  const p = inkPercent / 100;
  return ink.map((v, i) => Math.round(p * v + (1 - p) * canvas[i]));
}

/** Every `@media (...) { … }` block, brace-matched (not slice-to-EOF). */
function mediaBlocks(css) {
  const blocks = [];
  const open = /@media\s*\(([^)]*)\)\s*\{/g;
  let match;
  while ((match = open.exec(css)) !== null) {
    let i = open.lastIndex;
    let depth = 1;
    while (i < css.length && depth > 0) {
      if (css[i] === '{') depth += 1;
      else if (css[i] === '}') depth -= 1;
      i += 1;
    }
    blocks.push({
      query: match[1].replace(/\s+/g, ' ').trim(),
      body: css.slice(open.lastIndex, i - 1),
    });
    open.lastIndex = i;
  }
  return blocks;
}

/** Flat `selector { declarations }` pairs inside a block body. */
function flatRules(body) {
  return [...body.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selector: m[1].replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim(),
    decls: m[2],
  }));
}

function narrowBlocks(css) {
  return mediaBlocks(css).filter((b) => /max-width:\s*(760|480)px/.test(b.query));
}

function zoomRules(css) {
  return narrowBlocks(css).flatMap((block) =>
    flatRules(block.body)
      .filter((rule) => /(^|[;\s])zoom\s*:/.test(rule.decls))
      .map((rule) => ({ ...rule, query: block.query })),
  );
}

test('blue-professional text tokens use --muted, never --light', () => {
  const css = readPreset('blue-professional');

  const meta = ruleBody(css, '.cover .meta');
  assert.ok(meta, 'expected a `.cover .meta` rule');
  assert.match(meta, /font-size:\s*13px/, 'cover metadata stays 13 px');
  assert.match(meta, /color:\s*var\(--muted\)/, 'cover metadata must read var(--muted)');

  const frameEyebrow = ruleBody(css, '.gf1 .ey');
  assert.ok(frameEyebrow, 'expected a `.gf1 .ey` delivery-frame eyebrow rule');
  assert.match(frameEyebrow, /color:\s*var\(--muted\)/, '.gf1 .ey must read var(--muted)');

  // --light stays a defined token; it is just no longer used for readable text.
  tokenHex(css, '--light');
  assert.match(css, /--light:\s*#9a9a9a/, '--light token must stay defined');
  assert.doesNotMatch(
    css,
    /color:\s*var\(--light\)/,
    'no readable text rule may paint with the 2.68:1 --light token',
  );

  const muted = tokenHex(css, '--muted');
  const canvas = tokenHex(css, '--bg');
  const ratio = contrastRatio(hexToRgb(muted), hexToRgb(canvas));
  assert.ok(
    ratio >= 4.5,
    `${muted} on ${canvas} must clear 4.5:1 (got ${ratio.toFixed(2)}:1)`,
  );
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

  // The skin's literal fallbacks must track the preset's real tokens.
  const ink = hexToRgb(tokenHex(showcase, '--ink'));
  const canvas = hexToRgb(tokenHex(showcase, '--cream'));
  assert.equal(
    varFallback(skinWord, '--cap-ink'),
    tokenHex(showcase, '--ink'),
    'skin --cap-ink fallback must equal the preset --ink',
  );
  assert.equal(
    varFallback(skinWord, '--cap-canvas'),
    tokenHex(showcase, '--cream'),
    'skin --cap-canvas fallback must equal the preset --cream',
  );

  const ratio = contrastRatio(mixRgb(ink, canvas, previewMix), canvas);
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

test('every showcase keeps a narrow-screen type grid with wrapping tokens', () => {
  for (const preset of RESPONSIVE_SHOWCASES) {
    const css = readPreset(preset);
    const blocks = narrowBlocks(css);

    assert.ok(
      blocks.some((b) => b.query === 'max-width: 760px'),
      `${preset}: expected a ` + "'@media (max-width: 760px)'" + ' block',
    );
    assert.ok(
      blocks.some((b) => b.query === 'max-width: 480px'),
      `${preset}: expected a ` + "'@media (max-width: 480px)'" + ' specimen step',
    );

    const narrow = blocks.map((b) => b.body).join('\n');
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

    // The specimen zoom must have something to act on.
    assert.match(css, /class="[^"]*\bspec-xl\b/, `${preset}: display specimens need a spec-xl marker`);
  }
});

test('zoom is scoped to display specimens, never to body copy or labels', () => {
  for (const preset of RESPONSIVE_SHOWCASES) {
    const rules = zoomRules(readPreset(preset));
    assert.ok(rules.length > 0, `${preset}: expected a narrow zoom rule for display specimens`);

    for (const rule of rules) {
      assert.match(
        rule.selector,
        /\.type-row/,
        `${preset}: zoom must be scoped under .type-row (got "${rule.selector}")`,
      );
      assert.match(
        rule.selector,
        /\bspec-xl\b/,
        `${preset}: only display specimens (spec-xl) may zoom (got "${rule.selector}")`,
      );
      for (const unscaled of UNSCALED_TEXT) {
        const escaped = unscaled.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        assert.doesNotMatch(
          rule.selector,
          new RegExp(`(^|[\\s,>])${escaped}($|[\\s,{:])`),
          `${preset}: "${unscaled}" must not be zoomed (got "${rule.selector}")`,
        );
      }
    }
  }
});

test('the fixed frame composition selectors are not re-declared narrow', () => {
  for (const preset of RESPONSIVE_SHOWCASES) {
    const narrow = narrowBlocks(readPreset(preset))
      .map((b) => b.body)
      .join('\n');
    assert.doesNotMatch(
      narrow,
      /(^|\n)\s*\.frame\s*\{/,
      `${preset}: .frame geometry must stay fixed`,
    );
    assert.doesNotMatch(
      narrow,
      /caption-stage|caption-band-height/,
      `${preset}: the 16.67cqh caption band must stay fixed`,
    );
  }
});
