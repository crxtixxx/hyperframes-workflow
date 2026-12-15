// Offline regression for the release launcher pin. Imports the module's pure
// `invocation` / `STANDALONE_CLI` only — no network, no rendering, no spawn.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  invocation,
  STANDALONE_CLI,
} from "../pack/skills/hyperframes/scripts/plugin-cli.mjs";

// Hermetic: fixed cwd, empty env so HYPERFRAMES_STANDALONE_CLI_VERSION cannot leak in.
const run = (argv) => invocation(argv, { cwd: process.cwd(), env: {} });

// The npx package spec the launcher selects, on any platform (win32 wraps npx-cli.js).
const spec = (args) => args.find((arg) => arg.startsWith("hyperframes@"));

test("default standalone invocation uses the pinned 0.9.72", () => {
  assert.equal(STANDALONE_CLI, "hyperframes@0.9.72");
  assert.equal(spec(run(["--version"]).args), "hyperframes@0.9.72");
});

test("explicit --cli-version latest is preserved", () => {
  assert.equal(spec(run(["--cli-version", "latest", "--version"]).args), "hyperframes@latest");
});

test("explicit --cli-version 0.9.72 is preserved", () => {
  assert.equal(spec(run(["--cli-version", "0.9.72", "--version"]).args), "hyperframes@0.9.72");
});

test("a release below the floor is refused", () => {
  assert.throws(
    () => run(["--cli-version", "0.9.67", "--version"]),
    /lacks protections|floor|0\.9\.68/,
  );
});
