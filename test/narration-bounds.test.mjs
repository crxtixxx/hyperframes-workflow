// DA-020 / DA-021 — remote TTS bounds and manifest provenance regression tests.
//
// Run from the repository root with:
//
//   node --test test/narration-bounds.test.mjs
//
// Contract under test:
//
//   * `heygenJSON` carries a deadline. With no caller signal it uses the shared
//     TTS deadline, and a timeout is one Error ("timed out after <N>s") — never a
//     silent hang and never a second request.
//   * `synthesizeHeygen` keeps `{ ok, words, error }` and reports stages
//     distinctly: `heygen tts: request timed out after <N>s` for a stalled JSON
//     exchange, `heygen tts: media download timed out after <N>s` for a stalled
//     download, `heygen tts: media download failed: <reason>` for a blocked host,
//     redirect loop, non-OK response or transport error, and
//     `heygen tts: media exceeds <N> bytes` for a declared or streamed body past
//     the cap. Nothing is resubmitted, and a refused oversized body is cancelled
//     rather than left open.
//   * The shared limits read the environment at call time: blanks and non-numbers
//     fall back to the defaults, numbers clamp into range.
//   * `recordInPlace` dedupe identity includes `type` and normalized provenance,
//     so replacing audio with another provider appends a new record while an
//     identical record still no-ops.
//
// Every test stubs fetch (or the injected deps): no provider is contacted, no
// credential is read, and no external program runs. Disposable fixtures live in
// the pre-approved temp area and are removed at the end.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

import { heygenJSON } from '../pack/skills/media-use/audio/scripts/lib/heygen.mjs';
import { synthesizeHeygen } from '../pack/skills/media-use/audio/scripts/lib/tts.mjs';
import { readManifest, recordInPlace } from '../pack/skills/media-use/scripts/lib/manifest.mjs';
import { ttsMaxBytes, ttsTimeoutMs } from '../pack/skills/media-use/scripts/lib/remote-limits.mjs';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const TMP_BASE = path.join(realpathSync(os.tmpdir()), 'opencode');
mkdirSync(TMP_BASE, { recursive: true });
const TEMP_ROOT = realpathSync(mkdtempSync(path.join(TMP_BASE, 'narration-bounds-test-')));

// An uncapped project (no .hyperframes/credit-limit.json), so the DA-016 budget
// guard is not what fails a test here.
function makeProject(name) {
  const dir = path.join(TEMP_ROOT, name);
  mkdirSync(path.join(dir, 'assets', 'voice'), { recursive: true });
  return dir;
}

const SYNTHETIC_HEADERS = { 'X-Api-Key': 'synthetic-test-key' };

// The env overrides are read at call time; restore whatever the shell had.
async function withEnv(overrides, fn) {
  const saved = new Map(Object.keys(overrides).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(overrides)) process.env[key] = value;
  try {
    return await fn();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

// A stalled provider socket: the promise rejects with an AbortError when the
// caller's signal aborts. The ref'd interval stands in for the open socket a real
// fetch holds, because AbortSignal.timeout's own timer does not keep the loop
// alive on its own; it is cleared on abort or when the test restores fetch.
function stalledFetch(onCall) {
  return (url, opts = {}) => {
    onCall?.();
    return new Promise((_, reject) => {
      const keep = setInterval(() => {}, 50);
      const fail = () => {
        clearInterval(keep);
        reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }));
      };
      if (opts.signal?.aborted) return fail();
      opts.signal?.addEventListener('abort', fail, { once: true });
      opts.signal?.addEventListener('abort', () => clearInterval(keep), { once: true });
    });
  };
}

function synthesize(project, extra = {}) {
  return synthesizeHeygen(
    {
      text: 'A bounded line.',
      voiceId: 'synthetic-voice',
      lang: 'en',
      speed: 1,
      wavAbs: path.join(project, 'assets', 'voice', 'line.wav'),
    },
    { projectDir: project, heygenAuthHeaders: () => SYNTHETIC_HEADERS, ...extra },
  );
}

// A body-free response stub: enough of a Response for fetchMedia/readCappedBody.
function mediaResponse({ declared, body } = {}) {
  const headers = new Headers();
  if (declared != null) headers.set('content-length', String(declared));
  return { ok: true, status: 200, headers, body: body ?? null };
}

// Set one env var, run fn synchronously, then restore it (including "was unset").
function withVar(name, raw, fn) {
  const had = Object.prototype.hasOwnProperty.call(process.env, name);
  const saved = process.env[name];
  if (raw === undefined) delete process.env[name];
  else process.env[name] = raw;
  try {
    return fn();
  } finally {
    if (had) process.env[name] = saved;
    else delete process.env[name];
  }
}

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

