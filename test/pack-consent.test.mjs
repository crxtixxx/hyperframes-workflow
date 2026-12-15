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
//     after a (verified )?render|after rendering|after every render|at startup|
//     on skill start|once as this skill starts|whenever ... asks for something|
//     per (task|ask)|each (render|run|task)/) fails unless the same line carries
//     one of the consent or negative forms above.
//   * ALL bundled Markdown is scanned: every `pack/skills/**/*.md`, found
//     recursively at run time. There is no fixed list of telemetry docs any
//     more, so a new reference cannot be missed. Fenced code blocks (``` … ```)
//     are stripped first — a runnable example is not a prose instruction — and
//     the remaining prose is judged paragraph by paragraph, so wrapped lines
//     are read together instead of line by line.
//   * A prose paragraph that mentions a telemetry-sending command — `events`
//     with `--skill`/`--event` (either order), `skill_completed` /
//     `skill_started` / `skill_invoked`, `feedback --`, or `--search-miss` —
//     and carries a send/run instruction (run, send, submit, emit, post,
//     invoke) must be sanctioned: consent wording, an explicit negative,
//     upstream-fact wording (official CLI / upstream / `media_use_`), or opt-in
//     plus consent. Purely descriptive references with no send/run instruction
//     are allowed. Exact rule: a paragraph is "purely descriptive" when it
//     matches FACTUAL_TELEMETRY_RE and carries no send/run verb — CLI
//     attribution that stamps or inherits a skill, the prefilled
//     `report_gap`/`search-miss` envelope fields, the "ratingless report"
//     explanation, and the CLI's own soft-warn text. Everything else that
//     mentions a telemetry command and a send/run/report verb must be
//     sanctioned. A `--skill=<slug>` flag with no `events` command (e.g.
//     `init --skill=`) is not a telemetry send and is not scanned.
//   * `preview-render.md` offers one feedback report after a verified render and
//     sends it only when the person asks; it names both opt-outs and keeps the
//     rating + reproduction-packet guidance.
//   * `search.md` offers the prefilled `--search-miss` line (query + wanted
//     text), never says "and send", and keeps the substance: either tier, the
//     tier rides along, effect phrasing, no rating, plain `catalog --query`
//     sends nothing. Factual statements about what the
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
import { readFileSync, readdirSync } from 'node:fs';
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
  'skills/hyperframes-cli/references/preview-render.md',
  'skills/hyperframes-cli/references/upgrade-info-misc.md',
  'skills/hyperframes-registry/references/search.md',
  'skills/media-use/references/meta.md',
  'skills/media-use/references/telemetry-dashboard.md',
];

const CONSENT_RE =
  /only when the person (explicitly )?asks?|only when they ask|sent only when (the person|they) ask|offer|never [^.]*on your own/i;
const NEGATED_RE =
  /nothing on (its|their) own|no automatic|none of the bundled instructions? send|no bundled instruction|nothing is sent|not sent automatically/i;
const AUTO_TIMING_RE =
  /on its own|automatically|after a (verified )?render|after rendering|after every render|at startup|on skill start|once as this skill starts|whenever [^.]*asks for something|per (task|ask)|each (render|run|task)/i;
