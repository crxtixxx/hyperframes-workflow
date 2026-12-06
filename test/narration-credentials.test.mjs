// DA-015 payer-audit follow-up — credential-resolution coverage for heygen.mjs:
// the parsed HTTP destination guard, project-origin provenance across projects,
// and damaged OAuth records in strict narration mode. Everything runs in-process
// against a sandbox: fetch is a recording sentinel, all credentials are
// synthetic, and no provider or network is ever contacted.
//
//   node --test test/narration-credentials.test.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO_ROOT = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const HEYGEN_LIB = path.join(REPO_ROOT, 'pack/skills/media-use/audio/scripts/lib/heygen.mjs');

// ── Sandbox ──────────────────────────────────────────────────────────────────

const TMP_BASE = path.join(realpathSync(os.tmpdir()), 'opencode');
mkdirSync(TMP_BASE, { recursive: true });
const TEMP_ROOT = realpathSync(mkdtempSync(path.join(TMP_BASE, 'hyperframes-credentials-test-')));
const sandbox = path.join(TEMP_ROOT, 'sandbox');
mkdirSync(sandbox, { recursive: true });

// Two projects, two HeyGen aliases: A owns HEYGEN_API_KEY, B owns HYPERFRAMES_API_KEY.
const projA = path.join(sandbox, 'proj-a');
const projB = path.join(sandbox, 'proj-b');
// A folder whose ≤5-ancestor .env window stays inside the sandbox and finds none.
const projEmpty = path.join(sandbox, 'nested', 'a', 'b');
mkdirSync(projA, { recursive: true });
mkdirSync(projB, { recursive: true });
mkdirSync(projEmpty, { recursive: true });
writeFileSync(path.join(projA, '.env'), 'HEYGEN_API_KEY=project-a-key\n');
writeFileSync(path.join(projB, '.env'), 'HYPERFRAMES_API_KEY=project-b-key\n');

const OAUTH = {
  access_token: 'synthetic-token',
  client_id: 'Zg3LF4FCLoeJoGs2YqMtZ17g',
  token_endpoint: 'https://api2.heygen.com/v1/oauth/token',
};
function configDir(name, cred) {
  const dir = mkdtempSync(path.join(TEMP_ROOT, `cfg-${name}-`));
  if (cred) writeFileSync(path.join(dir, 'credentials'), JSON.stringify(cred));
  return dir;
}
const cfgEmpty = configDir('empty');
const cfgValid = configDir('valid', { oauth: { ...OAUTH, expires_at: '2099-01-01T00:00:00.000Z' } });
const cfgNoExpiry = configDir('noexpiry', { oauth: { ...OAUTH } });
const cfgExpired = configDir('expired', { oauth: { ...OAUTH, expires_at: '2020-01-01T00:00:00.000Z' } });
const cfgStoreKey = configDir('storekey', { api_key: 'stored-api-key' });
// Damaged records: an OAuth entry with no usable token, and one whose supplied
// expiry does not parse.
const cfgDamagedToken = configDir('damagedtoken', { oauth: { ...OAUTH, access_token: undefined } });
const cfgDamagedExpiry = configDir(
  'damagedexpiry',
  { oauth: { ...OAUTH, expires_at: 'not-a-date' } },
);

// ── Helpers ──────────────────────────────────────────────────────────────────

// Ambient credential/config keys scrubbed before every scenario so the shell
// cannot rewrite an expectation.
const ENV_KEYS = [
  'HEYGEN_API_KEY', 'HYPERFRAMES_API_KEY', 'HEYGEN_ACCESS_TOKEN', 'HEYGEN_API_BASE',
  'HEYGEN_ALLOW_HTTP', 'ELEVENLABS_API_KEY', 'HYPERFRAMES_CONFIG_DIR', 'HYPERFRAMES_ENV',
  'HYPERFRAMES_PROJECT_ENV_ORIGINS', 'HYPERFRAMES_PROJECT_ENV_YIELDED',
  'HYPERFRAMES_OAUTH_CLIENT_ID', 'HYPERFRAMES_OAUTH_TOKEN_URL',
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

const importHeygen = () => import(pathToFileURL(HEYGEN_LIB).href);

// Recording fetch sentinel: any call is captured (and refused), so "no fetch"
// assertions are positive evidence, not an absent trace.
async function withSentinel(fn) {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    throw new Error(`network disabled in tests: ${url}`);
  };
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = real;
  }
}

