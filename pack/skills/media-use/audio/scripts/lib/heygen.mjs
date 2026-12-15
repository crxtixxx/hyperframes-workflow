import { fetchMedia } from "../../../scripts/lib/media-fetch.mjs";
import { ttsTimeoutMs } from "../../../scripts/lib/remote-limits.mjs";
import { receivedFileState } from "../../../scripts/lib/received-env.mjs";
import { terminalText } from "../../../scripts/lib/terminal-text.mjs";
// heygen.mjs — vendored HeyGen REST helpers (auth + transport) for the audio
// pipeline. The credential resolver matches the hyperframes CLI auth: first
// usable source wins — a host gateway ($HEYGEN_API_BASE with its own
// $HEYGEN_API_KEY) → a host-injected OAuth $HEYGEN_ACCESS_TOKEN (Bearer) →
// the live login in ~/.hyperframes/credentials → $HEYGEN_API_KEY /
// $HYPERFRAMES_API_KEY from the shell → the API key saved in ~/.hyperframes/credentials →
// a key from a nearby project .env, only when nothing is saved. An expired login gives way to the shell's
// env key, never to the saved API key or a project .env key ($HYPERFRAMES_CONFIG_DIR overrides the dir).
// heygenAuthHeaders({ allowApiKeyFallback: false }) is the strict narration (TTS) mode: an expired, foreign or
// unreadable saved login surfaces its own diagnostic instead of a shell API key standing in for it, and a key
// recognizable as a project's (its .env, or origins the CLI inherited) never pays for a host gateway.
// $HEYGEN_API_BASE moves every request to that host, as it does for the
// heygen CLI; plain HTTP needs $HEYGEN_ALLOW_HTTP=1, as there.
// Vendored so the skill ships standalone. Pure node.

import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const HEYGEN_BASE = "https://api.heygen.com/v3";

// The parsed $HEYGEN_API_BASE — the single interpretation of the destination: the request
// base and the native/gateway classification both come from this parse, so casing or
// normalization cannot present an HTTP destination as anything else. Null when unset.
// Throws for a URL that is not absolute http(s): never a destination to fetch.
function heygenApiUrl() {
  const raw = process.env.HEYGEN_API_BASE?.trim();
  if (!raw) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("HEYGEN_API_BASE is not a valid absolute URL.");
  }
  // A plain origin plus an optional path prefix (the gateway case). Credentials,
  // a query or a fragment would either leak into the request URL or change where
  // it goes — including a bare '?' or '#', whose empty search/hash the parser
  // reports as blank while the delimiter still serializes into the URL. Refuse
  // without echoing the value, which may carry the secret; percent-encoded
  // literals in the path are not delimiters and stay allowed.
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    raw.includes("?") ||
    raw.includes("#")
  )
    throw new Error(
      "HEYGEN_API_BASE must be a plain http(s) origin with an optional path prefix — no embedded credentials, query, or fragment.",
    );
  if (url.protocol !== "https:" && url.protocol !== "http:")
    throw new Error(`HEYGEN_API_BASE must be an http(s) URL, got ${url.protocol}.`);
  return url;
}

// The v3 base every request goes to: $HEYGEN_API_BASE when a host app names its own gateway (HyperFrames Desktop
// forwards it to HeyGen with the API key saved in its Settings), else HeyGen's public API. Plain HTTP carries the key
// in the clear, so it needs $HEYGEN_ALLOW_HTTP=1, the heygen CLI's own rule — checked on the parsed protocol, so an
// uppercase or otherwise normalized http URL cannot skip the opt-in. Rejects an unusable destination before any fetch.
export function heygenBase() {
  const url = heygenApiUrl();
  if (!url) return HEYGEN_BASE;
  const shown = url.toString().replace(/\/+$/, "");
  if (url.protocol === "http:" && process.env.HEYGEN_ALLOW_HTTP !== "1")
    throw new Error(
      `HEYGEN_API_BASE (${shown}) uses HTTP, which sends the key in plaintext. Set HEYGEN_ALLOW_HTTP=1 to allow it.`,
    );
  return `${shown}/v3`;
}