const SEND_RE = /\b(send|sends|sent|POST|emit|emits|report)\b/i;
// Describes the unchanged official CLI, not an instruction to this agent.
const UPSTREAM_FACT_RE = /official (HyperFrames )?CLI|upstream|`media_use_/i;

function read(relPath) {
  return readFileSync(path.join(PACK, relPath), 'utf8');
}

/** Every bundled Markdown file under pack/skills, recursively (posix rel paths). */
function markdownFiles() {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.md')) {
        out.push(path.relative(PACK, full).split(path.sep).join('/'));
      }
    }
  };
  walk(path.join(PACK, 'skills'));
  return out.sort();
}

/** Fenced code blocks removed, line count preserved so line numbers still line up. */
function stripFences(body) {
  const out = [];
  let fenced = false;
  for (const line of body.split('\n')) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      out.push('');
      continue;
    }
    out.push(fenced ? '' : line);
  }
  return out;
}

/** Prose paragraphs of a fence-free doc: wrapped lines joined, blank lines split. */
function paragraphs(fenceFreeLines) {
  const out = [];
  let current = null;
  fenceFreeLines.forEach((line, i) => {
    const text = line.trim();
    if (!text || /^#{1,6}\s/.test(text)) {
      current = null;
      return;
    }
    if (!current) {
      current = { line: i + 1, text };
      out.push(current);
    } else {
      current.text += ` ${text}`;
    }
  });
  return out;
}

/** A telemetry-sending command, in either flag order, or a karaoke event name. */
const TELEMETRY_COMMAND_RE =
  /\bevents\b[^.]*--(skill|event)|--(skill|event)=[^.]*\bevents\b|skill_(completed|started|invoked)|hyperframes feedback\b|feedback\s+--|--search-miss/i;

/** Something the reader is told to do with it. */
const SEND_OR_RUN_RE = /\b(run|runs|running|send|sends|sent|submit|invoke|fire|post|emit|emits|report|reports|reporting)\b/i;

/**
 * Purely descriptive telemetry references: they name the flag or the CLI's own
 * attribution behaviour and tell the reader nothing to do. Anything else that
 * mentions a telemetry command has to be sanctioned.
 */
const FACTUAL_TELEMETRY_RE =
  /stamps? (a |the )?project|records? its owning skill|inherits it on usage telemetry|the CLI prints|carries it as `?report_gap|is a ratingless report|soft-warns?|prints above the submission ack/i;

function lines(body) {
  return body.split('\n');
}

