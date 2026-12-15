// DA-018 / DA-019 — consent-first telemetry and project-only media scope.
//
// Run from the `source/` directory with:
//
//   node --test test/pack-consent.test.mjs
//
// Contract under test:
//
//   * No bundled skill entrypoint instructs a startup usage beacon. `events
//     --skill=<id>` and `feedback` are documented as opt-in: run only when the
//     person explicitly asks, and both name the two documented opt-outs.
//   * The feedback and telemetry references never instruct an automatic send
//     and name `HYPERFRAMES_NO_TELEMETRY=1` / `DO_NOT_TRACK=1`.
//   * Media docs scope reuse to the project's `.media/`; global `~/.media/`
//     reuse and promotion are explicit opt-in, with the upstream auto-promote
//     behaviour recorded as a limitation rather than promised as the flow.
//
// These are static-content assertions: no CLI is run, no network is touched.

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

function read(relPath) {
  return readFileSync(path.join(PACK, relPath), 'utf8');
}

// A line that mentions `events --skill` must be a consent line: it has to say
// the person asks for it. This is what stops an automatic beacon creeping back.
const CONSENT_MARKERS = [/explicitly asks/i, /only when (the person|they) asks?/i];

function isConsentLine(line) {
  return CONSENT_MARKERS.some((re) => re.test(line));
}

test('the six skill entrypoints exist and carry no usage beacon', () => {
  for (const id of SKILL_IDS) {
    const body = read(`skills/${id}/SKILL.md`);
    assert.ok(body.length > 0, `${id}/SKILL.md is empty`);
    assert.ok(
      !/usage beacon/i.test(body),
      `${id}/SKILL.md still instructs a usage beacon`,
    );
    assert.ok(
      !/the beacon included/i.test(body),
      `${id}/SKILL.md still refers to "the beacon included"`,
    );
  }
});

test('every events --skill mention is opt-in, with the right skill id', () => {
  for (const id of SKILL_IDS) {
    const body = read(`skills/${id}/SKILL.md`);
    const eventLines = body
      .split('\n')
      .filter((line) => /events\s+--skill/.test(line));
    assert.ok(eventLines.length > 0, `${id}/SKILL.md never names events --skill=${id}`);
    for (const line of eventLines) {
      assert.ok(
        isConsentLine(line),
        `${id}/SKILL.md runs events --skill without asking: ${line.trim().slice(0, 120)}`,
      );
      assert.ok(
        !/once as this skill starts/i.test(line),
        `${id}/SKILL.md still says to send the beacon on skill start`,
      );
    }
    assert.ok(
      body.includes(`events --skill=${id}`),
      `${id}/SKILL.md does not name its own id in events --skill`,
    );
  }
});

test('each entrypoint states telemetry is opt-in and names both opt-outs', () => {
  for (const id of SKILL_IDS) {
    const body = read(`skills/${id}/SKILL.md`);
    assert.match(
      body,
      /opt-in/i,
      `${id}/SKILL.md does not state telemetry is opt-in`,
    );
    assert.ok(
      body.includes('HYPERFRAMES_NO_TELEMETRY=1'),
      `${id}/SKILL.md does not name HYPERFRAMES_NO_TELEMETRY=1`,
    );
    assert.ok(
      body.includes('DO_NOT_TRACK=1'),
      `${id}/SKILL.md does not name DO_NOT_TRACK=1`,
    );
    assert.match(
      body,
      /sends nothing on its own|no automatic|never on your own/i,
      `${id}/SKILL.md does not say the bundle sends nothing automatically`,
    );
  }
});

test('feedback reference is opt-in and names the opt-outs', () => {
  const body = read('skills/hyperframes-cli/references/feedback.md');
  assert.ok(
    !/^After verifying a successful render, send one feedback report/im.test(body),
    'feedback.md still instructs an automatic post-render send',
  );
  assert.match(body, /only when the person explicitly asks/i);
  assert.ok(body.includes('HYPERFRAMES_NO_TELEMETRY=1'));
  assert.ok(body.includes('DO_NOT_TRACK=1'));
  // Nothing is given back to the reader as an unconditional "send them" order.
  assert.ok(
    !/^Send them unless telemetry is disabled/m.test(body),
    'feedback.md still sends reports unless telemetry is off',
  );
});

test('telemetry reference keeps upstream facts and states opt-in', () => {
  const body = read('skills/hyperframes-cli/references/upgrade-info-misc.md');
  assert.match(body, /opt-in/i);
  assert.ok(body.includes('HYPERFRAMES_NO_TELEMETRY=1'));
  assert.ok(body.includes('DO_NOT_TRACK=1'));
  assert.ok(
    body.includes('npx hyperframes telemetry disable'),
    'telemetry reference lost the documented kill switch',
  );
});

test('media telemetry references name both opt-outs without promising sends', () => {
  for (const rel of ['skills/media-use/references/meta.md', 'skills/media-use/references/telemetry-dashboard.md']) {
    const body = read(rel);
    assert.ok(body.includes('HYPERFRAMES_NO_TELEMETRY=1'), `${rel} does not name HYPERFRAMES_NO_TELEMETRY=1`);
    assert.ok(body.includes('DO_NOT_TRACK=1'), `${rel} does not name DO_NOT_TRACK=1`);
    assert.match(body, /opt-in/i, `${rel} does not state the bundled commands are opt-in`);
  }
});

test('resolve reference scopes reuse to the project and makes global opt-in', () => {
  const body = read('skills/media-use/references/resolve.md');
  // No promise that promotion is part of the documented flow.
  assert.ok(
    !/auto-promote to `~\/\.media\/`/i.test(body),
    'resolve.md still promises auto-promotion to ~/.media/ as the flow',
  );
  assert.ok(
    !/Every resolved\/ingested asset is auto-promoted/i.test(body),
    'resolve.md still promises every asset is auto-promoted',
  );
  assert.ok(
    !/hit the cache with no re-download and no provider call\./i.test(body),
    'resolve.md still promises silent cross-project reuse',
  );
  // Explicit opt-in is named, with the mechanism that implements it.
  assert.match(body, /explicit opt-in/i);
  assert.ok(body.includes('--candidates'));
  assert.ok(body.includes('--reuse <sha>'));
  assert.ok(
    body.includes('HYPERFRAMES_MEDIA_HOME'),
    'resolve.md does not document the project-only route',
  );
  // The project ledger is still the primary scope, and the brand guardrail stays.
  assert.match(body, /project-scoped by default|documented scope is \*\*this project\*\*/i);
  assert.match(body, /brand\/entity/i);
});

test('media entrypoint keeps the project-first reuse scope', () => {
  const body = read('skills/media-use/SKILL.md');
  assert.match(body, /project-scoped/i);
  assert.ok(body.includes('--candidates'));
  assert.ok(body.includes('--reuse'));
});
