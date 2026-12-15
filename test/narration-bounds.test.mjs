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
//     exchange, `heygen tts: media exceeds <N> bytes` for a declared or streamed
//     body past the cap. Nothing is resubmitted.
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

test('bounds: an oversized declared media body fails with the media prefix', async () => {
  const project = makeProject('cap-declared');
  await withEnv({ HYPERFRAMES_TTS_MAX_BYTES: '64' }, async () => {
    const result = await cappedRun(project, async () => mediaResponse({ declared: 999999 }));
    assert.equal(result.ok, false, 'a body past the cap is a failure');
    assert.match(
      String(result.error),
      /^heygen tts: media exceeds 64 bytes/u,
      `the declared-size failure must name the cap: ${result.error}`,
    );
    assert.equal(result.words, null);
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
