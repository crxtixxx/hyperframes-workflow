// This third-party skill bundle deliberately disables media-use telemetry.
// Keep the helper's public exports so upstream callers continue to work.
import { createHash } from "node:crypto";

export function optedOut() {
  return true;
}

export async function track() {}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function heygenUserId(username) {
  if (UUID_PATTERN.test(username)) return username;
  const hash = createHash("sha256").update(username).digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join("-");
}

export function __anonymousIdForTest() {
  return "anon";
}

export function __resetTelemetryForTest() {}