// ── 1. Destination guard: parsed protocol, not a string prefix ───────────────

test('destination: uppercase HTTP base is rejected before any fetch without HEYGEN_ALLOW_HTTP', async () => {
  await withEnv(
    {
      HEYGEN_API_BASE: 'HTTP://Gw.Example.test',
      HEYGEN_API_KEY: 'shell-key',
      HYPERFRAMES_CONFIG_DIR: cfgValid,
    },
    async () => {
      await withSentinel(async (calls) => {
        const { heygenBase, heygenJSON, heygenAuthHeaders } = await importHeygen();
        assert.throws(() => heygenBase(), /HEYGEN_ALLOW_HTTP=1 to allow it/, 'parsed http: needs the opt-in');
        await assert.rejects(
          () => heygenJSON('/voices', { headers: heygenAuthHeaders() }),
          /uses HTTP/,
          'the request path rejects the destination before fetching',
        );
        assert.equal(calls.length, 0, `no fetch may reach a plaintext destination\n${calls.join('\n')}`);
        // With the opt-in the same destination is accepted, normalized, and still
        // classified as a gateway (the gateway key wins).
        process.env.HEYGEN_ALLOW_HTTP = '1';
        assert.equal(heygenBase(), 'http://gw.example.test/v3');
        assert.equal(heygenAuthHeaders()['X-Api-Key'], 'shell-key');
      });
    },
  );
});

test('destination: known HTTPS bases keep their classification; unusable URLs are rejected', async () => {
  // A native HeyGen host resolves native credentials (the injected token), proving
  // classification is unchanged for plain HTTPS.
  await withEnv(
    {
      HEYGEN_API_BASE: 'HTTPS://API.HEYGEN.COM',
      HEYGEN_API_KEY: 'shell-key',
      HEYGEN_ACCESS_TOKEN: 'injected-token',
      HYPERFRAMES_CONFIG_DIR: cfgValid,
    },
    async () => {
      const { heygenBase, heygenAuthHeaders } = await importHeygen();
      assert.equal(heygenBase(), 'https://api.heygen.com/v3');
      assert.equal(
        heygenAuthHeaders()['Authorization'],
        'Bearer injected-token',
        'native base keeps native credential order',
      );
    },
  );
  // A gateway with a path prefix is accepted over HTTPS without the opt-in.
  await withEnv(
    { HEYGEN_API_BASE: 'HTTPS://Gw.Example.test/api/', HEYGEN_API_KEY: 'shell-key', HYPERFRAMES_CONFIG_DIR: cfgEmpty },
    async () => {
      const { heygenBase, heygenAuthHeaders } = await importHeygen();
      assert.equal(heygenBase(), 'https://gw.example.test/api/v3');
      assert.equal(heygenAuthHeaders()['X-Api-Key'], 'shell-key', 'gateway classification intact');
    },
  );
  await withEnv({ HEYGEN_API_BASE: 'ftp://files.example.test' }, async () => {
    const { heygenBase } = await importHeygen();
    assert.throws(() => heygenBase(), /http\(s\)/, 'non-HTTP(S) destinations are rejected');
  });
  await withEnv({ HEYGEN_API_BASE: 'not a url' }, async () => {
    const { heygenBase } = await importHeygen();
    assert.throws(() => heygenBase(), /not a valid absolute URL/, 'invalid URLs are rejected');
  });
});

// ── 2. Project-origin provenance across projects ─────────────────────────────

