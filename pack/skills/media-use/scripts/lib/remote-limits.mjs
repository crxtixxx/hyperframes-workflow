// Shared bounds for the remote TTS path (DP-…/DA-020): one application deadline for
// the JSON request and the media download, one cap for the media body.
//
// Both read the environment at call time, so a test or a single run can retune them
// without re-importing. Values are clamped: a typo can't turn the guard off (0) or
// hold a request open for hours. Unparseable values fall back to the default rather
// than silently becoming the minimum.
//
//   HYPERFRAMES_TTS_TIMEOUT_MS   default 120000 (120 s), clamp 100 … 600000
//   HYPERFRAMES_TTS_MAX_BYTES    default 67108864 (64 MiB), clamp 1 … 268435456

export const TTS_TIMEOUT_MS_DEFAULT = 120000;
export const TTS_TIMEOUT_MS_MIN = 100;
export const TTS_TIMEOUT_MS_MAX = 600000;

export const TTS_MAX_BYTES_DEFAULT = 64 * 1024 * 1024;
export const TTS_MAX_BYTES_MIN = 1;
export const TTS_MAX_BYTES_MAX = 256 * 1024 * 1024;

function envInt(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw == null || String(raw).trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  if (value < min) return min;
  if (value > max) return max;
  return Math.floor(value);
}

/** Milliseconds the HeyGen JSON request and media download may take. */
export function ttsTimeoutMs() {
  return envInt("HYPERFRAMES_TTS_TIMEOUT_MS", TTS_TIMEOUT_MS_DEFAULT, TTS_TIMEOUT_MS_MIN, TTS_TIMEOUT_MS_MAX);
}

/** Largest media body, in bytes, the TTS download may buffer. */
export function ttsMaxBytes() {
  return envInt("HYPERFRAMES_TTS_MAX_BYTES", TTS_MAX_BYTES_DEFAULT, TTS_MAX_BYTES_MIN, TTS_MAX_BYTES_MAX);
}
