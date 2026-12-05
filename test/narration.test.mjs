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

import assert from 'node:assert/strict';
import cp, { spawnSync } from 'node:child_process';
import {
  appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
  record({ type: "fetch", method: opts.method || "GET", url: String(url), headers: opts.headers || {} });
  if (mode === "catalog-ok" && /\/voices\?/.test(String(url))) {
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

test('entry: explicit HeyGen — one mocked speech request with the expected headers, no media download', () => {
  const dir = makeFixture('explicit-heygen');
  const trace = path.join(TEMP_ROOT, 'trace-explicit-heygen.jsonl');
  const res = runScript(AUDIO, [...audioArgv(dir), '--provider', 'heygen'], {
    cwd: dir,
    env: childEnv({ trace, extra: { HEYGEN_API_KEY: 'dummy-heygen-key' } }),
  });
  const t = readTrace(trace);
  const f = fetchesOf(t);
  assert.equal(res.status, 0, diag(res));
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
  assert.equal(readMeta(dir).tts_provider, 'heygen', diag(res));
});

test('entry: explicit HeyGen non-English voice — catalog and speech carry the same resolved headers', () => {
  const dir = makeFixture('heygen-catalog', { request: { lang: 'fr', ...DEFAULT_REQUEST } });
  const trace = path.join(TEMP_ROOT, 'trace-heygen-catalog.jsonl');
  const res = runScript(AUDIO, [...audioArgv(dir), '--provider', 'heygen'], {
    cwd: dir,
    env: childEnv({ trace, fetchMode: 'catalog-ok', extra: { HEYGEN_API_KEY: 'dummy-heygen-key' } }),
  });
  const t = readTrace(trace);
  const f = fetchesOf(t);
  assert.equal(res.status, 0, diag(res));
  assert.match(res.stderr, /· tts: heygen/, diag(res));
  assert.equal(f.length, 2, `one catalog request + one speech request\n${traceDump(t)}`);
  assert.match(f[0].url, /\/v3\/voices\?/, `catalog endpoint\n${traceDump(t)}`);
  assert.equal(f[0].method, 'GET', traceDump(t));
  assert.match(f[1].url, /\/v3\/voices\/speech$/, `speech endpoint\n${traceDump(t)}`);
  assert.equal(f[1].method, 'POST', traceDump(t));
  // The single resolved header set must reach both the catalog and the speech call.
  const authOf = (entry) => ({
    'X-Api-Key': entry.headers['X-Api-Key'],
    'X-HeyGen-Client-Source': entry.headers['X-HeyGen-Client-Source'],
  });
  assert.deepEqual(authOf(f[0]), authOf(f[1]), `same resolved headers on catalog and speech\n${traceDump(t)}`);
  assert.equal(f[0].headers['X-Api-Key'], 'dummy-heygen-key', traceDump(t));
  assert.ok(!t.some((e) => e.type === 'spawn'), `no other route may run\n${traceDump(t)}`);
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
// real ~/.hyperframes) can never leak into an assertion.
const ENV_KEYS = [
  'HEYGEN_API_KEY', 'HYPERFRAMES_API_KEY', 'HEYGEN_ACCESS_TOKEN', 'HEYGEN_API_BASE',
  'HEYGEN_ALLOW_HTTP', 'ELEVENLABS_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY',
  'GOOGLE_APPLICATION_CREDENTIALS', 'GCS_CREDS', 'HYPERFRAMES_CONFIG_DIR', 'HYPERFRAMES_ENV',
  'HYPERFRAMES_PROJECT_ENV_ORIGINS', 'HYPERFRAMES_PROJECT_ENV_YIELDED', 'HYPERFRAMES_PYTHON',
  'HYPERFRAMES_CLI_ENTRY',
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