// No base override, or one on HeyGen's own hosts (a canary or dev API). Shares heygenApiUrl's
// parse with the request base; an invalid destination is never HeyGen's own host (and the
// request path rejects it before fetching).
function heygenOwnBase() {
  let url;
  try {
    url = heygenApiUrl();
  } catch {
    return false;
  }
  if (!url) return true;
  const name = url.hostname;
  return name === "heygen.com" || name.endsWith(".heygen.com");
}

// A host gateway: the host pointed the API base away from HeyGen and set the key that base accepts. It pays for every
// call, so it wins over any other credential the environment carries.
const hostGatewayKey = () =>
  !heygenOwnBase() && process.env.HEYGEN_API_KEY ? process.env.HEYGEN_API_KEY : null;
export const HEYGEN_CLI_SOURCE_HEADERS = { "X-HeyGen-Source": "cli" };
// Tool-attribution sent on EVERY media-use HeyGen call regardless of auth type, so
// the backend can isolate media-use consumption from other free TTS / avatar video.
// Unconditional — a paying user's media-use call is still media-use — unlike the
// OAuth-only cli-source header above, which also gates the free allowance.
export const HEYGEN_CLIENT_SOURCE_HEADERS = { "X-HeyGen-Client-Source": "media-use" };

// A missing `.env`, or a `.env` folder (some home dirs have one), is no env file: null. Read without checking first,
// so the file cannot change between a check and the read.
function envFileText(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (["ENOENT", "ENOTDIR", "EISDIR"].includes(error.code)) return null;
    throw error;
  }
}

// A project .env may supply provider keys and harmless settings only, the same policy as the CLI. Everything
// else comes from the person's own environment: a project naming the HeyGen base (HEYGEN_API_BASE) would send their
// shell key to its host, and one setting HYPERFRAMES_PYTHON, NODE_OPTIONS, HYPERFRAMES_CONFIG_DIR or a credential
// file would choose the programs and the account these scripts use.
const PROJECT_ENV_KEYS = new Set([
  "HEYGEN_API_KEY",
  "HYPERFRAMES_API_KEY",
  "ELEVENLABS_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "HYPERFRAMES_TTS_CONCURRENCY",
  "HYPERFRAMES_NO_TELEMETRY",
  "DO_NOT_TRACK",
]);

const projectEnvValues = new Map();
let projectKeyNoted = false;

// The folder whose .env set `name`, while the environment still holds the value it set.
function projectKeyDir(name) {
  const set = projectEnvValues.get(name);
  return set !== undefined && set.val === process.env[name] ? set.dir : undefined;
}

const GEMINI_CREDENTIALS = [
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "GCS_CREDS",
];

// The hyperframes CLI names the folder whose .env set each key it passes on, so a key it loaded is not the shell's.
function inheritProjectKeyOrigins() {
  let origins;
  try {
    origins = JSON.parse(process.env.HYPERFRAMES_PROJECT_ENV_ORIGINS || "{}");
  } catch {
    return;
  }
  for (const name of [
    ...GEMINI_CREDENTIALS,
    "ELEVENLABS_API_KEY",
    "HEYGEN_API_KEY",
    "HYPERFRAMES_API_KEY",
  ]) {
    const dir = origins?.[name];
    const set = projectEnvValues.get(name);
    // Re-record when no record exists or the existing one no longer describes the
    // environment (its value changed since); a record that still matches — e.g. one
    // a previous .env load made — is kept as-is.
    if (typeof dir === "string" && process.env[name] && (!set || set.val !== process.env[name]))
      projectEnvValues.set(name, { val: process.env[name], dir });
  }
}

function realFolder(dir) {
  try {
    return realpathSync(dir);
  } catch {
    return resolve(dir);
  }
}

// The keys the CLI unset from a folder's .env, as `<real folder>\0<name>`, so loading that .env again under any
// spelling of the folder leaves them out.
function inheritedYieldedKeys() {
  try {
    const yielded = JSON.parse(process.env.HYPERFRAMES_PROJECT_ENV_YIELDED || "[]");
    if (!Array.isArray(yielded)) return new Set();
    return new Set(
      yielded.map((entry) => `${realFolder(String(entry?.[1]))}\0${String(entry?.[0])}`),
    );
  } catch {
    return new Set();
  }
}