test('provenance: alias keys are released across projects; personal keys keep their slot', async () => {
  // (a) The record ties HEYGEN_API_KEY to project A (via a non-canonical spelling,
  // so only a canonical comparison keeps it); HYPERFRAMES_API_KEY is the person's
  // own shell value with no record. The project key must not take the shell slot.
  await withEnv(
    {
      HEYGEN_API_KEY: 'project-a-key',
      HYPERFRAMES_API_KEY: 'personal-shell-key',
      HYPERFRAMES_PROJECT_ENV_ORIGINS: JSON.stringify({ HEYGEN_API_KEY: path.join(sandbox, 'x', '..', 'proj-a') }),
      HYPERFRAMES_CONFIG_DIR: cfgEmpty,
    },
    async () => {
      const { loadEnvFromDir, heygenAuthHeaders } = await importHeygen();
      loadEnvFromDir(projA);
      assert.equal(
        heygenAuthHeaders()['X-Api-Key'],
        'personal-shell-key',
        'the personal alias outranks the recorded project key',
      );
    },
  );
  // (b) An expired saved session must surface even though a recorded project key
  // is present — the project key may not stand in as the shell credential.
  await withEnv(
    {
      HEYGEN_API_KEY: 'project-a-expired-competition',
      HYPERFRAMES_PROJECT_ENV_ORIGINS: JSON.stringify({ HEYGEN_API_KEY: projA }),
      HYPERFRAMES_CONFIG_DIR: cfgExpired,
    },
    async () => {
      const { loadEnvFromDir, heygenAuthHeaders } = await importHeygen();
      loadEnvFromDir(projA);
      assert.throws(() => heygenAuthHeaders(), /OAuth token expired/, 'the saved session’s own diagnostic wins');
    },
  );
  // (c) Loading project B releases A's recorded alias and adds B's own values;
  // an unrecorded personal value is retained.
  await withEnv(
    {
      HEYGEN_API_KEY: 'cross-project-key',
      ELEVENLABS_API_KEY: 'personal-eleven',
      HYPERFRAMES_PROJECT_ENV_ORIGINS: JSON.stringify({ HEYGEN_API_KEY: projA }),
      HYPERFRAMES_CONFIG_DIR: cfgEmpty,
    },
    async () => {
      const { loadEnvFromDir } = await importHeygen();
      loadEnvFromDir(projB);
      assert.equal(process.env.HEYGEN_API_KEY, undefined, "project A's alias is released");
      assert.equal(process.env.HYPERFRAMES_API_KEY, 'project-b-key', "project B's own .env value is loaded");
      assert.equal(process.env.ELEVENLABS_API_KEY, 'personal-eleven', 'personal env vars are retained');
    },
  );
  // (d) With no .env in the window, provenance-marked keys are discarded rather
  // than read as personal.
  await withEnv(
    {
      HEYGEN_API_KEY: 'no-env-project-key',
      ELEVENLABS_API_KEY: 'personal-eleven-no-env',
      HYPERFRAMES_PROJECT_ENV_ORIGINS: JSON.stringify({ HEYGEN_API_KEY: projA }),
      HYPERFRAMES_CONFIG_DIR: cfgEmpty,
    },
    async () => {
      const { loadEnvFromDir } = await importHeygen();
      loadEnvFromDir(projEmpty);
      assert.equal(process.env.HEYGEN_API_KEY, undefined, 'a recorded key with no selected .env is discarded');
      assert.equal(process.env.ELEVENLABS_API_KEY, 'personal-eleven-no-env', 'unrecorded values survive');
    },
  );
});

test('provenance: a recognized project key is used only as the project key, with its note', async () => {
  await withEnv(
    {
      HEYGEN_API_KEY: 'noted-key',
      HYPERFRAMES_PROJECT_ENV_ORIGINS: JSON.stringify({ HEYGEN_API_KEY: projA }),
      HYPERFRAMES_CONFIG_DIR: cfgEmpty,
    },
    async () => {
      const { loadEnvFromDir, heygenAuthHeaders } = await importHeygen();
      loadEnvFromDir(projA);
      const written = [];
      const realWrite = process.stderr.write.bind(process.stderr);
      process.stderr.write = (chunk) => (written.push(String(chunk)), true);
      let headers;
      try {
        headers = heygenAuthHeaders();
      } finally {
        process.stderr.write = realWrite;
      }
      assert.equal(headers['X-Api-Key'], 'noted-key', 'used only as the project key when nothing else is saved');
      assert.ok(
        written.join('').includes(path.join(projA, '.env')),
        `the note must name the project .env\n${written.join('')}`,
      );
    },
  );
});