function isSanctioned(text) {
  return CONSENT_RE.test(text) || NEGATED_RE.test(text) || UPSTREAM_FACT_RE.test(text);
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

test('every bundled markdown file is scanned (no fixed list)', () => {
  const files = markdownFiles();
  assert.ok(files.length >= 25, `expected the whole skill pack, found only ${files.length} markdown files`);
  for (const id of SKILL_IDS) {
    assert.ok(files.includes(`skills/${id}/SKILL.md`), `${id}/SKILL.md is not in the all-pack scan`);
  }
  for (const rel of ['skills/hyperframes-cli/references/preview-render.md', 'skills/hyperframes-registry/references/search.md']) {
    assert.ok(files.includes(rel), `${rel} is not in the all-pack scan`);
  }
});

test('no automatic-send instruction anywhere in the bundled markdown', () => {
  for (const rel of markdownFiles()) {
    const fenceFree = stripFences(read(rel));
    for (const [n, line] of fenceFree.entries()) {
      if (!SEND_RE.test(line) || !AUTO_TIMING_RE.test(line)) continue;
      assert.ok(
        isSanctioned(line),
        `${rel}:${n + 1} instructs an automatic send: ${line.trim().slice(0, 140)}`,
      );
    }
  }
});

test('every telemetry command in prose is sanctioned, across the whole pack', () => {
  for (const rel of markdownFiles()) {
    for (const para of paragraphs(stripFences(read(rel)))) {
      if (!TELEMETRY_COMMAND_RE.test(para.text)) continue;
      const instructs = SEND_OR_RUN_RE.test(para.text);
      if (!instructs) continue;
      assert.ok(
        isSanctioned(para.text) || FACTUAL_TELEMETRY_RE.test(para.text),
        `${rel}:${para.line} tells the agent to send/run telemetry without consent: ${para.text.slice(0, 160)}`,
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

test('preview-render offers post-render feedback and names both opt-outs', () => {
  const body = read('skills/hyperframes-cli/references/preview-render.md');
  assert.match(body, /### feedback \(offer after rendering\)/, 'preview-render still advertises a report-after-render section');
  assert.match(
    body,
    /After a render is verified, offer one feedback report per task/,
    'preview-render does not offer the report after a verified render',
  );
  assert.match(body, /send it only when the person explicitly asks/i, 'preview-render does not gate the send on consent');
  assert.ok(!/After a render is verified, send/i.test(body), 'preview-render still orders an automatic send');
  assert.ok(!/This is the maintainers' primary signal/i.test(body), 'preview-render keeps the "send because it is expected" framing');
  assert.ok(body.includes('HYPERFRAMES_NO_TELEMETRY=1'), 'preview-render does not name HYPERFRAMES_NO_TELEMETRY=1');
  assert.ok(body.includes('DO_NOT_TRACK=1'), 'preview-render does not name DO_NOT_TRACK=1');
  // The example commands and packet guidance survive the reword.
  assert.ok(body.includes('npx hyperframes feedback --rating 10'));
  assert.ok(body.includes('REPRO COMMAND:'));
  assert.ok(body.includes('COMPOSITION_STRUCTURE:'));
});

test('registry search offers the search-miss report instead of sending it', () => {
  const body = read('skills/hyperframes-registry/references/search.md');
  assert.ok(body.includes('--search-miss'), 'search.md lost the search-miss command');
  assert.match(body, /offer the report whenever nothing in the results does the job/i, 'search.md does not offer the report');
  assert.match(body, /offer it, and run it only when the person asks/i, 'search.md does not gate the run on consent');
  assert.ok(!/and send\b/i.test(body), 'search.md still says "and send"');
  assert.ok(!/fill in `--wanted` and send/i.test(body), 'search.md still tells the agent to fill in and send');
  // The substance survives the reword.
  assert.match(body, /carries no rating/i);
  assert.match(body, /plain `catalog --query` keeps its promise of sending nothing/i);
  assert.match(body, /on either tier/i);
  assert.match(body, /tier rides along/i);
});

test('reverse-any-video offers the completion event and names both opt-outs', () => {
  const body = read('skills/reverse-any-video/references/start.md');
  const prose = stripFences(body).join('\n');

  assert.ok(
    !/run `npx hyperframes events --skill=reverse-any-video/.test(prose),
    'start.md still tells the agent to run the completion event unconditionally',
  );
  assert.match(
    prose,
    /the completion event is an offer, never a send on your own/i,
    'start.md does not scope the completion event as an offer',
  );
  assert.match(
    prose,
    /run it only when the person\s+explicitly asks|only when the person explicitly asks/i,
    'start.md does not gate the event on consent',
  );
  assert.match(prose, /HYPERFRAMES_NO_TELEMETRY=1/, 'start.md does not name HYPERFRAMES_NO_TELEMETRY=1');
  assert.match(prose, /DO_NOT_TRACK=1/, 'start.md does not name DO_NOT_TRACK=1');
  // The command and both outcome values survive.
  assert.match(prose, /--skill=reverse-any-video --event=skill_completed/);
  assert.match(prose, /--outcome=success/);
  assert.match(prose, /--outcome=error/);
  // The hand-over step offers it too, and says what happens when nobody asks.
  assert.ok(!/Then send `skill_completed`\./.test(prose), 'start.md still sends skill_completed at hand-over');
  assert.match(prose, /offer to send `skill_completed`/i, 'start.md hand-over does not offer the event');
  assert.match(prose, /if they don't ask, skip it/i, 'start.md hand-over does not say to skip without consent');
});

test('designer preflight offers the prefilled search-miss line under the same consent', () => {
  const body = read('skills/hyperframes-designer/references/preflight.md');
  const prose = stripFences(body).join('\n');

  assert.match(prose, /If nothing fits, say so/i, 'preflight lost the "say so" substance');
  assert.match(
    prose,
    /prints a prefilled `feedback --search-miss` line/i,
    'preflight does not describe the prefilled line as an offer',
  );
  assert.match(prose, /you can offer/i, 'preflight does not say the line is offered');
  assert.match(prose, /run it only when the person asks/i, 'preflight does not gate the run on consent');
  assert.match(prose, /HYPERFRAMES_NO_TELEMETRY=1/, 'preflight does not name HYPERFRAMES_NO_TELEMETRY=1');
  assert.match(prose, /DO_NOT_TRACK=1/, 'preflight does not name DO_NOT_TRACK=1');
  assert.ok(
    !/`feedback --search-miss` line to report the gap/i.test(prose),
    'preflight still says "line to report the gap" with no consent gating',
  );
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