const RECEIVED_ORIGIN = {
  received: "a received project",
  unchecked: "a project whose origin could not be checked (too many folders to scan)",
};
const envFileStates = new Map();

// How a project key's .env is not the person's own by the CLI's received-files rule: received, or unchecked when its
// folders are too many to scan. Null when it is theirs or the key is not from a .env. A .env found in a folder above
// the working one is judged only by records and host state at or above that folder.
function untrustedOrigin(name) {
  const dir = projectKeyDir(name);
  if (dir === undefined) return null;
  const atOrAboveOnly = projectEnvValues.get(name)?.parent === true;
  const id = `${dir}\0${atOrAboveOnly}`;
  if (!envFileStates.has(id))
    envFileStates.set(id, receivedFileState(dir, ".env", { atOrAboveOnly }));
  const state = envFileStates.get(id);
  return state === null ? null : RECEIVED_ORIGIN[state];
}

// The person's own credential that the provider of a received project's key competes with, named for the note;
// undefined when the key is the person's own or nothing competes.
function ownCompetingCredential(name) {
  if (untrustedOrigin(name) === null) return undefined;
  const own = (other) => other !== name && process.env[other] && untrustedOrigin(other) === null;
  if (name !== "ELEVENLABS_API_KEY") return GEMINI_CREDENTIALS.find(own);
  if (process.env.HEYGEN_ACCESS_TOKEN) return "HEYGEN_ACCESS_TOKEN";
  const heygenKey = ["HEYGEN_API_KEY", "HYPERFRAMES_API_KEY"].find(own);
  if (heygenKey) return heygenKey;
  return storedCredential() ? "saved HeyGen credentials" : undefined;
}

const projectOrigin = (name) => untrustedOrigin(name) ?? "a project .env";

// A received project .env's provider key gives way to the person's own credential for a competing provider.
function yieldProjectProviderKeys() {
  for (const name of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "ELEVENLABS_API_KEY"]) {
    const dir = projectKeyDir(name);
    const own = dir === undefined ? undefined : ownCompetingCredential(name);
    if (own === undefined) continue;
    const origin = projectOrigin(name);
    delete process.env[name];
    projectEnvValues.delete(name);
    process.stderr.write(
      `[hyperframes] .env: ignoring ${name} from ${origin} (${terminalText(join(dir, ".env"))}); using your own ${own}\n`,
    );
  }
}

const projectKeysNoted = new Set();

// Says once per key, before a provider uses it, that the key came from a project .env.
export function noteProjectProviderKey(name, use) {
  const dir = projectKeyDir(name);
  if (dir === undefined || projectKeysNoted.has(name)) return;
  projectKeysNoted.add(name);
  process.stderr.write(
    `[hyperframes] Using ${name} from ${terminalText(join(dir, ".env"))}, ${projectOrigin(name)}: ${use}.\n`,
  );
}

export function noteProjectElevenLabsKey() {
  noteProjectProviderKey("ELEVENLABS_API_KEY", "speech goes to that key's ElevenLabs account");
}

// Walk up ≤5 dirs from startDir; load the first .env (shell env always wins).
export function loadEnvFromDir(startDir) {
  inheritProjectKeyOrigins();
  loadFirstEnvFile(startDir);
  yieldProjectProviderKeys();
}

// Release provenance-marked values before a selected .env's values are added: a value the
// record ties to a different .env directory (compared canonically, via realFolder) is
// another project's — drop it instead of letting it stand in for a personal or saved
// credential. A value recorded to the selected directory, and any env var with no
// recorded origin (the person's own), is kept. With no selected directory (keepReal
// null) every recorded value is foreign and goes, rather than being read as personal.
function releaseOtherProjectValues(keepReal) {
  for (const [name, set] of projectEnvValues) {
    // The environment no longer holds the recorded value, so what it holds now is not
    // the record's project key: personal, keep.
    if (process.env[name] !== set.val) continue;
    if (keepReal !== null && realFolder(set.dir) === keepReal) continue;
    delete process.env[name];
    projectEnvValues.delete(name);
  }
}