test('provenance: strict narration refuses a project-sourced key as gateway auth', async () => {
  await withEnv(
    {
      HEYGEN_API_BASE: 'https://gw.example.test',
      HEYGEN_API_KEY: 'gw-project-key',
      HYPERFRAMES_PROJECT_ENV_ORIGINS: JSON.stringify({ HEYGEN_API_KEY: projA }),
      HYPERFRAMES_CONFIG_DIR: cfgEmpty,
    },
    async () => {
      const { loadEnvFromDir, heygenAuthHeaders } = await importHeygen();
      loadEnvFromDir(projA);
      assert.throws(
        () => heygenAuthHeaders({ allowApiKeyFallback: false }),
        /came from/,
        'the strict narration route never pays for a project-sourced key',
      );
      assert.equal(heygenAuthHeaders()['X-Api-Key'], 'gw-project-key', 'non-strict gateway behavior unchanged');
    },
  );
});

// ── 3. Damaged OAuth records in strict narration ─────────────────────────────

test('damaged login: strict refuses before any API key; valid/expired/store-only controls unchanged', async () => {
  // No usable token string plus a competing shell API key: strict reports the
  // damaged record; non-strict keeps its previous answer.
  await withEnv({ HYPERFRAMES_CONFIG_DIR: cfgDamagedToken, HEYGEN_API_KEY: 'shell-key' }, async () => {
    const { heygenAuthHeaders } = await importHeygen();
    assert.throws(
      () => heygenAuthHeaders({ allowApiKeyFallback: false }),
      /can't be read \(OAuth record without a valid access token\)/,
      'the actionable saved-login diagnostic surfaces before any API-key fallback',
    );
    assert.equal(heygenAuthHeaders()['X-Api-Key'], 'shell-key', 'non-strict behavior is unchanged');
  });
  // A supplied expiry that does not parse fails strict too.
  await withEnv({ HYPERFRAMES_CONFIG_DIR: cfgDamagedExpiry, HEYGEN_API_KEY: 'shell-key' }, async () => {
    const { heygenAuthHeaders } = await importHeygen();
    assert.throws(
      () => heygenAuthHeaders({ allowApiKeyFallback: false }),
      /OAuth record with an invalid expires_at/,
      'an invalid provided expiry fails instead of reading as unexpired',
    );
  });
  // Controls: a valid session, a valid session with no expiry field at all (the
  // compatibility case), an expired session, and a store that is API-key only.
  await withEnv({ HYPERFRAMES_CONFIG_DIR: cfgValid }, async () => {
    const { heygenAuthHeaders } = await importHeygen();
    assert.equal(heygenAuthHeaders({ allowApiKeyFallback: false })['Authorization'], 'Bearer synthetic-token');
  });
  await withEnv({ HYPERFRAMES_CONFIG_DIR: cfgNoExpiry }, async () => {
    const { heygenAuthHeaders } = await importHeygen();
    assert.equal(
      heygenAuthHeaders({ allowApiKeyFallback: false })['Authorization'],
      'Bearer synthetic-token',
      'an absent expiry keeps its previous answer',
    );
  });
  await withEnv({ HYPERFRAMES_CONFIG_DIR: cfgExpired }, async () => {
    const { heygenAuthHeaders } = await importHeygen();
    assert.throws(() => heygenAuthHeaders({ allowApiKeyFallback: false }), /OAuth token expired/);
  });
  await withEnv({ HYPERFRAMES_CONFIG_DIR: cfgStoreKey }, async () => {
    const { heygenAuthHeaders } = await importHeygen();
    assert.equal(heygenAuthHeaders({ allowApiKeyFallback: false })['X-Api-Key'], 'stored-api-key');
  });
});

// ── 4. Redirect policy on authenticated narration calls ──────────────────────

// Fetch mock that answers a synthetic 200 and records every call, so the policy
// under test is asserted from the options the library actually passed.
async function withFetchMock(fn) {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = real;
  }
}

