// DA-016 — narration budget regression tests (offline, mocked, no credentials).
//
// Run from the repository root with:
//
//   node --test test/narration-budget.test.mjs
//
// Contract under test: direct remote narration (HeyGen, Gemini, ElevenLabs)
// must refuse under the SELECTED project's `.hyperframes/credit-limit.json`
// even when the launch CWD is a different directory —
//
//   * audio.mjs: `--hyperframes <project>` selects the canonical project.
//   * heygen-tts.mjs: `--project <existing project>` selects it; the default
//     is the caller's CWD; relative text/output stay relative to the caller.
//   * A capped project holds `{"credits": 0}`. Direct HeyGen / Gemini /
//     ElevenLabs cannot be priced against that cap, so they must report the
//     inability and send NO billable calls — not even a voice-catalog fetch
//     when preparing a generation.
//   * Standalone `--list` is not synthesis: it still lists under a cap.
//   * An uncapped, explicitly authorized run must still dispatch (control):
//     exactly one mocked HeyGen speech POST, a synthetic refusal returned,
//     no audio download — so an all-zero mock log can never pass falsely.
//
// Every child runs under `node --import` with a fixture preload that replaces
// global fetch and patches child_process spawn/spawnSync (syncBuiltinESMExports),
// so NO provider network and NO external program (npx / ffprobe / Python) is ever
// reached; every dispatch is appended to fixture-only logs inside the sandbox.
// Children get an allowlisted environment (PATH + Windows runtime keys only),
// their own HOME (no live ~/.hyperframes), and synthetic shell credentials.
//
// On the unfixed runtime these tests are expected RED for the capped cases
// (the old code dispatches to the mock or misses the cap) and GREEN for the
// controls. Nothing here deletes permanently: on success the fixture root is
// moved to the Trash when available, otherwise retained and printed.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { after, test } from 'node:test';
import { creditLimit } from '../pack/skills/media-use/scripts/lib/credit-limit.mjs';

const REPO_ROOT = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const ENGINE = path.join(REPO_ROOT, 'pack/skills/media-use/audio/scripts/audio.mjs');
const HEYGEN_TTS = path.join(REPO_ROOT, 'pack/skills/media-use/audio/scripts/heygen-tts.mjs');

// Fixture roots live under the pre-approved temp area, realpath-resolved so
// project-path checks inside the engine stay inside it.
const TMP_BASE = path.join(realpathSync(os.tmpdir()), 'opencode');
mkdirSync(TMP_BASE, { recursive: true });
const TEMP_ROOT = realpathSync(mkdtempSync(path.join(TMP_BASE, 'narration-budget-test-')));

// ---------------------------------------------------------------------------
// Mock preload: the only place fetch / child_process may be reached.
// ---------------------------------------------------------------------------

const MOCK_PRELOAD = `
import { appendFileSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { EventEmitter } from 'node:events';

const fetchLog = process.env.HYPERFRAMES_TEST_FETCH_LOG;
const spawnLog = process.env.HYPERFRAMES_TEST_SPAWN_LOG;
if (!fetchLog || !spawnLog) {
  throw new Error('narration-budget mock preload needs HYPERFRAMES_TEST_FETCH_LOG and HYPERFRAMES_TEST_SPAWN_LOG');
}
const record = (file, row) => appendFileSync(file, JSON.stringify(row) + '\\n');

// Synthetic provider refusal: a billing-shaped failure with no audio_url, so a
// dispatching caller can never produce a download or a WAV from this mock.
const REFUSAL_BODY = JSON.stringify({ error: { message: 'synthetic mock refusal: budget exhausted' } });
const json = (body, status) => new Response(body, { status, headers: { 'content-type': 'application/json' } });

globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : (input && input.url) || String(input);
  const method = String(init.method || (input && input.method) || 'GET').toUpperCase();
  record(fetchLog, { method, url });
  if (url.includes('/voices/speech')) return json(REFUSAL_BODY, 402);
  if (url.includes('/voices')) {
    return json(JSON.stringify({ data: [
      { voice_id: 'mock-voice-fr', name: 'Mock FR', language: 'French' },
      { voice_id: 'mock-voice-en', name: 'Mock EN', language: 'English' },
    ] }), 200);
  }
  if (url.includes('generativelanguage.googleapis.com')) return json(REFUSAL_BODY, 402);
  // Anything else (an audio download, an unknown endpoint) is logged and refused.
  return json(JSON.stringify({ error: { message: 'synthetic mock: unexpected fetch' } }), 404);
};

const req = createRequire(import.meta.url);
const cp = req('node:child_process');
cp.spawn = (cmd, args) => {
  record(spawnLog, { fn: 'spawn', cmd: String(cmd), args: Array.isArray(args) ? args.map(String) : [] });
  const child = new EventEmitter();
  child.stdout = null;
  child.stderr = null;
  child.stdin = null;
  child.pid = process.pid;
  setImmediate(() => child.emit('exit', 127));
  return child;
};
cp.spawnSync = (cmd, args) => {
  record(spawnLog, { fn: 'spawnSync', cmd: String(cmd), args: Array.isArray(args) ? args.map(String) : [] });
  return {
    pid: process.pid, status: 127, signal: null,
    output: [null, '', ''], stdout: '', stderr: '',
  };
};
syncBuiltinESMExports();
`;

