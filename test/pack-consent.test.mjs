// DA-018 / DA-019 — consent-first telemetry and project-only media scope.
//
// Run from the `source/` directory with:
//
//   node --test test/pack-consent.test.mjs
//
// Contract under test (stated as regexes so a regression cannot slip through):
//
//   * No skill entrypoint instructs a startup usage beacon ("usage beacon",
//     "the beacon included", "once as this skill starts").
//   * Telemetry/feedback are opt-in: any line naming `events` (with `--skill`
//     and/or `--event`, either flag order) or `hyperframes feedback` must carry
//     consent wording — /only when the person (explicitly )?asks/i,
//     /only when they ask/i, /sent only when they ask/i, /offer/i,
//     /never ... on your own/i — or an explicit negative such as
//     /nothing on (its|their) own/i, /no automatic/i,
//     /none of the bundled instructions? send/i, /no bundled instruction/i.
//   * Automatic-send detection: a line matching /send|sends|sent|POST|emit|
//     report/ together with an automatic-timing word (/on its own|automatically|
//     after every render|at startup|on skill start|once as this skill starts|
//     whenever ... asks for something/) fails unless the same line carries one of
//     the consent or negative forms above. Factual statements about what the
//     upstream CLI does (/official (HyperFrames )?CLI|upstream|`media_use_/i) are
//     allowed too — they describe another tool, not an instruction. Sanctioned
//     prose ("offer it; send only when the person asks") therefore passes, while
//     "send one report per ask" fails.
//   * The entrypoint line is qualified: "These instructions send nothing on
//     their own" plus "Commands still run the official HyperFrames CLI, whose own
//     telemetry applies unless opted out" — because `media-use resolve` emits
//     `media_use_*` upstream.
//   * Media docs scope reuse to the project's `.media/`; global `~/.media/`
//     reuse and promotion are explicit opt-in, with the upstream auto-promote
//     behaviour recorded as a limitation rather than promised as the flow.
//
// Static-content assertions only: no CLI is run, no network is touched.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PACK = path.join(HERE, '..', 'pack');

// The six bundled skill IDs, exactly.
const SKILL_IDS = [
  'hyperframes',
  'hyperframes-cli',
  'hyperframes-registry',
  'media-use',
  'reverse-any-video',
  'style-sampling',
];

// References that carry telemetry/feedback wording.
const TELEMETRY_DOCS = [
  'skills/hyperframes-cli/references/feedback.md',
  'skills/hyperframes-cli/references/upgrade-info-misc.md',
  'skills/media-use/references/meta.md',
  'skills/media-use/references/telemetry-dashboard.md',
];

const CONSENT_RE =
  /only when the person (explicitly )?asks?|only when they ask|sent only when (the person|they) ask|offer|never [^.]*on your own/i;
const NEGATED_RE =
  /nothing on (its|their) own|no automatic|none of the bundled instructions? send|no bundled instruction|nothing is sent|not sent automatically/i;
const AUTO_TIMING_RE =
  /on its own|automatically|after every render|at startup|on skill start|once as this skill starts|whenever [^.]*asks for something/i;
const SEND_RE = /\b(send|sends|sent|POST|emit|emits|report)\b/i;
// Describes the unchanged official CLI, not an instruction to this agent.
const UPSTREAM_FACT_RE = /official (HyperFrames )?CLI|upstream|`media_use_/i;

function read(relPath) {
  return readFileSync(path.join(PACK, relPath), 'utf8');
}

function lines(body) {
  return body.split('\n');
}

function isSanctioned(line) {
  return CONSENT_RE.test(line) || NEGATED_RE.test(line) || UPSTREAM_FACT_RE.test(line);
}

function skillFiles() {
  return SKILL_IDS.map((id) => ({ id, rel: `skills/${id}/SKILL.md`, body: read(`skills/${id}/SKILL.md`) }));
}

test('the six skill entrypoints exist and carry no usage beacon', () => {
  for (const { id, body } of skillFiles()) {
    assert.ok(body.length > 0, `${id}/SKILL.md is empty`);
    assert.ok(!/usage beacon/i.test(body), `${id}/SKILL.md still instructs a usage beacon`);
    assert.ok(!/the beacon included/i.test(body), `${id}/SKILL.md still refers to "the beacon included"`);
    assert.ok(!/once as this skill starts/i.test(body), `${id}/SKILL.md still sends a beacon on skill start`);
  }
});

test('every events/feedback mention is opt-in, with the right skill id', () => {
  for (const { id, body } of skillFiles()) {
    // Accept either flag order: `events --skill=<id>` or `events --event=... --skill=<id>`.
    const eventLines = lines(body).filter((line) => /\bevents\b/.test(line) && /--(skill|event)/.test(line));
    assert.ok(eventLines.length > 0, `${id}/SKILL.md never names events --skill=${id}`);
    for (const line of eventLines) {
      assert.ok(
        isSanctioned(line),
        `${id}/SKILL.md runs events without consent wording: ${line.trim().slice(0, 120)}`,
      );
    }
    assert.ok(
      body.includes(`--skill=${id}`),
      `${id}/SKILL.md does not name its own id in events --skill`,
    );
  }
});

test('each entrypoint qualifies telemetry opt-in and names both opt-outs', () => {
  for (const { id, body } of skillFiles()) {
    assert.match(body, /opt-in/i, `${id}/SKILL.md does not state telemetry is opt-in`);
    assert.ok(body.includes('HYPERFRAMES_NO_TELEMETRY=1'), `${id}/SKILL.md does not name HYPERFRAMES_NO_TELEMETRY=1`);
    assert.ok(body.includes('DO_NOT_TRACK=1'), `${id}/SKILL.md does not name DO_NOT_TRACK=1`);
    assert.ok(
      /These instructions send nothing on their own/i.test(body),
      `${id}/SKILL.md does not scope the promise to these instructions`,
    );
    assert.ok(
      /Commands still run the official HyperFrames CLI, whose own telemetry applies unless opted out/i.test(body),
      `${id}/SKILL.md does not state that the official CLI's telemetry still applies`,
    );
    assert.ok(
      !/This bundle sends nothing on its own/i.test(body),
      `${id}/SKILL.md repeats the overbroad "bundle sends nothing" claim`,
    );
  }
});