test('limits: env overrides fall back on blanks/non-numbers and clamp the rest', () => {
  const timeoutCases = [
    [undefined, 120000],
    ['', 120000],
    ['   ', 120000],
    ['abc', 120000],
    ['0', 100],
    ['-5', 100],
    ['50', 100],
    ['100', 100],
    ['5000', 5000],
    ['250.9', 250],
    ['600000', 600000],
    ['600001', 600000],
    ['1e12', 600000],
  ];
  for (const [raw, expected] of timeoutCases) {
    withVar('HYPERFRAMES_TTS_TIMEOUT_MS', raw, () => {
      assert.equal(ttsTimeoutMs(), expected, `HYPERFRAMES_TTS_TIMEOUT_MS=${String(raw)}`);
    });
  }

  const byteCases = [
    [undefined, 67108864],
    ['', 67108864],
    ['abc', 67108864],
    ['0', 1],
    ['-5', 1],
    ['1', 1],
    ['64', 64],
    ['268435456', 268435456],
    ['268435457', 268435456],
    ['1e12', 268435456],
    ['250.9', 250],
  ];
  for (const [raw, expected] of byteCases) {
    withVar('HYPERFRAMES_TTS_MAX_BYTES', raw, () => {
      assert.equal(ttsMaxBytes(), expected, `HYPERFRAMES_TTS_MAX_BYTES=${String(raw)}`);
    });
  }
});

// ---------------------------------------------------------------------------
// Deadline
// ---------------------------------------------------------------------------