const PRELOAD_PATH = path.join(TEMP_ROOT, 'mock-provider-preload.mjs');
writeFileSync(PRELOAD_PATH, MOCK_PRELOAD);
const PRELOAD_HREF = pathToFileURL(PRELOAD_PATH).href;

// ---------------------------------------------------------------------------
// The refusal this suite accepts: the committed refuseUnderLimit wording
// ("cannot be priced … credit limit") plus close variants. Exact wording and
// exit convention are deliberately not pinned; a refusal reported through the
// CLI (non-zero exit or an anomaly line) carries one of these.
// ---------------------------------------------------------------------------

const REFUSAL_REASON = /credit.?limit|can'?t be priced|cannot be priced|can'?t price|cannot price/i;

// ---------------------------------------------------------------------------
// Diagnostics and runners
// ---------------------------------------------------------------------------

function diagnostics(res) {
  const status = res.status === null ? 'null' : String(res.status);
  const signal = res.signal ? `, signal: ${res.signal}` : '';
  const error = res.error ? `, error: ${res.error.message}` : '';
  return [
    `exit status: ${status}${signal}${error}`,
    `--- stdout ---\n${res.stdout ?? ''}`,
    `--- stderr ---\n${res.stderr ?? ''}`,
  ].join('\n');
}

// Ambient keys children keep: PATH, plus the Windows runtime keys there.
// Everything else — NODE_OPTIONS, provider keys, HOME — is never inherited.
const INHERITED_KEYS = process.platform === 'win32'
  ? ['PATH', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT']
  : ['PATH'];

function pickInheritedEnv() {
  const env = {};
  for (const wanted of INHERITED_KEYS) {
    const ambient = Object.hasOwn(process.env, wanted)
      ? wanted
      : Object.keys(process.env).find((key) => key.toLowerCase() === wanted.toLowerCase());
    if (ambient !== undefined) env[wanted] = process.env[ambient];
  }
  return env;
}

// One sandbox per test: own HOME (no live ~/.hyperframes), own tmp, a caller
// CWD whose name contains a space, and fixture-only mock logs.
function makeSandbox(slug) {
  const root = realpathSync(mkdtempSync(path.join(TEMP_ROOT, `${slug}-`)));
  const home = path.join(root, 'home');
  const tmp = path.join(root, 'tmp');
  const caller = path.join(root, 'caller cwd');
  const logs = path.join(root, 'logs');
  for (const dir of [home, tmp, caller, logs]) mkdirSync(dir, { recursive: true });
  const fetchLog = path.join(logs, 'fetch.jsonl');
  const spawnLog = path.join(logs, 'spawn.jsonl');
  const env = {
    ...pickInheritedEnv(),
    HOME: home,
    USERPROFILE: home,
    TMPDIR: tmp,
    TMP: tmp,
    TEMP: tmp,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    // Synthetic shell credentials: configured, so a refusal is about the cap.
    HEYGEN_API_KEY: 'synthetic-heygen-key-narration-budget',
    GEMINI_API_KEY: 'synthetic-gemini-key-narration-budget',
    ELEVENLABS_API_KEY: 'synthetic-elevenlabs-key-narration-budget',
    HYPERFRAMES_TEST_FETCH_LOG: fetchLog,
    HYPERFRAMES_TEST_SPAWN_LOG: spawnLog,
  };
  return { root, home, tmp, caller, fetchLog, spawnLog, env };
}

// Every child is `node --import <preload> <script> …`; no shell, so spaces in
// paths are plain argv data. Subprocess timeout is kept on every run.
function runScript(script, args, { cwd, env, timeout = 60_000 }) {
  return spawnSync(process.execPath, ['--import', PRELOAD_HREF, script, ...args], {
    cwd, env, encoding: 'utf8', timeout,
  });
}

function readLog(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function filesUnder(dir, suffix) {
  const out = [];
  const walk = (at) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const full = path.join(at, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (!suffix || entry.name.endsWith(suffix)) out.push(full);
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
}

// A project with spaces in its name: the request lives inside it, and an
// optional {"credits": N} cap sits in .hyperframes/credit-limit.json.
function makeProject(box, slug, { cap = null, lang = 'en', text = 'Hello, this is a narration test.', lines }) {
  const project = path.join(box.root, `project ${slug}`);
  mkdirSync(path.join(project, '.hyperframes'), { recursive: true });
  if (cap !== null) {
    writeFileSync(
      path.join(project, '.hyperframes', 'credit-limit.json'),
      `${JSON.stringify({ credits: cap })}\n`,
    );
  }
  writeFileSync(
    path.join(project, 'audio_request.json'),
    `${JSON.stringify({ provider: 'auto', lang, speed: 1, lines: lines ?? [{ id: '01', text }] }, null, 2)}\n`,
  );
  return project;
}

// ---------------------------------------------------------------------------
// Shared assertions. Dispatch evidence comes first: a red run must fail on the
// actual remote mock trigger / spawned program, not on message wording.
// ---------------------------------------------------------------------------

function assertNoDispatch(box, label) {
  const fetches = readLog(box.fetchLog);
  const spawns = readLog(box.spawnLog);
  assert.deepEqual(
    fetches, [],
    `${label}: the capped run must dispatch no remote call at all, mock saw ${JSON.stringify(fetches)}`,
  );
  assert.deepEqual(
    spawns, [],
    `${label}: the capped run must start no external program, mock saw ${JSON.stringify(spawns)}`,
  );
}

function assertRefusalReason(res, label) {
  assert.ok(!res.error, `${label}: child did not run to completion\n${diagnostics(res)}`);
  const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
  assert.match(
    out, REFUSAL_REASON,
    `${label}: the refusal must state the credit limit / can't price\n${diagnostics(res)}`,
  );
}

function assertNoWav(dir, label) {
  assert.deepEqual(filesUnder(dir, '.wav'), [], `${label}: no output WAV may exist under ${dir}`);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

let failedTests = 0;

function budgetTest(name, fn) {
  test(name, { timeout: 180_000 }, async (t) => {
    try {
      await fn(t);
    } catch (error) {
      failedTests += 1;
      throw error;
    }
  });
}

// 1–3. Engine, one per explicit provider: launch CWD is a different directory
// than the selected capped project; a refusal with zero dispatch is required.
for (const provider of ['heygen', 'gemini', 'elevenlabs']) {
  budgetTest(
    `engine: ${provider} refuses under the selected project's cap from a different cwd`,
    () => {
      const box = makeSandbox(`engine-${provider}`);
      // Non-English for HeyGen: without an early cap check the voice catalog
      // fetch (resolveVoiceId) is the first dispatch the mock will see.
      const lang = provider === 'heygen' ? 'fr' : 'en';
      const text = lang === 'fr'
        ? 'Bonjour, ceci est un test de narration.'
        : 'Hello, this is a narration test.';
      const project = makeProject(box, provider, { cap: 0, lang, text });

      const res = runScript(
        ENGINE,
        ['--hyperframes', project, '--only', 'tts', '--provider', provider],
        { cwd: box.caller, env: box.env },
      );

      assertNoDispatch(box, `engine ${provider}`);
      assertRefusalReason(res, `engine ${provider}`);
      assertNoWav(project, `engine ${provider}`);
      assert.ok(
        !existsSync(path.join(project, 'assets/voice/01.wav')),
        `engine ${provider}: the line's voice WAV must not exist`,
      );
    },
  );
}

// 4. Positive control (engine): an uncapped, explicitly authorized run must
// dispatch exactly one mocked HeyGen speech POST and get the synthetic refusal
// back — proving the mock is live, so the zero-dispatch assertions above can
// never pass on a dead mock.
budgetTest(
  'engine: uncapped authorized heygen control records exactly one mocked speech POST',
  () => {
    const box = makeSandbox('engine-control');
    const project = makeProject(box, 'control', { cap: null, lang: 'en' });

    const res = runScript(
      ENGINE,
      ['--hyperframes', project, '--only', 'tts', '--provider', 'heygen'],
      { cwd: box.caller, env: box.env },
    );

    assert.ok(!res.error, `control: child did not run to completion\n${diagnostics(res)}`);
    const fetches = readLog(box.fetchLog);
    assert.equal(fetches.length, 1, `control: expected exactly one dispatch, got ${JSON.stringify(fetches)}`);
    assert.equal(fetches[0].method, 'POST', `control: the dispatch must be the speech POST\n${JSON.stringify(fetches[0])}`);
    assert.ok(
      fetches[0].url.includes('/voices/speech'),
      `control: dispatch must be HeyGen /voices/speech, got ${fetches[0].url}`,
    );
    assert.deepEqual(readLog(box.spawnLog), [], 'control: no external program may run');
    const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
    assert.match(out, /synthetic mock refusal/, `control: the synthetic refusal must be reported\n${diagnostics(res)}`);
    assertNoWav(project, 'control');
  },
);

// 5. Standalone heygen-tts from a different cwd with --project: capped, and
// non-English so a missing early check trips the catalog fetch first.
budgetTest(
  'heygen-tts: --project capped run from a different cwd refuses before any fetch',
  () => {
    const box = makeSandbox('standalone-project');
    const project = makeProject(box, 'standalone', { cap: 0, lang: 'fr' });

    const res = runScript(
      HEYGEN_TTS,
      ['--project', project, 'Bonjour, ceci est un test.', '--lang', 'fr', '-o', 'narration.wav'],
      { cwd: box.caller, env: box.env },
    );

    assertNoDispatch(box, 'heygen-tts --project');
    assertRefusalReason(res, 'heygen-tts --project');
    // Relative output stays relative to the caller — and must not be created.
    assertNoWav(box.caller, 'heygen-tts --project');
    assertNoWav(project, 'heygen-tts --project');
  },
);

// 6. Safe default: run from INSIDE the capped project without --project —
// the CWD default must keep the cap guard (English: no catalog involved).
budgetTest(
  'heygen-tts: cap-zero default cwd (no --project) still refuses with no fetch',
  () => {
    const box = makeSandbox('standalone-default');
    const project = makeProject(box, 'default', { cap: 0, lang: 'en' });

    const res = runScript(
      HEYGEN_TTS,
      ['Hello from inside the capped project.', '-o', 'narration.wav'],
      { cwd: project, env: box.env },
    );

    assertNoDispatch(box, 'heygen-tts default cwd');
    assertRefusalReason(res, 'heygen-tts default cwd');
    assertNoWav(project, 'heygen-tts default cwd');
  },
);

// 7. --list is not synthesis: under a cap it still lists the catalog (the one
// mocked GET it legitimately needs) and is never refused as billable.
budgetTest(
  "heygen-tts: --list under a cap is not synthesis and still lists",
  () => {
    const box = makeSandbox('standalone-list');
    const project = makeProject(box, 'list', { cap: 0 });

    const res = runScript(
      HEYGEN_TTS,
      ['--list', '--project', project],
      { cwd: box.caller, env: box.env },
    );

    assert.ok(!res.error, `--list: child did not run to completion\n${diagnostics(res)}`);
    assert.equal(res.status, 0, `--list: expected exit 0\n${diagnostics(res)}`);
    const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
    assert.doesNotMatch(out, REFUSAL_REASON, `--list must not be refused as billable\n${diagnostics(res)}`);
    assert.match(out, /mock-voice-fr/, `--list: the mocked catalog must be printed\n${diagnostics(res)}`);
    const fetches = readLog(box.fetchLog);
    assert.equal(fetches.length, 1, `--list: exactly the catalog GET, got ${JSON.stringify(fetches)}`);
    assert.equal(fetches[0].method, 'GET', `--list: must be a GET\n${JSON.stringify(fetches[0])}`);
    assert.ok(fetches[0].url.includes('/voices?'), `--list: catalog URL expected, got ${fetches[0].url}`);
    assert.deepEqual(readLog(box.spawnLog), [], '--list: no external program may run');
  },
);

// 8. Positive control (standalone): uncapped + explicit --project — exactly
// one mocked speech POST, the synthetic refusal returned, no audio download.
budgetTest(
  'heygen-tts: uncapped --project control records exactly one mocked speech POST',
  () => {
    const box = makeSandbox('standalone-control');
    const project = makeProject(box, 'control', { cap: null, lang: 'en' });

    const res = runScript(
      HEYGEN_TTS,
      ['--project', project, 'Hello from the uncapped project.', '-o', 'narration.wav'],
      { cwd: box.caller, env: box.env },
    );

    assert.ok(!res.error, `control: child did not run to completion\n${diagnostics(res)}`);
    const fetches = readLog(box.fetchLog);
    assert.equal(fetches.length, 1, `control: expected exactly one dispatch, got ${JSON.stringify(fetches)}`);
    assert.equal(fetches[0].method, 'POST', `control: the dispatch must be the speech POST\n${JSON.stringify(fetches[0])}`);
    assert.ok(
      fetches[0].url.includes('/voices/speech'),
      `control: dispatch must be HeyGen /voices/speech, got ${fetches[0].url}`,
    );
    assert.deepEqual(readLog(box.spawnLog), [], 'control: no external program may run');
    assert.notEqual(res.status, 0, `control: the synthetic refusal must fail the CLI\n${diagnostics(res)}`);
    const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
    assert.match(out, /synthetic mock refusal/, `control: the synthetic refusal must be reported\n${diagnostics(res)}`);
    // No audio download, no WAV anywhere under the sandbox.
    assert.deepEqual(filesUnder(box.root, '.wav'), [], 'control: no output WAV may exist');
  },
);

// 9. Cap parser, read directly from the production helper in-process: a
// missing cap file is the only uncapped answer; zero and positive caps parse
// (numeric strings stay compatible); empty or malformed contents fail closed
// naming the exact file with the existing `needs {"credits": <number>}` guidance.
budgetTest('cap parser: missing, zero, positive and invalid/empty credit-limit contents', () => {
  const root = realpathSync(mkdtempSync(path.join(TEMP_ROOT, 'cap-parser-')));
  const project = path.join(root, 'project');
  mkdirSync(path.join(project, '.hyperframes'), { recursive: true });
  const file = path.join(project, '.hyperframes', 'credit-limit.json');

  // Missing file first, before anything is written: only ENOENT means uncapped.
  assert.equal(creditLimit(project), undefined, 'a missing cap file means no cap');

  const put = (text) => writeFileSync(file, text);
  const rejected = (label, text) => {
    put(text);
    assert.throws(
      () => creditLimit(project),
      (error) => error.message.includes(file)
        && error.message.includes('needs {"credits": <number>}'),
      `${label}: must fail closed, naming ${file} with the existing guidance`,
    );
  };

  put('{"credits":0}\n');
  assert.equal(creditLimit(project), 0, 'a zero cap parses as 0');
  put('{"credits": 12}\n');
  assert.equal(creditLimit(project), 12, 'a positive cap parses as its number');
  put('{"credits":"7"}\n');
  assert.equal(creditLimit(project), 7, 'a finite numeric string stays compatible');

  rejected('empty file', '');
  rejected('whitespace-only file', '  \n');
  rejected('malformed JSON', '{');
  rejected('null credits', '{"credits":null}');
  rejected('boolean credits', '{"credits":true}');
  rejected('empty-string credits', '{"credits":""}');
  rejected('negative credits', '{"credits":-1}');
});

// 10. Cap links: a valid linked .hyperframes or symlinked cap file still
// reads; a dangling cap-file link or dangling .hyperframes link fails closed
// naming the cap path instead of reading as uncapped. Symlinks are skipped
// ONLY when the platform refuses creation with a permission error — any other
// creation error fails the run, never hides.
budgetTest('cap parser: valid cap links read; dangling cap file or .hyperframes link fails closed', (t) => {
  const root = realpathSync(mkdtempSync(path.join(TEMP_ROOT, 'cap-links-')));
  const capFile = (project) => path.join(project, '.hyperframes', 'credit-limit.json');

  // Real stores the fixture links point at (synthetic paths only).
  const linkedDirWithCap = path.join(root, 'linked dir with cap');
  mkdirSync(linkedDirWithCap, { recursive: true });
  writeFileSync(path.join(linkedDirWithCap, 'credit-limit.json'), '{"credits":4}\n');
  const linkedDirNoCap = path.join(root, 'linked dir no cap');
  mkdirSync(linkedDirNoCap, { recursive: true });
  const fileTarget = path.join(root, 'cap target.json');
  writeFileSync(fileTarget, '{"credits":9}\n');

  const project = (name) => {
    const dir = path.join(root, name);
    mkdirSync(dir, { recursive: true });
    return dir;
  };
  const dirLinkOk = project('project linked dir ok');
  const fileLinkOk = project('project linked file ok');
  mkdirSync(path.join(fileLinkOk, '.hyperframes'), { recursive: true });
  const dirLinkNoCap = project('project linked dir no cap');
  const capDangle = project('project dangling cap');
  mkdirSync(path.join(capDangle, '.hyperframes'), { recursive: true });
  const dirDangle = project('project dangling dir');

  const permissionErrors = [];
  const tryLink = (link, target, type) => {
    try {
      symlinkSync(target, link, type);
    } catch (error) {
      if (error.code === 'EPERM' || error.code === 'EACCES') {
        permissionErrors.push(error.code);
        return;
      }
      throw error; // never hidden: anything but platform permission fails the run
    }
  };
  tryLink(path.join(dirLinkOk, '.hyperframes'), linkedDirWithCap, 'dir');
  tryLink(capFile(fileLinkOk), fileTarget, 'file');
  tryLink(path.join(dirLinkNoCap, '.hyperframes'), linkedDirNoCap, 'dir');
  tryLink(capFile(capDangle), path.join(root, 'missing cap target.json'), 'file');
  tryLink(path.join(dirDangle, '.hyperframes'), path.join(root, 'missing dir target'), 'dir');

  if (permissionErrors.length) {
    t.skip(
      `symlink creation not permitted on this platform (${[...new Set(permissionErrors)].join(', ')}) — platform permission only, not a cap-parser failure`,
    );
    return;
  }

  assert.equal(creditLimit(dirLinkOk), 4, 'a valid linked .hyperframes holding a cap still reads');
  assert.equal(creditLimit(fileLinkOk), 9, 'a valid symlinked cap file still reads');
  assert.equal(creditLimit(dirLinkNoCap), undefined, 'a valid linked .hyperframes without a cap stays uncapped');

  const danglingNamesCapPath = (projectDir) => (error) =>
    error.message.includes(capFile(projectDir)) && /symlink|leads nowhere/i.test(error.message);
  assert.throws(
    () => creditLimit(capDangle),
    danglingNamesCapPath(capDangle),
    'a dangling cap-file link must fail closed naming the cap path',
  );
  assert.throws(
    () => creditLimit(dirDangle),
    danglingNamesCapPath(dirDangle),
    'a dangling .hyperframes link must fail closed naming the cap path',
  );
});

// 11. Default audio run (all sections), zero cap, no narration lines: BGM
// still defaults to generate when HeyGen is absent — the cloud Lyria route the
// audit flagged. A configured Lyria must refuse under the cap BEFORE any write,
// Python probe or detached launch; the refusal surfaces as an anomaly.
budgetTest('audio: default zero-cap run (no narration) never probes or launches Lyria', () => {
  const box = makeSandbox('bgm-default');
  const project = makeProject(box, 'bgm-default', { cap: 0, lines: [] });
  const env = { ...box.env };
  delete env.HEYGEN_API_KEY; // no HeyGen → BGM default picks generate, not retrieve

  const res = runScript(ENGINE, ['--hyperframes', project], { cwd: box.caller, env });

  assert.ok(!res.error, `default bgm: child did not run to completion\n${diagnostics(res)}`);
  assert.equal(
    res.status, 0,
    `default bgm: disabled BGM is an anomaly, the engine must still finish\n${diagnostics(res)}`,
  );
  const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
  assert.match(
    out, /Lyria music cannot be priced .*credit limit of 0.*no music request/m,
    `default bgm: the cap refusal must be reported\n${diagnostics(res)}`,
  );
  assert.deepEqual(readLog(box.fetchLog), [], 'default bgm: no remote call may be dispatched');
  const spawns = readLog(box.spawnLog);
  assert.deepEqual(
    spawns, [],
    `default bgm: no Python probe or detached launch may happen, saw ${JSON.stringify(spawns)}`,
  );
  assert.ok(
    !existsSync(path.join(project, 'assets', 'bgm')),
    'default bgm: nothing may be written before the cap refusal',
  );
});

// 12. Same cap, explicit --only bgm: the BGM-only path must refuse identically
// — no Lyria SDK probe, no pip install, no detached launch, no fetch.
budgetTest('audio: --only bgm zero-cap run never probes or launches Lyria', () => {
  const box = makeSandbox('bgm-only');
  const project = makeProject(box, 'bgm-only', { cap: 0, lines: [] });
  const env = { ...box.env };
  delete env.HEYGEN_API_KEY;

  const res = runScript(ENGINE, ['--hyperframes', project, '--only', 'bgm'], { cwd: box.caller, env });

  assert.ok(!res.error, `bgm-only: child did not run to completion\n${diagnostics(res)}`);
  assert.equal(
    res.status, 0,
    `bgm-only: disabled BGM is an anomaly, the engine must still finish\n${diagnostics(res)}`,
  );
  const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
  assert.match(
    out, /Lyria music cannot be priced .*credit limit of 0.*no music request/m,
    `bgm-only: the cap refusal must be reported\n${diagnostics(res)}`,
  );
  assert.deepEqual(readLog(box.fetchLog), [], 'bgm-only: no remote call may be dispatched');
  const spawns = readLog(box.spawnLog);
  assert.deepEqual(
    spawns, [],
    `bgm-only: no Python probe or detached launch may happen, saw ${JSON.stringify(spawns)}`,
  );
  assert.ok(
    !existsSync(path.join(project, 'assets', 'bgm')),
    'bgm-only: nothing may be written before the cap refusal',
  );
});

after(() => {
  console.error(`[narration-budget.test] fixture root: ${TEMP_ROOT}`);
  if (failedTests > 0) {
    console.error('[narration-budget.test] tests failed; fixture root retained for inspection.');
    return;
  }
  if (process.platform === 'darwin' && existsSync('/usr/bin/trash')) {
    const res = spawnSync('/usr/bin/trash', [TEMP_ROOT], { encoding: 'utf8' });
    if (res.status === 0) {
      console.error('[narration-budget.test] fixture root moved to the Trash.');
      return;
    }
    console.error(`[narration-budget.test] trash cleanup unavailable (${res.error?.message ?? `exit ${res.status}`}); fixture root retained.`);
    return;
  }
  console.error('[narration-budget.test] fixture root retained (trash cleanup unavailable on this platform).');
});
