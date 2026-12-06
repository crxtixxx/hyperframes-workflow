// Narration provider authorization (to_fix.md section 1, DA-015) — regression tests.
//
// Run from the repository root with:
//
//   node --test test/narration.test.mjs
//
// Two layers:
//
// 1. Entrypoint smoke: the REAL audio.mjs (`--only tts`) and heygen-tts.mjs run
//    as child processes inside disposable fixture projects under the approved
//    temp area. Every child gets a `--import` preload that (a) replaces global
//    fetch with a recording sentinel and (b) mocks child_process spawn/spawnSync
//    via syncBuiltinESMExports, so no network request, npm/Python invocation or
//    provider program is ever executed — the Kokoro route, a Python probe or a
//    fetch can only appear in the fixture trace file the assertions read. All
//    keys are synthetic; the child environment is an explicit allowlist (no
//    ambient HYPERFRAMES_*/HEYGEN_*/ELEVENLABS_*/GEMINI_*/NODE_OPTIONS/npm_*),
//    HOME/TMPDIR/HYPERFRAMES_CONFIG_DIR point inside the fixture, and an empty
//    project .env stops the ≤5-folder .env walk from reaching anything outside.
//
// 2. Module policy: pickProvider / heygenAuthHeaders are imported directly and
//    asserted against the DA-015 rules. Any Python probe the pre-fix code would
//    run is intercepted by a scoped child_process mock (restored in finally),
//    so the baseline cannot execute a real interpreter either.
//
// Expected red on the pre-fix baseline (1dfec0f): the tests that encode the new
// policy — auto/missing stays local, no availability probe, bare --provider
// rejected, explicit auto goes local, strict auth surfaces an expired session
// and rejects project-origin gateway keys. The explicit-provider validation,
// header pass-through and default-fallback guards pass both before and after.
//
// DA-015 review updates (red on baseline 6e16522 until the production fix
// lands): the explicit-remote failure smoke requires a nonzero exit that
// surfaces the provider reason when all attempted narration lines fail, and the
// invalid request.provider table (''/false/0) requires an error instead of a
// nullish fallback to Kokoro. The OAuth rotation test is green on the baseline.