test('bounds: a stalled JSON request fails at the deadline, once, with the tts prefix', async () => {
  const project = makeProject('stalled-json');
  await withEnv({ HYPERFRAMES_TTS_TIMEOUT_MS: '100' }, async () => {
    const realFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = stalledFetch(() => {
      calls += 1;
    });
    try {
      // The transport itself rejects with a timeout wording.
      const started = Date.now();
      await assert.rejects(
        () =>
          heygenJSON('/voices/speech', {
            method: 'POST',
            headers: SYNTHETIC_HEADERS,
            body: { text: 'synthetic line' },
          }),
        (error) => {
          assert.match(String(error?.message), /timed out after [\d.]+s/u, `unexpected error: ${error?.message}`);
          return true;
        },
      );
      const jsonMs = Date.now() - started;
      assert.ok(jsonMs < 3000, `the JSON deadline must fire promptly, took ${jsonMs}ms`);

      // The TTS entry point names the stage and keeps its return shape.
      const synthStart = Date.now();
      const result = await synthesize(project);
      const synthMs = Date.now() - synthStart;
      assert.deepEqual(Object.keys(result).sort(), ['error', 'ok', 'words'], 'return shape unchanged');
      assert.equal(result.ok, false, 'a stalled request is a failure, not a success');
      assert.match(
        String(result.error),
        /^heygen tts: request timed out after [\d.]+s/u,
        `the TTS stage prefix must be exact: ${result.error}`,
      );
      assert.ok(synthMs < 3000, `the TTS deadline must fire promptly, took ${synthMs}ms`);
      assert.equal(calls, 2, 'one request per attempt — a timeout is never resubmitted');
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

// ---------------------------------------------------------------------------
// Media cap
// ---------------------------------------------------------------------------

async function cappedRun(project, fetchImpl) {
  return synthesize(project, {
    heygenJSON: async () => ({ data: { audio_url: 'https://example.invalid/a.mp3' } }),
    fetch: fetchImpl,
    transcodeToWav: () => true,
  });
}

test('bounds: an oversized declared media body is cancelled and fails with the media prefix', async () => {
  const project = makeProject('cap-declared');
  await withEnv({ HYPERFRAMES_TTS_MAX_BYTES: '64' }, async () => {
    let cancels = 0;
    const body = {
      cancel() {
        cancels += 1;
        return Promise.resolve();
      },
    };
    const result = await cappedRun(project, async () => mediaResponse({ declared: 999999, body }));
    assert.equal(result.ok, false, 'a body past the cap is a failure');
    assert.match(
      String(result.error),
      /^heygen tts: media exceeds 64 bytes/u,
      `the declared-size failure must name the cap: ${result.error}`,
    );
    assert.equal(result.words, null);
    assert.equal(cancels, 1, 'the refused body must be cancelled, not left open until process exit');
  });
});

test('bounds: an oversized streamed media body fails with the media prefix', async () => {
  const project = makeProject('cap-streamed');
  await withEnv({ HYPERFRAMES_TTS_MAX_BYTES: '64' }, async () => {
    const result = await cappedRun(project, async () =>
      mediaResponse({
        body: (async function* () {
          yield Buffer.alloc(60);
          yield Buffer.alloc(60);
        })(),
      }),
    );
    assert.equal(result.ok, false, 'a streamed body past the cap is a failure');
    assert.match(
      String(result.error),
      /^heygen tts: media exceeds 64 bytes/u,
      `the streamed-size failure must name the cap: ${result.error}`,
    );
  });
});

test('bounds: a body under the cap still succeeds (control)', async () => {
  const project = makeProject('cap-control');
  await withEnv({ HYPERFRAMES_TTS_MAX_BYTES: '64' }, async () => {
    const result = await cappedRun(project, async () =>
      mediaResponse({
        declared: 12,
        body: (async function* () {
          yield Buffer.alloc(12);
        })(),
      }),
    );
    assert.equal(result.ok, true, `a small body must still synthesize: ${result.error ?? ''}`);
  });
});

// ---------------------------------------------------------------------------
// Media download stage
// ---------------------------------------------------------------------------

test('bounds: a stalled media download has its own timeout wording, once', async () => {
  const project = makeProject('stalled-media');
  await withEnv({ HYPERFRAMES_TTS_TIMEOUT_MS: '100' }, async () => {
    let calls = 0;
    const started = Date.now();
    const result = await synthesize(project, {
      heygenJSON: async () => ({ data: { audio_url: 'https://example.invalid/a.mp3' } }),
      fetch: stalledFetch(() => {
        calls += 1;
      }),
    });
    const ms = Date.now() - started;
    assert.equal(result.ok, false, 'a stalled download is a failure, not a success');
    assert.match(
      String(result.error),
      /^heygen tts: media download timed out after [\d.]+s/u,
      `the download stage has its own wording: ${result.error}`,
    );
    assert.equal(calls, 1, 'the download is attempted once — a timeout is never resubmitted');
    assert.ok(ms < 3000, `the download deadline must fire promptly, took ${ms}ms`);
  });
});

test('bounds: the media download follows a public redirect, then succeeds', async () => {
  const project = makeProject('media-redirect');
  const calls = [];
  const result = await synthesize(project, {
    heygenJSON: async () => ({ data: { audio_url: 'https://example.invalid/a.mp3' } }),
    fetch: async (url) => {
      calls.push(String(url));
      if (calls.length === 1)
        return {
          ok: false,
          status: 302,
          headers: new Headers({ location: 'https://example.invalid/final.mp3' }),
          body: null,
        };
      return mediaResponse({
        declared: 12,
        body: (async function* () {
          yield Buffer.alloc(12);
        })(),
      });
    },
    transcodeToWav: () => true,
  });
  assert.equal(result.ok, true, `a public redirect hop is allowed: ${result.error ?? ''}`);
  assert.deepEqual(calls, [
    'https://example.invalid/a.mp3',
    'https://example.invalid/final.mp3',
  ]);
});

test('bounds: a non-OK audio_url response keeps the media stage prefix, once', async () => {
  const project = makeProject('media-http-error');
  let calls = 0;
  const result = await synthesize(project, {
    heygenJSON: async () => ({ data: { audio_url: 'https://example.invalid/a.mp3' } }),
    fetch: async () => {
      calls += 1;
      return { ok: false, status: 410, headers: new Headers(), body: null };
    },
  });
  assert.equal(result.ok, false, 'a non-OK download is a failure');
  assert.equal(result.words, null, 'words stay null on a failed download');
  assert.equal(
    result.error,
    'heygen tts: media download failed: HTTP 410',
    `the media stage prefix must survive an HTTP error: ${result.error}`,
  );
  assert.equal(calls, 1, 'a non-OK response is never retried');
});

test('bounds: media-download failures name the stage instead of escaping bare', async () => {
  const project = makeProject('media-failures');

  // 1. A redirect loop: fetchMedia refuses after its hop budget.
  const looped = await synthesize(project, {
    heygenJSON: async () => ({ data: { audio_url: 'https://example.invalid/a.mp3' } }),
    fetch: async () => ({
      ok: false,
      status: 302,
      headers: new Headers({ location: 'https://example.invalid/loop.mp3' }),
      body: null,
    }),
    transcodeToWav: () => true,
  });
  assert.equal(looped.ok, false);
  assert.equal(
    looped.error,
    'heygen tts: media download failed: Media download exceeded redirect limit',
    `a redirect loop keeps the stage prefix: ${looped.error}`,
  );

  // 2. A non-public destination: the provider suggests a host we refuse to dial.
  const blocked = await synthesize(project, {
    heygenJSON: async () => ({ data: { audio_url: 'http://127.0.0.1/a.mp3' } }),
    fetch: async () => {
      throw new Error('fetch must not run for a blocked URL');
    },
  });
  assert.equal(blocked.ok, false);
  assert.equal(
    blocked.error,
    'heygen tts: media download failed: Media download blocked: URL is not public HTTP(S)',
    `a blocked host keeps the stage prefix: ${blocked.error}`,
  );

  // 3. An abort that did not come from our deadline is still the download stage.
  const aborted = await synthesize(project, {
    heygenJSON: async () => ({ data: { audio_url: 'https://example.invalid/a.mp3' } }),
    fetch: async () => {
      throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
    },
  });
  assert.equal(aborted.ok, false);
  assert.match(
    String(aborted.error),
    /^heygen tts: media download timed out after [\d.]+s/u,
    `an aborted download maps to the media timeout wording: ${aborted.error}`,
  );
});

// ---------------------------------------------------------------------------
// JSON body read
// ---------------------------------------------------------------------------

test('bounds: a stall while reading the JSON body is classified as a timeout', async () => {
  await withEnv({ HYPERFRAMES_TTS_TIMEOUT_MS: '100' }, async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => {
        throw Object.assign(new Error('The operation was aborted due to timeout'), {
          name: 'TimeoutError',
        });
      },
    });
    try {
      await assert.rejects(
        () => heygenJSON('/voices', {}),
        (error) => {
          assert.match(
            String(error?.message),
            /timed out after [\d.]+s/u,
            `a body-read stall must be classified: ${error?.message}`,
          );
          return true;
        },
      );
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

// ---------------------------------------------------------------------------
// Provenance-aware dedupe
// ---------------------------------------------------------------------------

test('provenance: a different provider appends; an identical record no-ops; a new type appends', () => {
  const project = makeProject('provenance');
  const path_ = 'assets/voice/line.wav';
  writeFileSync(path.join(project, path_), Buffer.from('synthetic-wav-bytes'));

  const base = {
    type: 'voice',
    path: path_,
    source: 'generated',
    description: 'Opening line',
    duration: 1.24,
  };

  const first = recordInPlace(project, {
    ...base,
    provenance: { provider: 'heygen', prompt: 'Calm  narrator' },
  });
  assert.equal(first.provenance.provider, 'heygen');
  assert.equal(readManifest(project).length, 1, 'the first record is appended');

  // Same identity, same normalized prompt (whitespace-insensitive): no new record.
  recordInPlace(project, {
    ...base,
    provenance: { prompt: 'calm narrator', provider: 'heygen' },
  });
  assert.equal(readManifest(project).length, 1, 'an identical record must not append');

  // Replacing the audio elsewhere changes provenance: the new provider is recorded.
  const replaced = recordInPlace(project, {
    ...base,
    provenance: { provider: 'elevenlabs', prompt: 'calm narrator' },
  });
  const afterReplace = readManifest(project);
  assert.equal(afterReplace.length, 2, 'a changed provider must append a record');
  assert.equal(afterReplace.at(-1).provenance.provider, 'elevenlabs');
  assert.equal(replaced.id, 'voice_002', 'the appended record gets the next free id');

  // The same replacement again is a no-op.
  recordInPlace(project, {
    ...base,
    provenance: { provider: 'elevenlabs', prompt: 'calm narrator' },
  });
  assert.equal(readManifest(project).length, 2, 'the replacement record is itself deduped');

  // A changed type is a changed identity, even with everything else equal.
  recordInPlace(project, {
    ...base,
    type: 'sfx',
    provenance: { provider: 'elevenlabs', prompt: 'calm narrator' },
  });
  const afterType = readManifest(project);
  assert.equal(afterType.length, 3, 'a changed type must append a record');
  assert.equal(afterType.at(-1).type, 'sfx');
  assert.equal(afterType.at(-1).provenance.provider, 'elevenlabs');
});

// ---------------------------------------------------------------------------
// Cleanup: the whole root is this file's own disposable fixture.
// ---------------------------------------------------------------------------

after(() => {
  rmSync(TEMP_ROOT, { recursive: true, force: true });
});