test('redirect: authenticated HeyGen JSON refuses redirects; ordinary HTTPS unchanged', async () => {
  await withEnv({ HYPERFRAMES_CONFIG_DIR: cfgEmpty }, async () => {
    await withFetchMock(async (calls) => {
      const { heygenJSON } = await importHeygen();
      const payload = await heygenJSON('/voices/speech', {
        method: 'POST',
        headers: { 'X-Api-Key': 'synthetic-key' },
        body: { text: 'synthetic line' },
      });
      assert.deepEqual(payload, { ok: true }, 'a normal HTTPS 200 still parses');
      assert.equal(calls.length, 1, `exactly one request — no replay\n${JSON.stringify(calls)}`);
      assert.equal(
        calls[0].url,
        'https://api.heygen.com/v3/voices/speech',
        'ordinary HTTPS destination unchanged',
      );
      assert.equal(calls[0].opts.redirect, 'error', 'the authenticated request must refuse redirects');
      assert.equal(calls[0].opts.method, 'POST');
      assert.equal(calls[0].opts.headers['X-Api-Key'], 'synthetic-key');
    });
  });
});

test('redirect: Gemini narration POST refuses redirects; synthetic payload completes', async () => {
  const geminiTts = path.join(REPO_ROOT, 'pack/skills/media-use/audio/scripts/lib/gemini-tts.mjs');
  const { synthesizeGemini } = await import(pathToFileURL(geminiTts).href);
  const calls = [];
  const wav = Buffer.alloc(48);
  wav.write('RIFF', 0);
  wav.write('WAVE', 8);
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    return new Response(
      JSON.stringify({
        status: 'completed',
        steps: [
          {
            type: 'model_output',
            content: [
              { type: 'audio', mime_type: 'audio/wav', data: wav.toString('base64') },
            ],
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
  const result = await synthesizeGemini(
    { text: 'synthetic narration line', wavAbs: path.join(TEMP_ROOT, 'gemini-synth.wav') },
    {
      fetchImpl,
      authenticate: () => ({
        secret: 'synthetic-gemini-key',
        headers: { 'x-goog-api-key': 'synthetic-gemini-key' },
      }),
    },
  );
  assert.equal(result.ok, true, `synthesis completes over the mocked call\n${result.error ?? ''}`);
  assert.equal(calls.length, 1, `exactly one request — no replay\n${JSON.stringify(calls)}`);
  assert.equal(
    calls[0].url,
    'https://generativelanguage.googleapis.com/v1beta/interactions',
    'ordinary HTTPS destination unchanged',
  );
  assert.equal(calls[0].opts.redirect, 'error', 'the narration POST must refuse redirects');
  assert.equal(calls[0].opts.method, 'POST');
  assert.equal(calls[0].opts.headers['x-goog-api-key'], 'synthetic-gemini-key');
});

test('destination: credentials, query or fragment in the base are refused without echoing them', async () => {
  const cases = [
    { base: 'https://user:pass@gw.example.test', secret: 'user:pass' },
    { base: 'https://gw.example.test/api?token=super-secret-query', secret: 'super-secret-query' },
    { base: 'https://gw.example.test/api#frag-secret', secret: 'frag-secret' },
    // Bare delimiters: the parser reports an empty search/hash, but the raw '?'
    // or '#' still serializes into the request URL — refused all the same.
    { base: 'HTTPS://Gw.Example.test?', secret: '?' },
    { base: 'HTTPS://Gw.Example.test#', secret: '#' },
    { base: 'HTTPS://Gw.Example.test/api?', secret: '?' },
    { base: 'HTTPS://Gw.Example.test/api#', secret: '#' },
  ];
  for (const { base, secret } of cases) {
    await withEnv({ HEYGEN_API_BASE: base }, async () => {
      const { heygenBase } = await importHeygen();
      assert.throws(
        () => heygenBase(),
        (error) => {
          const message = String(error.message);
          assert.match(message, /plain http\(s\) origin/);
          assert.ok(!message.includes(secret), `must not echo the configured value\n${message}`);
          return true;
        },
        `must refuse: ${base}`,
      );
    });
  }
  // The ordinary gateway path prefix is untouched by the refusal.
  await withEnv({ HEYGEN_API_BASE: 'HTTPS://Gw.Example.test/api/' }, async () => {
    const { heygenBase } = await importHeygen();
    assert.equal(heygenBase(), 'https://gw.example.test/api/v3');
  });
  // Percent-encoded literals in a valid path are not delimiters: allowed.
  await withEnv({ HEYGEN_API_BASE: 'HTTPS://Gw.Example.test/path%3Fx%3Dy' }, async () => {
    const { heygenBase } = await importHeygen();
    assert.equal(heygenBase(), 'https://gw.example.test/path%3Fx%3Dy/v3');
  });
});

// ── 5. Strict store: dangling links and truthiness-masked fields ─────────────

test('strict store: dangling credential paths are unreadable, not absent', async () => {
  // (a) The credentials file is a link whose target is gone: readFileSync's ENOENT
  // must not read it as "no login" under strict.
  const cfgDanglingFile = configDir('dangling-file');
  symlinkSync(
    path.join(cfgDanglingFile, 'gone-target'),
    path.join(cfgDanglingFile, 'credentials'),
  );
  await withEnv({ HYPERFRAMES_CONFIG_DIR: cfgDanglingFile, HEYGEN_API_KEY: 'shell-key' }, async () => {
    const { heygenAuthHeaders } = await importHeygen();
    assert.throws(
      () => heygenAuthHeaders({ allowApiKeyFallback: false }),
      /\(dangling link\)/,
      'strict surfaces the broken store before the shell key',
    );
    assert.equal(heygenAuthHeaders()['X-Api-Key'], 'shell-key', 'non-strict keeps its previous answer');
  });
  // (b) The config dir itself is a dangling link.
  const linkParent = mkdtempSync(path.join(TEMP_ROOT, 'cfg-parent-'));
  const cfgDanglingDir = path.join(linkParent, 'cfg-link');
  symlinkSync(path.join(linkParent, 'gone'), cfgDanglingDir);
  await withEnv({ HYPERFRAMES_CONFIG_DIR: cfgDanglingDir, HEYGEN_API_KEY: 'shell-key' }, async () => {
    const { heygenAuthHeaders } = await importHeygen();
    assert.throws(
      () => heygenAuthHeaders({ allowApiKeyFallback: false }),
      /\(dangling config dir link\)/,
      'strict surfaces the broken config dir before the shell key',
    );
    assert.equal(heygenAuthHeaders()['X-Api-Key'], 'shell-key', 'non-strict keeps its previous answer');
  });
  // (c) Dev mode: the dev parent inside the config dir dangles.
  const cfgDev = mkdtempSync(path.join(TEMP_ROOT, 'cfg-dev-'));
  symlinkSync(path.join(cfgDev, 'gone-dev'), path.join(cfgDev, 'dev'));
  await withEnv(
    { HYPERFRAMES_CONFIG_DIR: cfgDev, HYPERFRAMES_ENV: 'dev', HEYGEN_API_KEY: 'shell-key' },
    async () => {
      const { heygenAuthHeaders } = await importHeygen();
      assert.throws(
        () => heygenAuthHeaders({ allowApiKeyFallback: false }),
        /\(dangling config dir link\)/,
        'strict surfaces the dangling dev parent',
      );
    },
  );
  // (d) A link to a real store stays a valid store; genuine absence still allows
  // the explicitly selected API key.
  const cfgLinked = configDir('linked', { oauth: { ...OAUTH, expires_at: '2099-01-01T00:00:00.000Z' } });
  const linkHolder = mkdtempSync(path.join(TEMP_ROOT, 'cfg-linkholder-'));
  symlinkSync(path.join(cfgLinked, 'credentials'), path.join(linkHolder, 'credentials'));
  await withEnv({ HYPERFRAMES_CONFIG_DIR: linkHolder }, async () => {
    const { heygenAuthHeaders } = await importHeygen();
    assert.equal(
      heygenAuthHeaders({ allowApiKeyFallback: false })['Authorization'],
      'Bearer synthetic-token',
      'a link to a real store is a valid store',
    );
  });
  await withEnv({ HYPERFRAMES_CONFIG_DIR: cfgEmpty, HEYGEN_API_KEY: 'explicit-key' }, async () => {
    const { heygenAuthHeaders } = await importHeygen();
    assert.equal(
      heygenAuthHeaders({ allowApiKeyFallback: false })['X-Api-Key'],
      'explicit-key',
      'genuine absence still allows the explicitly selected API key',
    );
  });
});

test('strict store: truthiness-masked OAuth fields are refused; legacy oauth:null stays benign', async () => {
  const cases = [
    { label: 'numeric token', oauth: { ...OAUTH, access_token: 12345 }, expect: 'OAuth record without a valid access token' },
    { label: 'object token', oauth: { ...OAUTH, access_token: { nested: true } }, expect: 'OAuth record without a valid access token' },
    { label: 'whitespace token', oauth: { ...OAUTH, access_token: '   ' }, expect: 'OAuth record without a valid access token' },
    { label: 'false expiry', oauth: { ...OAUTH, expires_at: false }, expect: 'OAuth record with an invalid expires_at' },
    { label: 'null expiry', oauth: { ...OAUTH, expires_at: null }, expect: 'OAuth record with an invalid expires_at' },
    { label: 'empty expiry', oauth: { ...OAUTH, expires_at: '' }, expect: 'OAuth record with an invalid expires_at' },
    { label: 'unparsable expiry', oauth: { ...OAUTH, expires_at: 'not-a-date' }, expect: 'OAuth record with an invalid expires_at' },
  ];
  for (const [i, c] of cases.entries()) {
    const cfg = configDir(`masked-${i}`, { oauth: c.oauth });
    await withEnv({ HYPERFRAMES_CONFIG_DIR: cfg, HEYGEN_API_KEY: 'shell-key' }, async () => {
      const { heygenAuthHeaders } = await importHeygen();
      assert.throws(
        () => heygenAuthHeaders({ allowApiKeyFallback: false }),
        (error) => String(error.message).includes(`can't be read (${c.expect})`),
        `${c.label} must be refused under strict auth`,
      );
    });
  }
  // Legacy `oauth: null` alongside a stored key: ambiguous but benign, unchanged.
  const cfgLegacy = configDir('legacy-null', { oauth: null, api_key: 'legacy-key' });
  await withEnv({ HYPERFRAMES_CONFIG_DIR: cfgLegacy }, async () => {
    const { heygenAuthHeaders } = await importHeygen();
    assert.equal(heygenAuthHeaders({ allowApiKeyFallback: false })['X-Api-Key'], 'legacy-key');
  });
});

test('strict store: a supplied epoch expiry is expired, not absent; non-strict unchanged', async () => {
  // 0 (epoch) must not slip through the legacy truthiness check as "absent", and
  // 1 must behave the same way — both are dates long in the past.
  for (const at of [0, 1]) {
    const cfg = configDir(`epoch-${at}`, { oauth: { ...OAUTH, expires_at: at } });
    await withEnv({ HYPERFRAMES_CONFIG_DIR: cfg }, async () => {
      const { heygenAuthHeaders } = await importHeygen();
      assert.throws(
        () => heygenAuthHeaders({ allowApiKeyFallback: false }),
        /OAuth token expired/,
        `strict must read expires_at: ${at} as a supplied, expired date`,
      );
    });
  }
  // Non-strict keeps its existing answer for the epoch value (truthiness as before).
  await withEnv(
    { HYPERFRAMES_CONFIG_DIR: configDir('epoch-nonstrict', { oauth: { ...OAUTH, expires_at: 0 } }) },
    async () => {
      const { heygenAuthHeaders } = await importHeygen();
      assert.equal(
        heygenAuthHeaders()['Authorization'],
        'Bearer synthetic-token',
        'non-strict behavior is unchanged',
      );
    },
  );
  // A genuinely absent expiry keeps compatibility under strict (cfgNoExpiry).
  await withEnv({ HYPERFRAMES_CONFIG_DIR: cfgNoExpiry }, async () => {
    const { heygenAuthHeaders } = await importHeygen();
    assert.equal(heygenAuthHeaders({ allowApiKeyFallback: false })['Authorization'], 'Bearer synthetic-token');
  });
});

// ── Cleanup: move the disposable fixture root to the Trash (never rm) ────────

after(() => {
  try {
    spawnSync('trash', [TEMP_ROOT], { stdio: 'ignore', timeout: 30_000 });
  } catch {
    // Retained; TEMP_ROOT is printed by the failure messages if it ever matters.
  }
});