import assert from 'node:assert/strict';
import cp, { spawnSync } from 'node:child_process';
import {
  appendFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { recordInPlace } from '../pack/skills/media-use/scripts/lib/manifest.mjs';

const REPO_ROOT = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const SCRIPTS = path.join(REPO_ROOT, 'pack/skills/media-use/audio/scripts');
const AUDIO = path.join(SCRIPTS, 'audio.mjs');
const HEYGEN_TTS = path.join(SCRIPTS, 'heygen-tts.mjs');
const TTS_LIB = path.join(SCRIPTS, 'lib/tts.mjs');
const HEYGEN_LIB = path.join(SCRIPTS, 'lib/heygen.mjs');

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const TMP_BASE = path.join(realpathSync(os.tmpdir()), 'opencode');
mkdirSync(TMP_BASE, { recursive: true });
const TEMP_ROOT = realpathSync(mkdtempSync(path.join(TMP_BASE, 'hyperframes-narration-test-')));

const PRELOAD = path.join(TEMP_ROOT, 'narration-preload.mjs');
const CFG_EMPTY = path.join(TEMP_ROOT, 'cfg-empty');
const CFG_EXPIRED = path.join(TEMP_ROOT, 'cfg-expired');
const CFG_FOREIGN = path.join(TEMP_ROOT, 'cfg-foreign');
const CFG_UNREADABLE = path.join(TEMP_ROOT, 'cfg-unreadable');
const CFG_STORED = path.join(TEMP_ROOT, 'cfg-stored-key');
mkdirSync(CFG_EMPTY, { recursive: true });
mkdirSync(CFG_EXPIRED, { recursive: true });
mkdirSync(CFG_FOREIGN, { recursive: true });
mkdirSync(CFG_UNREADABLE, { recursive: true });
mkdirSync(CFG_STORED, { recursive: true });
// The saved login the tests exercise: same client/endpoint the resolver checks,
// expiry far in the past (expired) or a foreign client id.
const OAUTH_BASE = {
  access_token: 'synthetic-token',
  client_id: 'Zg3LF4FCLoeJoGs2YqMtZ17g',
  token_endpoint: 'https://api2.heygen.com/v1/oauth/token',
  expires_at: '2020-01-01T00:00:00.000Z',
};
writeFileSync(path.join(CFG_EXPIRED, 'credentials'), JSON.stringify({ oauth: OAUTH_BASE }));
writeFileSync(
  path.join(CFG_FOREIGN, 'credentials'),
  JSON.stringify({ oauth: { ...OAUTH_BASE, client_id: 'some-other-oauth-client' } }),
);
// A credentials path that exists but cannot be read (it is a folder).
mkdirSync(path.join(CFG_UNREADABLE, 'credentials'));
// A stored API key (not an OAuth session).
writeFileSync(path.join(CFG_STORED, 'credentials'), JSON.stringify({ api_key: 'stored-api-key' }));
// Two synthetic saved logins the resolver accepts (same client/endpoint, expiry
// far in the future) but with different tokens, so a credential replaced
// mid-route is visible as an Authorization swap on the next request.
const OAUTH_VALID = { ...OAUTH_BASE, access_token: 'synthetic-token-original', expires_at: '2099-01-01T00:00:00.000Z' };
const OAUTH_ROTATED = { ...OAUTH_VALID, access_token: 'synthetic-token-rotated' };

// The --import preload: a fetch sentinel plus mocked spawn/spawnSync, all
// recorded into NARRATION_TRACE inside the fixture. String.raw keeps the
// escapes intact in the written file.
const PRELOAD_SRC = String.raw`import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

const tracePath = process.env.NARRATION_TRACE || null;
const record = (entry) => {
  try {
    if (tracePath) appendFileSync(tracePath, JSON.stringify(entry) + "\n");
  } catch {}
};

const mode = process.env.NARRATION_FETCH_MODE || "error";
const catalog = { data: [{ voice_id: "mock-fr-voice", name: "MockFr", language: "French" }] };
globalThis.fetch = async (url, opts = {}) => {
  record({
    type: 'fetch',
    method: opts.method || 'GET',
    url: String(url),
    headers: opts.headers || {},
    // Request body when present (speech POSTs), so a test can prove WHICH text
    // reached the provider. Absent → dropped from the JSON line.
    body: typeof opts.body === 'string' ? opts.body : undefined,
  });
  if (mode === "catalog-ok" && /\/voices\?/.test(String(url))) {
    // Test-only credential rotation: replace the saved session with a different
    // one exactly at the catalog call, so any mid-route re-resolve shows up as
    // an auth token swap on the speech request. The path is an explicit fixture
    // path handed by the test — nothing else is ever written.
    const rotatePath = process.env.NARRATION_ROTATE_CREDENTIALS_PATH;
    const rotateBody = process.env.NARRATION_ROTATE_CREDENTIALS;
    if (rotatePath && rotateBody) {
      writeFileSync(rotatePath, rotateBody);
      record({ type: "rotate", path: rotatePath });
    }
    return new Response(JSON.stringify(catalog), { status: 200, headers: { "content-type": "application/json" } });
  }
  // Every other request fails like a provider error: no audio bytes, so no media download.
  return new Response(JSON.stringify({ error: { message: "mocked provider error" } }), {
    status: 500,
    headers: { "content-type": "application/json" },
  });
};

cp.spawn = (cmd, args = [], opts = {}) => {
  const argv = args.map(String);
  record({ type: "spawn", cmd: String(cmd), args: argv, cwd: opts.cwd || null });
  const out = argv.indexOf("--output");
  if (out >= 0 && argv[out + 1]) {
    // The Kokoro CLI route: pretend the local CLI wrote its wav.
    const abs = join(opts.cwd || process.cwd(), argv[out + 1]);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, Buffer.from("RIFFmock-wav"));
  }
  const child = {
    on(event, cb) {
      if (event === "exit") queueMicrotask(() => cb(0));
      return child;
    },
  };
  return child;
};

cp.spawnSync = (cmd, args = [], opts = {}) => {
  const argv = args.map(String);
  record({ type: "spawnSync", cmd: String(cmd), args: argv, cwd: opts.cwd || null });
  const name = String(cmd);
  if (name === "ffprobe") return { status: 0, stdout: "1.5\n", stderr: "" };
  if (name === "ffmpeg") return { status: 0, stdout: "", stderr: "Duration: 00:00:01.50\n" };
  if (/(^|[\\\/])python/.test(name) || name === "py") return { status: 0, stdout: "Python 3.11.9\n", stderr: "" };
  return { status: 0, stdout: "", stderr: "" };
};

syncBuiltinESMExports();
`;
writeFileSync(PRELOAD, PRELOAD_SRC);

const DEFAULT_REQUEST = { lines: [{ id: '01', text: 'Narration fixture line.' }] };

function makeFixture(name, { request, envText = '' } = {}) {
  const dir = path.join(TEMP_ROOT, `proj-${name}`);
  mkdirSync(dir, { recursive: true });
  // An empty .env stops the ≤5-folder upward walk inside the fixture.
  writeFileSync(path.join(dir, '.env'), envText);
  writeFileSync(path.join(dir, 'audio_request.json'), JSON.stringify(request ?? DEFAULT_REQUEST, null, 2));
  return dir;
}

function childEnv({ trace, fetchMode = 'error', configDir = CFG_EMPTY, extra = {} } = {}) {
  const tmp = path.join(TEMP_ROOT, 'tmp');
  mkdirSync(tmp, { recursive: true });
  mkdirSync(path.join(TEMP_ROOT, 'home'), { recursive: true });
  return {
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    HOME: path.join(TEMP_ROOT, 'home'),
    TMPDIR: tmp,
    NARRATION_TRACE: trace,
    NARRATION_FETCH_MODE: fetchMode,
    HYPERFRAMES_CONFIG_DIR: configDir,
    // Absolute so spawnP's launcher resolves it; the mocked spawn never runs it.
    HYPERFRAMES_CLI_ENTRY: path.join(TEMP_ROOT, 'fake-hyperframes.mjs'),
    ...extra,
  };
}

function runScript(script, argv, { cwd, env }) {
  return spawnSync(process.execPath, ['--import', pathToFileURL(PRELOAD).href, script, ...argv], {
    cwd, env, encoding: 'utf8', timeout: 60_000,
  });
}

const audioArgv = (dir) => [
  '--request', path.join(dir, 'audio_request.json'),
  '--hyperframes', dir,
  '--out', path.join(dir, 'audio_meta.json'),
  '--only', 'tts',
];

function readTrace(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

function readMeta(dir) {
  return JSON.parse(readFileSync(path.join(dir, 'audio_meta.json'), 'utf8'));
}

const isPython = (e) => /(python|^py$)/i.test(String(e.cmd));
const fetchesOf = (t) => t.filter((e) => e.type === 'fetch');
const routeSeen = (t) => t.some((e) => e.type === 'spawn' && e.args[1] === 'tts');

function diag(res) {
  return [
    `exit status: ${res.status ?? 'null'}${res.signal ? `, signal ${res.signal}` : ''}`,
    `--- stdout ---\n${res.stdout ?? ''}`,
    `--- stderr ---\n${res.stderr ?? ''}`,
  ].join('\n');
}

function traceDump(t) {
  return `fixture trace:\n${JSON.stringify(t, null, 2)}`;
}

// ---------------------------------------------------------------------------
// Entrypoint smoke tests (real audio.mjs / heygen-tts.mjs, mocked world)
// ---------------------------------------------------------------------------

test('entry: no explicit provider with HeyGen+ElevenLabs+Gemini keys stays local — no fetch, no Python, Kokoro route', () => {
  const dir = makeFixture('auto-keys');
  const trace = path.join(TEMP_ROOT, 'trace-auto-keys.jsonl');
  const res = runScript(AUDIO, audioArgv(dir), {
    cwd: dir,
    env: childEnv({
      trace,
      extra: {
        HEYGEN_API_KEY: 'dummy-heygen-key',
        ELEVENLABS_API_KEY: 'dummy-elevenlabs-key',
        GEMINI_API_KEY: 'dummy-gemini-key',
      },
    }),
  });
  const t = readTrace(trace);
  assert.equal(res.status, 0, diag(res));
  assert.match(res.stderr, /· tts: kokoro/, diag(res));
  assert.equal(fetchesOf(t).length, 0, `an available key must not select a remote route\n${traceDump(t)}`);
  assert.ok(!t.some(isPython), `no Python probe or execution\n${traceDump(t)}`);
  assert.ok(routeSeen(t), `Kokoro CLI route expected\n${traceDump(t)}`);
  assert.equal(readMeta(dir).tts_provider, 'kokoro', diag(res));
});

test('entry: request.provider "auto" stays local even with remote keys present', () => {
  const dir = makeFixture('request-auto', { request: { provider: 'auto', ...DEFAULT_REQUEST } });
  const trace = path.join(TEMP_ROOT, 'trace-request-auto.jsonl');
  const res = runScript(AUDIO, audioArgv(dir), {
    cwd: dir,
    env: childEnv({
      trace,
      extra: {
        HEYGEN_API_KEY: 'dummy-heygen-key',
        ELEVENLABS_API_KEY: 'dummy-elevenlabs-key',
        GEMINI_API_KEY: 'dummy-gemini-key',
      },
    }),
  });
  const t = readTrace(trace);
  assert.equal(res.status, 0, diag(res));
  assert.match(res.stderr, /· tts: kokoro/, diag(res));
  assert.equal(fetchesOf(t).length, 0, `an available key must not select a remote route\n${traceDump(t)}`);
  assert.ok(!t.some(isPython), `no Python probe or execution\n${traceDump(t)}`);
  assert.ok(routeSeen(t), `Kokoro CLI route expected\n${traceDump(t)}`);
  assert.equal(readMeta(dir).tts_provider, 'kokoro', diag(res));
});

test('entry: ElevenLabs-only key — no Python probe, no network, Kokoro route', () => {
  const dir = makeFixture('elevenlabs-only');
  const trace = path.join(TEMP_ROOT, 'trace-elevenlabs-only.jsonl');
  const res = runScript(AUDIO, audioArgv(dir), {
    cwd: dir,
    env: childEnv({ trace, extra: { ELEVENLABS_API_KEY: 'dummy-elevenlabs-key' } }),
  });
  const t = readTrace(trace);
  assert.equal(res.status, 0, diag(res));
  assert.match(res.stderr, /· tts: kokoro/, diag(res));
  assert.ok(!t.some(isPython), `an ElevenLabs key must not trigger an availability probe\n${traceDump(t)}`);
  assert.equal(fetchesOf(t).length, 0, `an ElevenLabs key must not select a remote route\n${traceDump(t)}`);
  assert.ok(routeSeen(t), `Kokoro CLI route expected\n${traceDump(t)}`);
  assert.equal(readMeta(dir).tts_provider, 'kokoro', diag(res));
});

test('entry: explicit --provider heygen with only an ElevenLabs key fails visibly (no Kokoro, no fetch)', () => {
  const dir = makeFixture('explicit-unavailable');
  const trace = path.join(TEMP_ROOT, 'trace-explicit-unavailable.jsonl');
  const res = runScript(AUDIO, [...audioArgv(dir), '--provider', 'heygen'], {
    cwd: dir,
    env: childEnv({ trace, extra: { ELEVENLABS_API_KEY: 'dummy-elevenlabs-key' } }),
  });
  const t = readTrace(trace);
  assert.notEqual(res.status, 0, `an unavailable selected route must fail, not switch provider\n${diag(res)}`);
  assert.match(res.stderr, /no HyperFrames credentials/, diag(res));
  assert.equal(t.length, 0, `no route at all may run — no Kokoro launch, no fallback\n${traceDump(t)}`);
});

test('entry: explicit --provider auto goes local even with remote keys present', () => {
  const dir = makeFixture('flag-auto');
  const trace = path.join(TEMP_ROOT, 'trace-flag-auto.jsonl');
  const res = runScript(AUDIO, [...audioArgv(dir), '--provider', 'auto'], {
    cwd: dir,
    env: childEnv({
      trace,
      extra: {
        HEYGEN_API_KEY: 'dummy-heygen-key',
        ELEVENLABS_API_KEY: 'dummy-elevenlabs-key',
        GEMINI_API_KEY: 'dummy-gemini-key',
      },
    }),
  });
  const t = readTrace(trace);
  assert.equal(res.status, 0, diag(res));
  assert.match(res.stderr, /· tts: kokoro/, diag(res));
  assert.equal(fetchesOf(t).length, 0, `explicit auto must go local\n${traceDump(t)}`);
  assert.ok(routeSeen(t), `Kokoro CLI route expected\n${traceDump(t)}`);
});

test('entry: a bare --provider is rejected instead of falling back to request.provider', () => {
  const dir = makeFixture('bare-provider');
  const trace1 = path.join(TEMP_ROOT, 'trace-bare-1.jsonl');
  // Trailing flag with no value at all.
  const res1 = runScript(AUDIO, [...audioArgv(dir), '--provider'], {
    cwd: dir,
    env: childEnv({ trace: trace1 }),
  });
  assert.notEqual(res1.status, 0, `a bare --provider must be rejected\n${diag(res1)}`);
  assert.match(res1.stderr, /--provider needs a value/, diag(res1));
  assert.equal(readTrace(trace1).length, 0, `nothing may run for a bare --provider\n${traceDump(readTrace(trace1))}`);
  // Flag whose value is the next flag (a missing value).
  const trace2 = path.join(TEMP_ROOT, 'trace-bare-2.jsonl');
  const res2 = runScript(AUDIO, ['--provider', '--only', 'tts', ...audioArgv(dir)], {
    cwd: dir,
    env: childEnv({ trace: trace2 }),
  });
  assert.notEqual(res2.status, 0, `--provider followed by another flag must be rejected\n${diag(res2)}`);
  assert.match(res2.stderr, /--provider needs a value/, diag(res2));
  assert.equal(readTrace(trace2).length, 0, `nothing may run for a bare --provider\n${traceDump(readTrace(trace2))}`);
});

test('entry: explicit HeyGen — one mocked speech request fails the engine (no media download, no fallback)', () => {
  const dir = makeFixture('explicit-heygen');
  const trace = path.join(TEMP_ROOT, 'trace-explicit-heygen.jsonl');
  const res = runScript(AUDIO, [...audioArgv(dir), '--provider', 'heygen'], {
    cwd: dir,
    env: childEnv({ trace, extra: { HEYGEN_API_KEY: 'dummy-heygen-key' } }),
  });
  const t = readTrace(trace);
  const f = fetchesOf(t);
  // Healthy authorization, but the mocked provider answers every speech request
  // with a 500/refusal: when all attempted narration lines fail, the engine must
  // exit nonzero and surface the provider's reason — never report success.
  assert.notEqual(res.status, 0, `all narration lines failed, the engine must exit nonzero\n${diag(res)}`);
  assert.match(`${res.stdout}${res.stderr}`, /mocked provider error/, `the provider reason must surface\n${diag(res)}`);
  assert.match(res.stderr, /· tts: heygen/, diag(res));
  // The mocked 500 surfaces as a named line failure — the route itself was taken.
  // (The engine prints anomalies with console.log, i.e. stdout.)
  assert.match(`${res.stdout}${res.stderr}`, /TTS failed — omitted/, diag(res));
  assert.equal(f.length, 1, `exactly one speech request, no media download\n${traceDump(t)}`);
  assert.match(f[0].url, /\/v3\/voices\/speech$/, `speech endpoint\n${traceDump(t)}`);
  assert.equal(f[0].method, 'POST', traceDump(t));
  assert.equal(f[0].headers['X-Api-Key'], 'dummy-heygen-key', traceDump(t));
  assert.equal(f[0].headers['X-HeyGen-Client-Source'], 'media-use', traceDump(t));
  assert.equal(f[0].headers['X-HeyGen-Source'], undefined, 'API-key traffic is not OAuth-tagged');
  assert.equal(f[0].headers['Authorization'], undefined, 'API-key traffic carries no Bearer token');
  assert.ok(!t.some((e) => e.type === 'spawn'), `no other route may run\n${traceDump(t)}`);
  // No audio_meta.json success record is expected here: with every attempted line
  // failed the engine exits before writing meta ("no remote narration line
  // succeeded"). Route evidence is the · tts: heygen marker plus the single
  // speech request above.
});

test('entry: explicit invalid request.provider values fail before any route runs', () => {
  // Compact table: a present-but-invalid explicit provider must be an error, not
  // a nullish fallback to Kokoro — no remote call, no local route, nonzero exit.
  const cases = ['', false, 0];
  for (const [i, bad] of cases.entries()) {
    const dir = makeFixture(`invalid-provider-${i}`, { request: { provider: bad, ...DEFAULT_REQUEST } });
    const trace = path.join(TEMP_ROOT, `trace-invalid-provider-${i}.jsonl`);
    const res = runScript(AUDIO, audioArgv(dir), {
      cwd: dir,
      env: childEnv({ trace, extra: { HEYGEN_API_KEY: 'dummy-heygen-key' } }),
    });
    const t = readTrace(trace);
    assert.notEqual(
      res.status, 0,
      `request.provider ${JSON.stringify(bad)} must fail, not fall back\n${diag(res)}`,
    );
    assert.match(res.stderr, /invalid provider/, `request.provider ${JSON.stringify(bad)}\n${diag(res)}`);
    assert.equal(
      t.length, 0,
      `request.provider ${JSON.stringify(bad)}: no remote or Kokoro execution\n${traceDump(t)}`,
    );
  }
});

test('entry: credentials replaced during the catalog — both entrypoints keep the original auth on catalog and speech', () => {
  // Each entrypoint is driven non-English with no explicit voice, so it must GET
  // the catalog and then POST speech. The preload swaps the saved session for a
  // different valid one exactly at the catalog GET: both calls must still carry
  // the session the entrypoint resolved up front (plus the cli-source tag), and
  // no other route may run.
  const entrypoints = [
    {
      name: 'audio',
      fixture: { request: { lang: 'fr', ...DEFAULT_REQUEST } },
      script: AUDIO,
      argv: (dir) => [...audioArgv(dir), '--provider', 'heygen'],
    },
    {
      name: 'heygen-tts',
      fixture: {},
      script: HEYGEN_TTS,
      argv: (dir) => ['Bonjour', '-o', path.join(dir, 'fr.wav'), '--lang', 'fr'],
    },
  ];
  for (const ep of entrypoints) {
    const dir = makeFixture(`rotate-${ep.name}`, ep.fixture);
    // A fresh fixture credential path per run, so the test-only write stays
    // isolated and each entrypoint starts from the original saved session.
    const configDir = mkdtempSync(path.join(TEMP_ROOT, 'cfg-rotate-'));
    writeFileSync(path.join(configDir, 'credentials'), JSON.stringify({ oauth: OAUTH_VALID }));
    const rotatePath = path.join(configDir, 'credentials');
    const trace = path.join(TEMP_ROOT, `trace-rotate-${ep.name}.jsonl`);
    const res = runScript(ep.script, ep.argv(dir), {
      cwd: dir,
      env: childEnv({
        trace,
        fetchMode: 'catalog-ok',
        configDir,
        extra: {
          NARRATION_ROTATE_CREDENTIALS: JSON.stringify({ oauth: OAUTH_ROTATED }),
          NARRATION_ROTATE_CREDENTIALS_PATH: rotatePath,
        },
      }),
    });
    const t = readTrace(trace);
    const f = fetchesOf(t);
    assert.ok(
      t.some((e) => e.type === 'rotate' && e.path === rotatePath),
      `${ep.name}: the saved session must be replaced during the catalog GET\n${traceDump(t)}`,
    );
    assert.equal(
      f.length, 2,
      `${ep.name}: one catalog request + one speech request\n${diag(res)}\n${traceDump(t)}`,
    );
    assert.match(f[0].url, /\/v3\/voices\?/, `${ep.name}: catalog endpoint\n${traceDump(t)}`);
    assert.equal(f[0].method, 'GET', traceDump(t));
    assert.match(f[1].url, /\/v3\/voices\/speech$/, `${ep.name}: speech endpoint\n${traceDump(t)}`);
    assert.equal(f[1].method, 'POST', traceDump(t));
    for (const [i, entry] of f.entries()) {
      const where = `${ep.name}: call ${i + 1}`;
      // The ORIGINAL session on both — a mid-route re-resolve would answer with
      // the rotated token instead.
      assert.equal(
        entry.headers['Authorization'], `Bearer ${OAUTH_VALID.access_token}`,
        `${where} must keep the original auth after the rotation\n${traceDump(t)}`,
      );
      assert.equal(entry.headers['X-HeyGen-Source'], 'cli', `${where}: OAuth cli-source tag\n${traceDump(t)}`);
      assert.equal(entry.headers['X-HeyGen-Client-Source'], 'media-use', `${where}\n${traceDump(t)}`);
      assert.equal(entry.headers['X-Api-Key'], undefined, `${where}: OAuth traffic carries no API key`);
    }
    assert.ok(!t.some((e) => e.type === 'spawn'), `${ep.name}: no other route may run\n${traceDump(t)}`);
  }
});

test('entry: expired OAuth + shell API key — strict TTS surfaces the expiry and makes no fetch', () => {
  const dir = makeFixture('expired-oauth');
  const trace = path.join(TEMP_ROOT, 'trace-expired-oauth.jsonl');
  const res = runScript(AUDIO, [...audioArgv(dir), '--provider', 'heygen'], {
    cwd: dir,
    env: childEnv({
      trace,
      configDir: CFG_EXPIRED,
      extra: { HEYGEN_API_KEY: 'dummy-shell-key' },
    }),
  });
  const t = readTrace(trace);
  assert.notEqual(res.status, 0, `an expired session must fail the selected route\n${diag(res)}`);
  assert.match(res.stderr, /OAuth token expired/, diag(res));
  assert.equal(t.length, 0, `no fetch, no route — the shell key must not stand in for the session\n${traceDump(t)}`);
});

test('entry: heygen-tts --list uses the single resolved strict headers', () => {
  const dir = makeFixture('tts-list');
  const trace = path.join(TEMP_ROOT, 'trace-tts-list.jsonl');
  const res = runScript(HEYGEN_TTS, ['--list'], {
    cwd: dir,
    env: childEnv({ trace, fetchMode: 'catalog-ok', extra: { HEYGEN_API_KEY: 'dummy-heygen-key' } }),
  });
  const t = readTrace(trace);
  const f = fetchesOf(t);
  assert.equal(res.status, 0, diag(res));
  assert.match(res.stdout, /mock-fr-voice/, diag(res));
  assert.equal(f.length, 1, `exactly one catalog request\n${traceDump(t)}`);
  assert.match(f[0].url, /\/v3\/voices\?/, traceDump(t));
  assert.equal(f[0].headers['X-Api-Key'], 'dummy-heygen-key', traceDump(t));
  assert.equal(f[0].headers['X-HeyGen-Client-Source'], 'media-use', traceDump(t));
  assert.ok(!t.some((e) => e.type === 'spawn'), `no other route may run\n${traceDump(t)}`);
});

test('entry: heygen-tts surfaces an expired stored session without fetching', () => {
  const dir = makeFixture('tts-expired');
  const trace = path.join(TEMP_ROOT, 'trace-tts-expired.jsonl');
  const res = runScript(HEYGEN_TTS, ['Hello there', '-o', path.join(dir, 'out.wav')], {
    cwd: dir,
    env: childEnv({
      trace,
      configDir: CFG_EXPIRED,
      extra: { HEYGEN_API_KEY: 'dummy-shell-key' },
    }),
  });
  const t = readTrace(trace);
  assert.notEqual(res.status, 0, `an expired session must fail visibly\n${diag(res)}`);
  assert.match(res.stderr, /OAuth token expired/, diag(res));
  assert.equal(t.length, 0, `no fetch may happen for an expired session\n${traceDump(t)}`);
});

// ---------------------------------------------------------------------------
// Module policy tests (imported directly; Python probes intercepted)
// ---------------------------------------------------------------------------

const importTts = () => import(pathToFileURL(TTS_LIB).href);
const importHeygen = () => import(pathToFileURL(HEYGEN_LIB).href);

// Env keys every module test scrubs first so ambient shell credentials (or the
// real ~/.hyperframes) can never leak into an assertion. HYPERFRAMES_OAUTH_*_*
// are the resolver's expected client/endpoint overrides: left set, ambient
// config could rewrite which saved session the mocks are judged against.
const ENV_KEYS = [
  'HEYGEN_API_KEY', 'HYPERFRAMES_API_KEY', 'HEYGEN_ACCESS_TOKEN', 'HEYGEN_API_BASE',
  'HEYGEN_ALLOW_HTTP', 'ELEVENLABS_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY',
  'GOOGLE_APPLICATION_CREDENTIALS', 'GCS_CREDS', 'HYPERFRAMES_CONFIG_DIR', 'HYPERFRAMES_ENV',
  'HYPERFRAMES_PROJECT_ENV_ORIGINS', 'HYPERFRAMES_PROJECT_ENV_YIELDED', 'HYPERFRAMES_PYTHON',
  'HYPERFRAMES_CLI_ENTRY', 'HYPERFRAMES_OAUTH_CLIENT_ID', 'HYPERFRAMES_OAUTH_TOKEN_URL',
];

async function withEnv(overrides, fn) {
  const keys = new Set([...ENV_KEYS, ...Object.keys(overrides)]);
  const saved = new Map([...keys].map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  for (const [k, v] of Object.entries(overrides)) if (v !== undefined) process.env[k] = v;
  try {
    return await fn();
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

// Scoped child_process mock: records every spawn/spawnSync instead of running
// anything, so the pre-fix availability probe cannot execute a real Python.
async function withMockedChildProcess(calls, fn) {
  const realSpawn = cp.spawn;
  const realSpawnSync = cp.spawnSync;
  cp.spawnSync = (cmd, args = []) => {
    calls.push({ kind: 'spawnSync', cmd: String(cmd), args: args.map(String) });
    return { status: 0, stdout: 'Python 3.11.9\n', stderr: '' };
  };
  cp.spawn = (cmd, args = []) => {
    calls.push({ kind: 'spawn', cmd: String(cmd), args: args.map(String) });
    return { on() { return this; } };
  };
  syncBuiltinESMExports();
  try {
    await fn();
  } finally {
    cp.spawn = realSpawn;
    cp.spawnSync = realSpawnSync;
    syncBuiltinESMExports();
  }
}

test('policy: pickProvider keeps missing/auto on local Kokoro even with every remote key present', async () => {
  await withEnv({
    HEYGEN_API_KEY: 'dummy-heygen-key',
    ELEVENLABS_API_KEY: 'dummy-elevenlabs-key',
    GEMINI_API_KEY: 'dummy-gemini-key',
    HYPERFRAMES_CONFIG_DIR: CFG_EMPTY,
  }, async () => {
    const { pickProvider } = await importTts();
    assert.equal(pickProvider(null), 'kokoro');
    assert.equal(pickProvider(undefined), 'kokoro');
    assert.equal(pickProvider('auto'), 'kokoro');
  });
});

test('policy: an explicit provider choice is still validated with its own error', async () => {
  await withEnv({ HYPERFRAMES_CONFIG_DIR: CFG_EMPTY }, async () => {
    const { pickProvider } = await importTts();
    assert.throws(() => pickProvider('bogus'), /invalid provider/);
    assert.throws(() => pickProvider('heygen'), /no HyperFrames credentials/);
    assert.throws(() => pickProvider('elevenlabs'), /\$ELEVENLABS_API_KEY is not set/);
    await withEnv({ ELEVENLABS_API_KEY: 'dummy-elevenlabs-key' }, async () => {
      assert.equal(pickProvider('elevenlabs'), 'elevenlabs');
      assert.equal(pickProvider('kokoro'), 'kokoro');
    });
  });
});

test('policy: ElevenLabs-only auto selection never probes Python', async () => {
  const calls = [];
  await withMockedChildProcess(calls, async () => {
    await withEnv({ ELEVENLABS_API_KEY: 'dummy-elevenlabs-key', HYPERFRAMES_CONFIG_DIR: CFG_EMPTY }, async () => {
      const { pickProvider } = await importTts();
      assert.equal(pickProvider(null), 'kokoro');
      assert.equal(calls.length, 0, `no availability probe or process may run: ${JSON.stringify(calls)}`);
    });
  });
});

test('policy: strict headers surface expired/foreign/unreadable stored sessions instead of a shell key', async () => {
  await withEnv({ HYPERFRAMES_CONFIG_DIR: CFG_EXPIRED, HEYGEN_API_KEY: 'dummy-shell-key' }, async () => {
    const { heygenAuthHeaders } = await importHeygen();
    assert.throws(() => heygenAuthHeaders({ allowApiKeyFallback: false }), /OAuth token expired/);
    // Default behavior (BGM, voice cloning, generic callers) is unchanged.
    assert.equal(heygenAuthHeaders()['X-Api-Key'], 'dummy-shell-key');
  });
  await withEnv({ HYPERFRAMES_CONFIG_DIR: CFG_FOREIGN, HEYGEN_API_KEY: 'dummy-shell-key' }, async () => {
    const { heygenAuthHeaders } = await importHeygen();
    assert.throws(() => heygenAuthHeaders({ allowApiKeyFallback: false }), /another OAuth client/);
  });
  await withEnv({ HYPERFRAMES_CONFIG_DIR: CFG_UNREADABLE, HEYGEN_API_KEY: 'dummy-shell-key' }, async () => {
    const { heygenAuthHeaders } = await importHeygen();
    assert.throws(() => heygenAuthHeaders({ allowApiKeyFallback: false }), /can't be read/);
  });
});

test('policy: strict headers reject a project .env key as gateway auth; default still supports the host gateway', async () => {
  const proj = makeFixture('gw-project-env', { envText: 'HEYGEN_API_KEY="project-gw-key"\n' });
  await withEnv({ HEYGEN_API_BASE: 'https://gw.example.test', HYPERFRAMES_CONFIG_DIR: CFG_EMPTY }, async () => {
    const { loadEnvFromDir, heygenAuthHeaders } = await importHeygen();
    loadEnvFromDir(proj); // shell env scrubbed, so the project .env sets HEYGEN_API_KEY
    assert.throws(() => heygenAuthHeaders({ allowApiKeyFallback: false }), /project \.env/);
    assert.equal(heygenAuthHeaders()['X-Api-Key'], 'project-gw-key');
  });
});

test('policy: strict headers reject a gateway key recognizable from inherited project origins', async () => {
  await withEnv({
    HEYGEN_API_BASE: 'https://gw.example.test',
    HEYGEN_API_KEY: 'inherited-gw-key',
    HYPERFRAMES_PROJECT_ENV_ORIGINS: JSON.stringify({ HEYGEN_API_KEY: path.join(TEMP_ROOT, 'some-project') }),
    HYPERFRAMES_CONFIG_DIR: CFG_EMPTY,
  }, async () => {
    const { heygenAuthHeaders } = await importHeygen();
    assert.throws(() => heygenAuthHeaders({ allowApiKeyFallback: false }), /inherited project origin/);
    assert.equal(heygenAuthHeaders()['X-Api-Key'], 'inherited-gw-key');
  });
});

test('policy: strict headers permit an API key when it is the only credential', async () => {
  await withEnv({ HYPERFRAMES_CONFIG_DIR: CFG_EMPTY, HEYGEN_API_KEY: 'only-api-key' }, async () => {
    const { heygenAuthHeaders } = await importHeygen();
    assert.equal(heygenAuthHeaders({ allowApiKeyFallback: false })['X-Api-Key'], 'only-api-key');
  });
  await withEnv({ HYPERFRAMES_CONFIG_DIR: CFG_STORED }, async () => {
    const { heygenAuthHeaders } = await importHeygen();
    assert.equal(heygenAuthHeaders({ allowApiKeyFallback: false })['X-Api-Key'], 'stored-api-key');
  });
});

// ---------------------------------------------------------------------------
// CLI surface (followup audit): equals syntax and duplicate/unknown safety flags.
// On the pre-followup parser --provider=kokoro / --project=... / --hyperframes=...
// were invisible to indexOf-based flag extraction, so a paid request.provider or
// the caller's own cwd silently won; unknown options were skipped wholesale.
// ---------------------------------------------------------------------------

test('entry: CLI --provider=kokoro (equals) overrides a paid request.provider and stays local', () => {
  // The request explicitly asks for the paid provider and every remote key is set,
  // but the equals-syntax CLI selection must win and keep the run local.
  const dir = makeFixture('equals-provider', { request: { provider: 'heygen', ...DEFAULT_REQUEST } });
  const trace = path.join(TEMP_ROOT, 'trace-equals-provider.jsonl');
  const res = runScript(AUDIO, [...audioArgv(dir), '--provider=kokoro'], {
    cwd: dir,
    env: childEnv({ trace, extra: { HEYGEN_API_KEY: 'dummy-heygen-key' } }),
  });
  const t = readTrace(trace);
  assert.equal(res.status, 0, diag(res));
  assert.match(res.stderr, /· tts: kokoro/, diag(res));
  assert.equal(fetchesOf(t).length, 0, `equals --provider=kokoro must stay local\n${traceDump(t)}`);
  assert.ok(routeSeen(t), `Kokoro CLI route expected\n${traceDump(t)}`);
  assert.equal(readMeta(dir).tts_provider, 'kokoro', diag(res));
});

test('entry: equals --hyperframes=<capped project> from another cwd refuses with zero traffic', () => {
  const dir = makeFixture('equals-cap', { request: { lang: 'fr', ...DEFAULT_REQUEST } });
  mkdirSync(path.join(dir, '.hyperframes'), { recursive: true });
  writeFileSync(path.join(dir, '.hyperframes', 'credit-limit.json'), '{"credits":0}\n');
  const caller = path.join(TEMP_ROOT, 'caller-equals-cap');
  mkdirSync(caller, { recursive: true });
  const trace = path.join(TEMP_ROOT, 'trace-equals-cap.jsonl');
  // Non-English so an unenforced cap would show its first dispatch as the catalog
  // GET; a missing request (wrong project picked instead) can never match below.
  const res = runScript(AUDIO, [`--hyperframes=${dir}`, '--provider=heygen', '--only', 'tts'], {
    cwd: caller,
    env: childEnv({ trace, extra: { HEYGEN_API_KEY: 'dummy-heygen-key' } }),
  });
  const t = readTrace(trace);
  assert.notEqual(res.status, 0, `a capped project must refuse\n${diag(res)}`);
  assert.match(`${res.stdout}${res.stderr}`, /credit limit|cannot be priced/i, diag(res));
  assert.equal(t.length, 0, `zero traffic under the selected cap\n${traceDump(t)}`);
});

test('entry: equals --project=<capped project> from another cwd refuses with zero traffic', () => {
  const dir = makeFixture('equals-standalone-cap');
  mkdirSync(path.join(dir, '.hyperframes'), { recursive: true });
  writeFileSync(path.join(dir, '.hyperframes', 'credit-limit.json'), '{"credits":0}\n');
  const caller = path.join(TEMP_ROOT, 'caller-standalone-cap');
  mkdirSync(caller, { recursive: true });
  const trace = path.join(TEMP_ROOT, 'trace-standalone-cap.jsonl');
  const outWav = path.join(caller, 'narration.wav');
  const res = runScript(
    HEYGEN_TTS,
    ['Bonjour, ceci est un test.', '-o', outWav, `--project=${dir}`, '--lang=fr'],
    { cwd: caller, env: childEnv({ trace, extra: { HEYGEN_API_KEY: 'dummy-heygen-key' } }) },
  );
  const t = readTrace(trace);
  assert.notEqual(res.status, 0, `a capped --project must refuse\n${diag(res)}`);
  assert.match(`${res.stdout}${res.stderr}`, /credit limit|cannot be priced/i, diag(res));
  assert.equal(t.length, 0, `zero traffic under the selected cap\n${traceDump(t)}`);
  assert.ok(!existsSync(outWav), `no output may be written to the caller cwd\n${diag(res)}`);
});

test('entry: unknown and duplicate safety flags refuse before any route runs', () => {
  const dir = makeFixture('unknown-dup-flags');
  // Unknown option: strict parsing must fail visibly, before a config is read.
  const trace1 = path.join(TEMP_ROOT, 'trace-unknown-flag.jsonl');
  const res1 = runScript(AUDIO, [...audioArgv(dir), '--bogus-flag'], {
    cwd: dir,
    env: childEnv({ trace: trace1 }),
  });
  assert.notEqual(res1.status, 0, `an unknown option must fail\n${diag(res1)}`);
  assert.match(res1.stderr, /Unknown option/, diag(res1));
  assert.equal(readTrace(trace1).length, 0, `nothing may run for an unknown option\n${traceDump(readTrace(trace1))}`);
  // Duplicate safety-critical option (mixed equals/separate syntax): two
  // selections must conflict loudly instead of last-one-wins.
  const trace2 = path.join(TEMP_ROOT, 'trace-dup-provider.jsonl');
  const res2 = runScript(AUDIO, [...audioArgv(dir), '--provider=kokoro', '--provider', 'heygen'], {
    cwd: dir,
    env: childEnv({ trace: trace2, extra: { HEYGEN_API_KEY: 'dummy-heygen-key' } }),
  });
  assert.notEqual(res2.status, 0, `a duplicated --provider must fail\n${diag(res2)}`);
  assert.match(res2.stderr, /--provider may be given only once/, diag(res2));
  assert.equal(readTrace(trace2).length, 0, `nothing may run for a duplicated safety flag\n${traceDump(readTrace(trace2))}`);
  // Standalone: unknown option fails before auth resolution or any fetch.
  const trace3 = path.join(TEMP_ROOT, 'trace-standalone-unknown.jsonl');
  const res3 = runScript(HEYGEN_TTS, ['Hello there', '--bogus-flag'], {
    cwd: dir,
    env: childEnv({ trace: trace3, extra: { HEYGEN_API_KEY: 'dummy-heygen-key' } }),
  });
  assert.notEqual(res3.status, 0, `an unknown option must fail standalone\n${diag(res3)}`);
  assert.match(res3.stderr, /Unknown option/, diag(res3));
  assert.equal(readTrace(trace3).length, 0, `nothing may run for an unknown option\n${traceDump(readTrace(trace3))}`);
});

test('entry: duplicate normalized line ids refuse before any traffic', () => {
  // 1 (number) and "1" (string) normalize to the same allocator key: the second
  // line would overwrite the first's voice file and charge it twice.
  const dir = makeFixture('duplicate-ids', {
    request: {
      lines: [
        { id: 1, text: 'First spoken line.' },
        { id: '1', text: 'Second spoken line.' },
      ],
    },
  });
  const trace = path.join(TEMP_ROOT, 'trace-duplicate-ids.jsonl');
  const res = runScript(AUDIO, [...audioArgv(dir)], {
    cwd: dir,
    env: childEnv({ trace }),
  });
  assert.notEqual(res.status, 0, `duplicate line ids must be refused\n${diag(res)}`);
  assert.match(res.stderr, /duplicate line id/, diag(res));
  assert.equal(readTrace(trace).length, 0, `no route may run for duplicate ids\n${traceDump(readTrace(trace))}`);
  assert.ok(
    !existsSync(path.join(dir, 'assets', 'voice', '1.wav')),
    'no voice file may be written for duplicate ids',
  );
  assert.ok(!existsSync(path.join(dir, 'audio_meta.json')), 'the engine must exit before writing meta');
});

// ---------------------------------------------------------------------------
// File identity (review follow-up): two voice outputs must never be one file.
// Portable-name collisions (case, Unicode NFC/NFD) and outputs that are one
// inode are refused even when ids differ — portably, before provider selection
// or any write, so projects stay reusable across case-sensitive/insensitive
// and NFC/NFD disks.
// ---------------------------------------------------------------------------

test('entry: case-distinct line ids that share one voice file are refused before traffic', () => {
  // On a case-insensitive disk Intro.wav and intro.wav are one file; the refusal
  // is by portable key, so Linux (where they are separate today) refuses too.
  const dir = makeFixture('case-collision', {
    request: {
      lines: [
        { id: 'Intro', text: 'First intro line.' },
        { id: 'intro', text: 'Second intro line.' },
      ],
    },
  });
  const trace = path.join(TEMP_ROOT, 'trace-case-collision.jsonl');
  const res = runScript(AUDIO, audioArgv(dir), { cwd: dir, env: childEnv({ trace }) });
  assert.notEqual(res.status, 0, `case-colliding outputs must be refused\n${diag(res)}`);
  assert.match(res.stderr, /voice output collision/, diag(res));
  assert.match(res.stderr, /line "Intro"/, `the colliding id must be named\n${diag(res)}`);
  assert.match(res.stderr, /line "intro"/, `the colliding id must be named\n${diag(res)}`);
  assert.equal(readTrace(trace).length, 0, `no route may run\n${traceDump(readTrace(trace))}`);
  assert.ok(!existsSync(path.join(dir, 'assets/voice/Intro.wav')), 'no voice file may be written');
  assert.ok(!existsSync(path.join(dir, 'audio_meta.json')), 'the engine must exit before writing meta');
});

test('entry: Unicode NFC/NFD line ids that share one voice file are refused before traffic', () => {
  const dir = makeFixture('unicode-collision', {
    request: {
      lines: [
        // ASCII-built ids so the two byte sequences cannot be normalized away in
        // this source: NFC (precomposed e-acute) and NFD (e + combining acute) —
        // one grapheme, two sequences: the exact-id check passes, the
        // file-identity guard must catch them.
        { id: 'caf' + String.fromCharCode(0xe9), text: 'Première ligne.' },
        { id: 'cafe' + String.fromCharCode(0x301), text: 'Deuxième ligne.' },
      ],
    },
  });
  const trace = path.join(TEMP_ROOT, 'trace-unicode-collision.jsonl');
  const res = runScript(AUDIO, audioArgv(dir), { cwd: dir, env: childEnv({ trace }) });
  assert.notEqual(res.status, 0, `NFC/NFD-colliding outputs must be refused\n${diag(res)}`);
  assert.match(res.stderr, /voice output collision/, diag(res));
  assert.match(res.stderr, /Unicode-normalizing disk/, diag(res));
  assert.equal(readTrace(trace).length, 0, `no route may run\n${traceDump(readTrace(trace))}`);
  const nfcWav = path.join(dir, 'assets/voice', `caf${String.fromCharCode(0xe9)}.wav`);
  const nfdWav = path.join(dir, 'assets/voice', `cafe${String.fromCharCode(0x301)}.wav`);
  assert.ok(!existsSync(nfcWav), 'no NFC voice file may be written');
  assert.ok(!existsSync(nfdWav), 'no NFD voice file may be written');
  assert.ok(!existsSync(path.join(dir, 'audio_meta.json')), 'the engine must exit before writing meta');
});

test('entry: a suffix protecting existing content meeting a literal id is refused before traffic', () => {
  // A personal assets/voice/Intro.wav forces the allocator to protect it with the
  // suffixed Intro-2.wav — which meets the literal id intro-2 on any disk that
  // folds case, so the FINAL outputs (not the ids) must be compared.
  const dir = makeFixture('suffix-collision', {
    request: {
      lines: [
        { id: 'Intro', text: 'Personal intro file line.' },
        { id: 'intro-2', text: 'Literal intro-2 line.' },
      ],
    },
  });
  mkdirSync(path.join(dir, 'assets', 'voice'), { recursive: true });
  writeFileSync(path.join(dir, 'assets', 'voice', 'Intro.wav'), Buffer.from('personal-wav-bytes'));
  const trace = path.join(TEMP_ROOT, 'trace-suffix-collision.jsonl');
  const res = runScript(AUDIO, audioArgv(dir), { cwd: dir, env: childEnv({ trace }) });
  assert.notEqual(res.status, 0, `suffixed-alias collision must be refused\n${diag(res)}`);
  assert.match(res.stderr, /voice output collision/, diag(res));
  assert.match(res.stderr, /Intro-2\.wav/, `the suffixed alias must be named\n${diag(res)}`);
  assert.match(res.stderr, /intro-2\.wav/, `the literal id's output must be named\n${diag(res)}`);
  assert.equal(readTrace(trace).length, 0, `no route may run\n${traceDump(readTrace(trace))}`);
  assert.equal(
    readFileSync(path.join(dir, 'assets/voice/Intro.wav'), 'utf8'),
    'personal-wav-bytes',
    'the personal file the suffix protected must stay untouched',
  );
  assert.ok(!existsSync(path.join(dir, 'audio_meta.json')), 'the engine must exit before writing meta');
});

test('entry: two allocated voice outputs that are one hard-linked file are refused before traffic', () => {
  // Distinct names, distinct ids — one inode. Writing both would charge twice and
  // clobber one file through the link. The outputs exist and are recorded as
  // engine-made, so the allocator keeps them instead of suffixing them apart.
  const dir = makeFixture('hardlink-collision', {
    request: {
      lines: [
        { id: 'one', text: 'First hard-linked line.' },
        { id: 'two', text: 'Second hard-linked line.' },
      ],
    },
  });
  mkdirSync(path.join(dir, 'assets', 'voice'), { recursive: true });
  writeFileSync(path.join(dir, 'assets/voice/one.wav'), Buffer.from('shared-bytes'));
  linkSync(path.join(dir, 'assets/voice/one.wav'), path.join(dir, 'assets/voice/two.wav'));
  for (const p of ['assets/voice/one.wav', 'assets/voice/two.wav']) {
    recordInPlace(dir, {
      type: 'voice', path: p, source: 'generated', description: 'fixture', provenance: { provider: 'fixture' },
    });
  }
  const trace = path.join(TEMP_ROOT, 'trace-hardlink-collision.jsonl');
  const res = runScript(AUDIO, audioArgv(dir), { cwd: dir, env: childEnv({ trace }) });
  assert.notEqual(res.status, 0, `hard-linked outputs must be refused\n${diag(res)}`);
  assert.match(res.stderr, /voice output collision/, diag(res));
  assert.match(res.stderr, /hard link/, diag(res));
  assert.match(res.stderr, /line "one"/, `the colliding id must be named\n${diag(res)}`);
  assert.match(res.stderr, /line "two"/, `the colliding id must be named\n${diag(res)}`);
  assert.equal(readTrace(trace).length, 0, `no route may run\n${traceDump(readTrace(trace))}`);
  assert.equal(readFileSync(path.join(dir, 'assets/voice/one.wav'), 'utf8'), 'shared-bytes', 'the linked file must stay untouched');
  assert.ok(!existsSync(path.join(dir, 'audio_meta.json')), 'the engine must exit before writing meta');
});

test('entry: text after -- is spoken verbatim — no --project shadow, no duplicate guard', () => {
  // The selected project is UNCAPped while the caller's cwd holds a cap: only the
  // real --project may decide the config. The literal '--project=spoken-text'
  // after the `--` terminator is positional text (spoken as-is), never a second
  // --project selection — and the caller's cap must not shadow the selected one.
  const project = makeFixture('dashdash-project');
  const caller = path.join(TEMP_ROOT, 'caller-dashdash');
  mkdirSync(path.join(caller, '.hyperframes'), { recursive: true });
  writeFileSync(path.join(caller, '.hyperframes', 'credit-limit.json'), '{"credits":0}\n');
  const trace = path.join(TEMP_ROOT, 'trace-dashdash.jsonl');
  const res = runScript(HEYGEN_TTS, ['--project', project, '--', '--project=spoken-text'], {
    cwd: caller,
    env: childEnv({ trace, extra: { HEYGEN_API_KEY: 'dummy-heygen-key' } }),
  });
  const t = readTrace(trace);
  const f = fetchesOf(t);
  const out = `${res.stdout}${res.stderr}`;
  assert.notEqual(res.status, 0, `the mocked 500 must fail the CLI\n${diag(res)}`);
  assert.match(out, /mocked provider error/, `speech must be reached\n${diag(res)}`);
  assert.doesNotMatch(out, /credit limit|cannot be priced/i, `the caller's cap must not apply\n${diag(res)}`);
  assert.doesNotMatch(out, /may be given only once/, `text after -- must not trip the duplicate guard\n${diag(res)}`);
  assert.equal(f.length, 1, `exactly the speech POST\n${traceDump(t)}`);
  assert.match(f[0].url, /\/v3\/voices\/speech$/, traceDump(t));
  assert.equal(f[0].method, 'POST', traceDump(t));
  assert.ok(
    typeof f[0].body === 'string' && f[0].body.includes('"text":"--project=spoken-text"'),
    `the literal after -- must be the spoken text\n${traceDump(t)}`,
  );
});

test('entry: a blank line reusing a spoken line’s id is not a false collision — one mocked speech', () => {
  // The blank line shares the id but has no allocated voice file: the guard
  // iterates the allocation map, so only the one real output is counted and the
  // spoken line still reaches the mocked provider exactly once.
  const dir = makeFixture('blank-shared-id', {
    request: {
      lines: [
        { id: 'a', text: '' },
        { id: 'a', text: 'Spoken line with the shared id.' },
      ],
    },
  });
  const trace = path.join(TEMP_ROOT, 'trace-blank-shared-id.jsonl');
  const res = runScript(AUDIO, [...audioArgv(dir), '--provider=heygen'], {
    cwd: dir,
    env: childEnv({ trace, extra: { HEYGEN_API_KEY: 'dummy-heygen-key' } }),
  });
  const t = readTrace(trace);
  const f = fetchesOf(t);
  assert.doesNotMatch(res.stderr, /voice output collision/, `no false rejection\n${diag(res)}`);
  assert.notEqual(res.status, 0, `the mocked 500 must fail the engine\n${diag(res)}`);
  assert.match(`${res.stdout}${res.stderr}`, /mocked provider error/, diag(res));
  assert.equal(f.length, 1, `exactly one mocked speech POST\n${traceDump(t)}`);
  assert.match(f[0].url, /\/v3\/voices\/speech$/, traceDump(t));
  assert.ok(!existsSync(path.join(dir, 'audio_meta.json')), 'the engine must exit before writing meta');
});

test('entry: final-sigma and medial-sigma outputs are refused before any dispatch', () => {
  // Distinct ids (U+03C2 final ς vs U+03C3 medial σ): lowercasing keeps them
  // apart, but Unicode uppercasing folds both to Σ — the conservative portable
  // key must collide them so the outputs are refused with zero dispatch.
  const dir = makeFixture('sigma-collision', {
    request: {
      lines: [
        { id: 'line' + String.fromCharCode(0x3c2), text: 'Final sigma line.' },
        { id: 'line' + String.fromCharCode(0x3c3), text: 'Medial sigma line.' },
      ],
    },
  });
  const trace = path.join(TEMP_ROOT, 'trace-sigma-collision.jsonl');
  const res = runScript(AUDIO, audioArgv(dir), { cwd: dir, env: childEnv({ trace }) });
  assert.notEqual(res.status, 0, `ς/σ-colliding outputs must be refused\n${diag(res)}`);
  assert.match(res.stderr, /voice output collision/, diag(res));
  assert.equal(readTrace(trace).length, 0, `zero dispatch before refusal\n${traceDump(readTrace(trace))}`);
  assert.ok(!existsSync(path.join(dir, 'audio_meta.json')), 'the engine must exit before writing meta');
});

test('entry: ß and ẞ voice outputs are refused before any dispatch', () => {
  // The reviewer's pair: one Mac file for ß.wav and ẞ.wav, which the previous
  // upper-then-lower fold missed ("ss" vs "ß"). The collation ordering must
  // refuse them with zero mocked requests.
  const dir = makeFixture('sharp-s-collision', {
    request: {
      lines: [
        { id: 'sharp' + String.fromCharCode(0x00df), text: 'Small sharp s line.' },
        { id: 'sharp' + String.fromCharCode(0x1e9e), text: 'Capital sharp s line.' },
      ],
    },
  });
  const trace = path.join(TEMP_ROOT, 'trace-sharp-s-collision.jsonl');
  const res = runScript(AUDIO, audioArgv(dir), { cwd: dir, env: childEnv({ trace }) });
  assert.notEqual(res.status, 0, `ß/ẞ-colliding outputs must be refused\n${diag(res)}`);
  assert.match(res.stderr, /voice output collision/, diag(res));
  assert.equal(readTrace(trace).length, 0, `zero mocked requests before dispatch\n${traceDump(readTrace(trace))}`);
  assert.ok(!existsSync(path.join(dir, 'audio_meta.json')), 'the engine must exit before writing meta');
});

// ---------------------------------------------------------------------------
// Cleanup: move the disposable fixture root to the Trash (never rm); retained
// if the helper is unavailable, like the installer suite does.
// ---------------------------------------------------------------------------

after(() => {
  try {
    spawnSync('trash', [TEMP_ROOT], { stdio: 'ignore', timeout: 30_000 });
  } catch {
    // Retained; TEMP_ROOT is printed by the failure messages if it ever matters.
  }
});