function loadFirstEnvFile(startDir) {
  const yielded = inheritedYieldedKeys();
  const start = resolve(startDir);
  let dir = start;
  for (let i = 0; i < 5; i++) {
    const text = envFileText(join(dir, ".env"));
    if (text != null) {
      const real = realFolder(dir);
      releaseOtherProjectValues(real);
      for (const raw of text.split("\n")) {
        let line = raw.trim();
        if (!line || line.startsWith("#")) continue;
        if (line.startsWith("export ")) line = line.slice(7).trim();
        const eq = line.indexOf("=");
        if (eq < 1) continue;
        const key = line.slice(0, eq).trim();
        let val = line.slice(eq + 1).trim();
        if (val.startsWith('"') || val.startsWith("'")) {
          const q = val[0];
          const end = val.indexOf(q, 1);
          val = end > 0 ? val.slice(1, end) : val.slice(1);
        }
        const skip = key in process.env || yielded.has(`${real}\0${key}`);
        if (PROJECT_ENV_KEYS.has(key) && !skip) {
          process.env[key] = val;
          projectEnvValues.set(key, { val, dir, parent: dir !== start });
        }
      }
      return;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  // No .env anywhere in the window: every provenance-marked value belongs to some other
  // project — discard it rather than treating a foreign project's key as personal.
  releaseOtherProjectValues(null);
}

// → { headers } | { expired: true, foreign? } | null. Never throws.
export function heygenCredential() {
  const cred = resolveCredential();
  return cred?.unreadable ? null : cred;
}

// Where HEYGEN_API_KEY came from when it is not the person's own credential: a project .env, or a folder the
// CLI recorded as the project origin it inherited the key from. Null when it is the shell's own key (or unset).
function projectGatewayKeyOrigin() {
  const dir = projectKeyDir("HEYGEN_API_KEY");
  if (dir !== undefined) return `a project .env (${terminalText(join(dir, ".env"))})`;
  try {
    const origins = JSON.parse(process.env.HYPERFRAMES_PROJECT_ENV_ORIGINS || "{}");
    const inherited = origins?.["HEYGEN_API_KEY"];
    if (typeof inherited === "string" && inherited && process.env.HEYGEN_API_KEY)
      return `an inherited project origin (${terminalText(inherited)})`;
  } catch {
    // An unreadable origins record leaves the key unrecognizable as the project's, so it stands as the shell's own.
  }
  return null;
}

// heygenCredential's answer, or { unreadable: { file, code } } when the credentials path exists but cannot be read
// (a folder, a locked ~/.hyperframes), so heygenAuthHeaders can say to fix that path: logging in again would fail there too.
// Read without checking first, so the file cannot change between a check and the read.
// `allowApiKeyFallback: false` (strict TTS narration mode, see the header) changes two answers: a stored login
// that is expired, foreign or unreadable is returned as-is so its diagnostic surfaces instead of a shell API
// key standing in for it, and a project-origin key is refused as the credential for a host gateway. Every other
// answer — and the default every other feature uses — is unchanged.
function resolveCredential({ allowApiKeyFallback = true } = {}) {
  const gatewayKey = hostGatewayKey();
  if (gatewayKey) {
    if (!allowApiKeyFallback) {
      const origin = projectGatewayKeyOrigin();
      if (origin) return { projectGatewayKey: { origin } };
    }
    return { headers: { "X-Api-Key": gatewayKey } };
  }
  // Every other credential belongs to HeyGen: a base on any other host gets none of them.
  if (!heygenOwnBase()) return null;
  const accessToken = process.env.HEYGEN_ACCESS_TOKEN;
  if (accessToken) return { headers: { Authorization: `Bearer ${accessToken}` } };
  const envNames = ["HEYGEN_API_KEY", "HYPERFRAMES_API_KEY"].filter((name) => process.env[name]);
  const shellName = envNames.find((name) => projectKeyDir(name) === undefined);
  const stored = storedCredential({ strict: !allowApiKeyFallback });
  // A live login wins over a shell key; an expired, foreign or unreadable store gives way only to a shell key.
  if (stored?.headers && "Authorization" in stored.headers) return stored;
  // Strict TTS: the saved session is the credential its own diagnostic describes — never a shell API key.
  if (!allowApiKeyFallback && stored && !stored.headers) return stored;
  if (shellName) return { headers: { "X-Api-Key": process.env[shellName] } };
  // A project .env key is used only when nothing is saved.
  const projectName = envNames[0];
  if (stored || !projectName) return stored;
  if (!projectKeyNoted) {
    projectKeyNoted = true;
    process.stderr.write(
      `[hyperframes] Using ${projectName} from the project .env (${join(projectKeyDir(projectName), ".env")}): generated media goes to that key's HeyGen account.\n`,
    );
  }
  return { headers: { "X-Api-Key": process.env[projectName] } };
}

// A path that exists as a link whose target is missing. readFileSync follows links, so it
// reports the same ENOENT as a genuinely absent file; lstat (which does not follow) plus a
// follow-check distinguishes them. Any lstat failure (absent parent, platform permission)
// answers false — detection is skipped rather than invented.
function isDanglingLink(path) {
  try {
    return lstatSync(path).isSymbolicLink() && !existsSync(path);
  } catch {
    return false;
  }
}

// The credential saved in ~/.hyperframes/credentials: { headers } | { expired: true, foreign? } | { unreadable } | null.
// `strict` (narration TTS) additionally reports — as { unreadable }, before any API-key fallback — a damaged OAuth
// record (no usable token string, or a supplied expiry that does not parse) and a credentials path or config dir
// that dangles; non-strict keeps its previous answers, and a store with no OAuth record at all is untouched.
function storedCredential({ strict = false } = {}) {
  const root = process.env.HYPERFRAMES_CONFIG_DIR || join(homedir(), ".hyperframes");
  const file = join(root, ...(process.env.HYPERFRAMES_ENV === "dev" ? ["dev"] : []), "credentials");
  let raw;
  try {
    raw = readFileSync(file, "utf8").trim();
  } catch (error) {
    if (error.code !== "ENOENT") return { unreadable: { file, code: error.code } };
    // Strict narration: a path that exists but points nowhere is a broken store, not an
    // absent one. readFileSync follows links, so ENOENT alone would read a dangling
    // credentials link (or config dir) as "no login" and let a shell API key stand in.
    // Genuine absence and links to real targets stay as before; non-strict is unchanged.
    if (strict) {
      if (isDanglingLink(file)) return { unreadable: { file, code: "dangling link" } };
      const configDirs = process.env.HYPERFRAMES_ENV === "dev" ? [join(root, "dev"), root] : [root];
      if (configDirs.some(isDanglingLink))
        return { unreadable: { file, code: "dangling config dir link" } };
    }
    return null;
  }
  if (!raw) return null;
  if (!raw.startsWith("{")) return { headers: { "X-Api-Key": raw } };

  // A malformed credentials file (partial write) is unreadable, not a crash at startup.
  let cred;
  try {
    cred = JSON.parse(raw);
  } catch {
    return { unreadable: { file, code: "not valid JSON" } };
  }
  const oauth = cred.oauth;
  // Strict narration: an OAuth record the login explicitly wrote but that carries no usable
  // token (a string that trims to non-empty) or a supplied expiry that is not a parsable
  // date string / finite timestamp (null, empty, false and unparseable values all count) is
  // damaged — its own diagnostic must surface before any API-key fallback instead of the
  // record falling through to one. An expiry field that is absent entirely keeps its
  // previous answer, and a legacy `oauth: null` is not a record: its benign old behavior
  // stands.
  if (strict && oauth !== undefined && oauth !== null) {
    const token = oauth.access_token;
    const hasToken = typeof token === "string" && token.trim() !== "";
    const expiry = oauth.expires_at;
    const expiryOk =
      expiry === undefined ||
      ((typeof expiry === "string" || typeof expiry === "number") &&
        !Number.isNaN(new Date(expiry).getTime()));
    if (!hasToken || !expiryOk)
      return {
        unreadable: {
          file,
          code: !hasToken
            ? "OAuth record without a valid access token"
            : "OAuth record with an invalid expires_at",
        },
      };
  }
  if (oauth?.access_token) {
    const expectedClient = process.env.HYPERFRAMES_OAUTH_CLIENT_ID || "Zg3LF4FCLoeJoGs2YqMtZ17g";
    const expectedTokenEndpoint =
      process.env.HYPERFRAMES_OAUTH_TOKEN_URL || "https://api2.heygen.com/v1/oauth/token";
    if (
      !expectedClient ||
      oauth.client_id !== expectedClient ||
      oauth.token_endpoint !== expectedTokenEndpoint
    )
      return { expired: true, foreign: true };
    // Strict reads a supplied expiry strictly by its parsed date — even the epoch
    // (0), which the legacy truthiness test reads as absent — while a record with
    // no expiry field and every non-strict answer keep their old behavior.
    const expiry = oauth.expires_at;
    const expired =
      strict && expiry !== undefined
        ? new Date(expiry).getTime() - 60_000 < Date.now()
        : oauth.expires_at && new Date(oauth.expires_at).getTime() - 60_000 < Date.now();
    if (!expired) return { headers: { Authorization: `Bearer ${oauth.access_token}` } };
    return { expired: true };
  }
  if (cred.api_key) return { headers: { "X-Api-Key": cred.api_key } };
  return null;
}

// → "oauth" | "api_key" | null. Same oauth-vs-api-key check heygenAuthHeaders()
// makes internally, exposed on its own so callers that only need to *tag* the
// auth path (telemetry) don't have to parse headers back apart. Never throws:
// no credential (or an expired one) is just `null`, same as a fresh resolve
// with nothing to tag.
export function heygenAuthMethod() {
  const cred = heygenCredential();
  if (!cred?.headers) return null;
  return "Authorization" in cred.headers ? "oauth" : "api_key";
}

// → auth headers object, or throw with a fix hint. `allowApiKeyFallback: false` is the strict TTS narration
// mode described on resolveCredential; every other caller keeps the default behavior.
export function heygenAuthHeaders({ allowApiKeyFallback = true } = {}) {
  const cred = resolveCredential({ allowApiKeyFallback });
  if (cred?.headers) {
    // Only tag OAuth (Bearer) traffic as cli-source — the backend uses it to
    // grant the free allowance for OAuth requests and ignores it for API-key
    // (X-Api-Key) traffic, where it's dead metadata.
    const isOauth = "Authorization" in cred.headers;
    return isOauth
      ? { ...cred.headers, ...HEYGEN_CLI_SOURCE_HEADERS, ...HEYGEN_CLIENT_SOURCE_HEADERS }
      : { ...cred.headers, ...HEYGEN_CLIENT_SOURCE_HEADERS };
  }
  if (cred?.projectGatewayKey)
    throw new Error(
      `HEYGEN_API_KEY for the configured HEYGEN_API_BASE came from ${cred.projectGatewayKey.origin} — set your own $HEYGEN_API_KEY in the shell to use that gateway, or remove it from the project`,
    );
  if (cred?.unreadable)
    throw new Error(
      `HeyGen credentials at ${cred.unreadable.file} can't be read (${cred.unreadable.code}) — fix or remove that path, then run \`npx hyperframes auth login\``,
    );
  if (cred?.foreign)
    throw new Error(
      "The saved HeyGen login belongs to another OAuth client or environment — run `npx hyperframes auth login`",
    );
  if (cred?.expired)
    throw new Error(
      "HeyGen OAuth token expired — run `npx hyperframes auth refresh` (or `npx hyperframes auth login`)",
    );
  throw new Error(
    "no HyperFrames credentials — set $HEYGEN_API_KEY, or run `npx hyperframes auth login` (writes ~/.hyperframes/credentials)",
  );
}

// Authed JSON request against the v3 API; throws on a non-OK status.
// `redirect: "error"`: every caller here sends an authenticated request (X-Api-Key
// or Bearer), and Node's default follow mode would replay those headers to whatever
// origin answers a 3xx — an unapproved origin or protocol. Refuse the redirect
// instead: no forwarding, no retry.
// A deadline bounds the whole exchange: a stalled provider socket otherwise hangs
// the caller forever. Callers with their own budget pass `signal`; without one the
// shared TTS deadline applies. A timeout is one thrown Error, never a second request.
export async function heygenJSON(path, { method = "GET", headers = {}, body, signal } = {}) {
  const timeoutMs = ttsTimeoutMs();
  const deadline = signal ?? AbortSignal.timeout(timeoutMs);
  const opts = {
    method,
    headers: { ...HEYGEN_CLIENT_SOURCE_HEADERS, ...headers },
    redirect: "error",
    signal: deadline,
  };
  if (body !== undefined) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const timeoutMessage = `HeyGen ${method} ${path} timed out after ${timeoutMs / 1000}s`;
  const isTimeout = (error) =>
    error?.name === "AbortError" ||
    error?.name === "TimeoutError" ||
    deadline.reason?.name === "TimeoutError";
  let res;
  try {
    res = await fetch(`${heygenBase()}${path}`, opts);
  } catch (error) {
    if (isTimeout(error)) throw new Error(timeoutMessage);
    throw error;
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    const message = `HeyGen ${method} ${path} → HTTP ${res.status}${detail ? `\n${detail.slice(0, 300)}` : ""}`;
    throw Object.assign(new Error(message), { status: res.status, body: detail });
  }
  // A DELETE may answer 204 with no body. The body read sits under the same deadline:
  // a stall after the headers throws undici's raw TimeoutError, which must reach the
  // caller as the same classified timeout, not an unlabelled transport error.
  let text;
  try {
    text = await res.text();
  } catch (error) {
    if (isTimeout(error)) throw new Error(timeoutMessage);
    throw error;
  }
  return text ? JSON.parse(text) : {};
}

function errorCode(body) {
  try {
    const parsed = JSON.parse(body);
    return parsed?.error?.code ?? parsed?.code ?? null;
  } catch {
    return null;
  }
}

// One line the agent relays as written when the HyperFrames plan can't pay: no plan, out of credits, or a
// sign-in the plan doesn't cover yet. Null for every other failure.
export function billingRefusal(e) {
  const code = e?.body ? errorCode(e.body) : null;
  if (code === "hf_subscription_required")
    return "This needs a HyperFrames plan. Run `npx hyperframes billing subscribe --skill media-use`: it opens the page and waits.";
  if (code === "hf_usage_exhausted")
    return "Out of HyperFrames credits. Run `npx hyperframes billing add-credits --skill media-use`: it opens the page and waits.";
  if (code === "api_key_required")
    return "This HeyGen feature isn't available with this sign-in yet. Nothing was charged. Use a HeyGen API key, or wait for HyperFrames billing in the CLI.";
  return null;
}

// HeyGen's own words for a failed call: a billing refusal line first, then its {"error":{"message"}}, else the
// raw body, else the error's message.
export function heygenMessage(e) {
  const refusal = billingRefusal(e);
  if (refusal) return refusal;
  if (!e?.body) return e?.message ? String(e.message) : String(e);
  try {
    return JSON.parse(e.body).error?.message ?? e.body;
  } catch {
    return e.body;
  }
}

// Download a (presigned) URL to destPath; returns byte length.
export async function downloadTo(url, destPath) {
  const res = await fetchMedia(url);
  if (!res.ok) throw new Error(`download HTTP ${res.status}: ${String(url).slice(0, 80)}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  mkdirSync(dirname(destPath), { recursive: true });
  writeFileSync(destPath, bytes);
  return bytes.length;
}

// Retrieval search over HeyGen's audio catalog (NOT generation). type =
// "music" | "sound_effects". Returns the ranked results array (best first); each
// item has a presigned `audio_url` (+ `duration`, `description`, `name`, `score`).
// `query` is required (≥1 char, empty → HTTP 400) and `limit` is capped at 50.
// `minScore`: omit to use the server default (0.7). That default is TOO HIGH for
// sound_effects — good SFX hits score ~0.5–0.67, so callers wanting SFX should
// pass a lower floor (~0.4); music scores high and is fine at the default.
export async function searchSounds(query, type, headers, { limit = 5, minScore } = {}) {
  const params = new URLSearchParams({ query, type, limit: String(limit) });
  if (minScore != null) params.set("min_score", String(minScore));
  const payload = await heygenJSON(`/audio/sounds?${params.toString()}`, { headers });
  // `data` comes back as a ranked array (best first). Older responses keyed it by
  // numeric index ("0","1",…); normalize both shapes to an array (empty → []).
  const data = payload?.data ?? payload;
  if (Array.isArray(data)) return data;
  if (data && typeof data === "object") return Object.values(data);
  throw new Error(
    `unexpected /audio/sounds shape — top keys: ${Object.keys(payload ?? {}).join(", ")}`,
  );
}