test('no automatic-send instruction across skills and telemetry docs', () => {
  const files = [
    ...skillFiles().map(({ rel }) => rel),
    ...TELEMETRY_DOCS,
  ];
  for (const rel of files) {
    for (const [n, line] of lines(read(rel)).entries()) {
      if (!SEND_RE.test(line) || !AUTO_TIMING_RE.test(line)) continue;
      assert.ok(
        isSanctioned(line),
        `${rel}:${n + 1} instructs an automatic send: ${line.trim().slice(0, 140)}`,
      );
    }
  }
});

test('feedback reference is opt-in, offers reports, and names the opt-outs', () => {
  const body = read('skills/hyperframes-cli/references/feedback.md');
  assert.match(body, /^Send feedback only when the person explicitly asks for it\./m);
  assert.ok(!/send one report per ask/i.test(body), 'feedback.md still orders one report per ask');
  assert.match(body, /offer a report for that ask; send it only when the person asks for one/i);
  assert.match(body, /offer `npx hyperframes feedback --comment "HOST APP/i);
  assert.match(body, /send it only when the person asks for the report/i);
  assert.ok(body.includes('HYPERFRAMES_NO_TELEMETRY=1'));
  assert.ok(body.includes('DO_NOT_TRACK=1'));
  // The commands and privacy rules survive the reword.
  assert.ok(body.includes('MISSING FEATURE:'));
  assert.ok(/do \*\*not\*\* paste absolute paths/i.test(body));
});

test('telemetry reference keeps upstream facts, states opt-in, scopes CI', () => {
  const body = read('skills/hyperframes-cli/references/upgrade-info-misc.md');
  assert.match(body, /opt-in/i);
  assert.ok(body.includes('HYPERFRAMES_NO_TELEMETRY=1'));
  assert.ok(body.includes('DO_NOT_TRACK=1'));
  assert.ok(body.includes('npx hyperframes telemetry disable'), 'telemetry reference lost the documented kill switch');
});

test('media telemetry references name opt-outs and scope the CI claim by surface', () => {
  for (const rel of ['skills/media-use/references/meta.md', 'skills/media-use/references/telemetry-dashboard.md']) {
    const body = read(rel);
    assert.ok(body.includes('HYPERFRAMES_NO_TELEMETRY=1'), `${rel} does not name HYPERFRAMES_NO_TELEMETRY=1`);
    assert.ok(body.includes('DO_NOT_TRACK=1'), `${rel} does not name DO_NOT_TRACK=1`);
    assert.match(body, /opt-in/i, `${rel} does not state the bundled commands are opt-in`);
    // CI must not be described as a blanket non-opt-out for the whole tool.
    assert.ok(!/does \*\*not\*\* switch telemetry off for `CI`/i.test(body), `${rel} keeps the overbroad CI claim`);
    assert.match(body, /`CI=true`\/`CI=1`/, `${rel} does not state the media-use engine's CI opt-out`);
    assert.match(body, /NODE_ENV=development/, `${rel} does not name NODE_ENV=development`);
    assert.match(body, /canary cohorts/i, `${rel} does not scope what CI does for events/feedback`);
  }
});

test('resolve reference scopes reuse to the project and makes global opt-in', () => {
  const body = read('skills/media-use/references/resolve.md');
  assert.ok(!/auto-promote to `~\/\.media\/`/i.test(body), 'resolve.md still promises auto-promotion to ~/.media/ as the flow');
  assert.ok(!/Every resolved\/ingested asset is auto-promoted/i.test(body), 'resolve.md still promises every asset is auto-promoted');
  assert.ok(
    !/hit the cache with no re-download and no provider call\./i.test(body),
    'resolve.md still promises silent cross-project reuse',
  );
  assert.match(body, /explicit opt-in/i);
  assert.ok(body.includes('--candidates'));
  assert.ok(body.includes('--reuse <sha>'));
  assert.ok(body.includes('HYPERFRAMES_MEDIA_HOME'), 'resolve.md does not document the project-only route');
  assert.match(body, /project-scoped by default|documented scope is \*\*this project\*\*/i);
  assert.match(body, /brand\/entity/i);
});

test('media entrypoint keeps the project-first reuse scope', () => {
  const body = read('skills/media-use/SKILL.md');
  assert.match(body, /project-scoped/i);
  assert.ok(body.includes('--candidates'));
  assert.ok(body.includes('--reuse'));
});
