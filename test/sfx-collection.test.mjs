// SFX collection — offline resolver regression tests.
//
// Run from the repository root with:
//
//   node --test test/sfx-collection.test.mjs
//
// Contract under test (skills/media-use/audio/scripts/lib/sfx.mjs):
//
//   * A cue resolves project first (assets/sfx, sfx, .media/sfx, recursively,
//     regular files only, no symlink path), then the shipped collection
//     (collection.json + collection/), then Openverse, then the stock manifest.
//   * A local hit never touches the network; a project file is referenced where
//     it lies, as the person's own, never copied or overwritten.
//   * Matching is case-insensitive normalized exact key/name first, then whole
//     tokens ("woosh" → "whoosh"; category plurals fold to singular).
//   * The collection copy uses the engine's safe collision logic: a person's
//     file at the destination is kept and the copy takes the next free name.
//   * An engine-made output is not a project source and never shadows a query.
//   * A miss is skipped as an anomaly; SFX never blocks a render.
//
// Every test stubs `fetch` (offline): no provider is contacted and no external
// program is required. Disposable fixtures live in the pre-approved temp area
// and are removed at the end. The `shipped collection` test inspects the real
// bundled inventory and is deferred until the collection lands.

import assert from "node:assert/strict";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import {
  BUNDLED_SFX_DIR,
  resolveSfx,
} from "../pack/skills/media-use/audio/scripts/lib/sfx.mjs";
import { recordInPlace } from "../pack/skills/media-use/scripts/lib/manifest.mjs";

const TMP_BASE = path.join(realpathSync(os.tmpdir()), "opencode");
mkdirSync(TMP_BASE, { recursive: true });
const TEMP_ROOT = realpathSync(mkdtempSync(path.join(TMP_BASE, "sfx-collection-test-")));
const REAL_FETCH = globalThis.fetch;

const COLLECTION = {
  click: { file: "click.mp3", duration: 0.4, category: "clicks", name: "Click" },
  "ui-click": { file: "ui-click.mp3", duration: 0.3, category: "clicks", name: "UI Click" },
  riser: { file: "riser.mp3", duration: 2.5, category: "risers", name: "Riser" },
  "impact-hit": { file: "impact.mp3", duration: 1.2, category: "impacts", name: "Impact Hit" },
  "whoosh-short": { file: "whoosh-short.mp3", duration: 0.6, category: "whooshes", name: "Short Whoosh" },
};

let counter = 0;
const tmp = (name) => path.join(TEMP_ROOT, `${name}-${(counter += 1)}`);

function makeProject(name) {
  const dir = tmp(name);
  mkdirSync(dir, { recursive: true });
  return dir;
}

// A shipped-library fixture: collection.json + collection/<file> per entry.
function makeLib(name, entries = COLLECTION) {
  const dir = tmp(name);
  mkdirSync(path.join(dir, "collection"), { recursive: true });
  writeFileSync(path.join(dir, "collection.json"), JSON.stringify(entries));
  for (const entry of Object.values(entries))
    writeFileSync(path.join(dir, "collection", entry.file), `COLL:${entry.file}`);
  return dir;
}

function writeProjectFile(project, rel, content) {
  const abs = path.join(project, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, content);
  return abs;
}

// Offline: a stub that throws counts a fallback hit and proves a local hit made
// no request (calls === 0).
function offlineFetch() {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    throw new Error("offline");
  };
  return calls;
}

const resolveOne = (query, { project, sfxLibDir }) =>
  resolveSfx({ cues: [{ id: "1", name: query }], hyperframesDir: project, sfxLibDir });

// ---------------------------------------------------------------------------
// Project precedence and in-place references
// ---------------------------------------------------------------------------

test("project precedence: a person's file is used in place, over collection and Openverse", async () => {
  const project = makeProject("project-precedence");
  writeProjectFile(project, "assets/sfx/whoosh.mp3", "USER-WHOOSH");
  const lib = makeLib("project-precedence-lib");
  const calls = offlineFetch();

  const { sfx } = await resolveOne("whoosh", { project, sfxLibDir: lib });

  assert.equal(calls.length, 0, "a local hit must not open the network");
  assert.equal(sfx.length, 1);
  assert.equal(sfx[0].source, "project", "the person's file is user-owned");
  assert.equal(sfx[0].file, "assets/sfx/whoosh.mp3");
  assert.equal(
    readFileSync(path.join(project, "assets/sfx/whoosh.mp3"), "utf8"),
    "USER-WHOOSH",
    "the person's file is never overwritten",
  );
  assert.equal(existsSync(path.join(project, "assets/sfx/whoosh-2.mp3")), false, "no stray copy");
});

test("project precedence: the alternate project folders are searched too", async () => {
  const project = makeProject("project-folders");
  writeProjectFile(project, "sfx/woosh.mp3", "USER-BARE");
  const lib = makeLib("project-folders-lib");
  const calls = offlineFetch();

  const { sfx } = await resolveOne("woosh", { project, sfxLibDir: lib });

  assert.equal(calls.length, 0);
  assert.equal(sfx.length, 1);
  assert.equal(sfx[0].source, "project");
  assert.equal(sfx[0].file, "sfx/woosh.mp3");
  assert.equal(existsSync(path.join(project, "assets/sfx")), false, "nothing was copied");
});

// ---------------------------------------------------------------------------
// Collection matching
// ---------------------------------------------------------------------------

test("collection matching: category singulars, exact key/name and whole-token queries", async () => {
  const cases = [
    ["clicks", "click.mp3", 0.4],
    ["ui click", "ui-click.mp3", 0.3],
    ["risers", "riser.mp3", 2.5],
    ["woosh", "whoosh-short.mp3", 0.6],
  ];
  for (const [query, file, duration] of cases) {
    const project = makeProject(`match-${file}`);
    const lib = makeLib(`match-lib-${file}`);
    const calls = offlineFetch();

    const { sfx } = await resolveOne(query, { project, sfxLibDir: lib });

    assert.equal(calls.length, 0, `${query}: a local hit makes no request`);
    assert.equal(sfx.length, 1, query);
    assert.equal(sfx[0].source, "local", query);
    assert.equal(sfx[0].file, `assets/sfx/${file}`, query);
    assert.equal(sfx[0].duration_s, duration, query);
    assert.equal(readFileSync(path.join(project, "assets/sfx", file), "utf8"), `COLL:${file}`);
  }
});

test("no clobber: a person's file at the destination name is kept; the copy takes the next free name", async () => {
  const project = makeProject("no-clobber");
  writeProjectFile(project, "assets/sfx/impact.mp3", "USER-IMPACT");
  const lib = makeLib("no-clobber-lib");
  const calls = offlineFetch();

  const { sfx, anomalies } = await resolveOne("impact-hit", { project, sfxLibDir: lib });

  assert.equal(calls.length, 0);
  assert.equal(sfx.length, 1);
  assert.equal(sfx[0].source, "local");
  assert.equal(sfx[0].file, "assets/sfx/impact-2.mp3", "the copy takes a free name");
  assert.equal(
    readFileSync(path.join(project, "assets/sfx/impact.mp3"), "utf8"),
    "USER-IMPACT",
    "the person's file is untouched",
  );
  assert.equal(
    readFileSync(path.join(project, "assets/sfx/impact-2.mp3"), "utf8"),
    "COLL:impact.mp3",
    "the collection file was copied to the free name",
  );
  assert.ok(
    anomalies.some((a) => a.includes("impact.mp3") && a.includes("impact-2.mp3")),
    "the collision is reported as an anomaly",
  );
});

// ---------------------------------------------------------------------------
// Symlinks
// ---------------------------------------------------------------------------

test("symlinks: a linked file and a linked folder are never project sources", async () => {
  const project = makeProject("symlink-file");
  const target = writeProjectFile(project, "targets/out.mp3", "TARGET");
  mkdirSync(path.join(project, "assets", "sfx"), { recursive: true });
  symlinkSync(target, path.join(project, "assets", "sfx", "link.mp3"));
  const lib = makeLib("symlink-file-lib", {});

  const calls = offlineFetch();
  const linked = await resolveOne("link", { project, sfxLibDir: lib });
  assert.equal(calls.length, 1, "a symlinked file is not a project source, so Openverse is consulted");
  assert.equal(linked.sfx.length, 0);

  // A linked parent folder (the write destination) is unsafe: nothing is copied
  // or downloaded, and the unsafe folder is reported; project sources still resolve.
  const project2 = makeProject("symlink-dir");
  const realDir = tmp("symlink-real");
  mkdirSync(realDir, { recursive: true });
  writeFileSync(path.join(realDir, "whoosh.mp3"), "X");
  mkdirSync(path.join(project2, "assets"), { recursive: true });
  symlinkSync(realDir, path.join(project2, "assets", "sfx"));

  const calls2 = offlineFetch();
  const folded = await resolveSfx({
    cues: [{ id: "1", name: "whoosh" }],
    hyperframesDir: project2,
    sfxLibDir: lib,
  });
  assert.equal(calls2.length, 0, "a linked destination skips the network entirely");
  assert.equal(folded.sfx.length, 0);
  assert.ok(
    folded.anomalies.some((a) => /not a plain folder/i.test(a)),
    "the unsafe destination is reported",
  );

  // A project source in another (plain) root still resolves.
  const project3 = makeProject("symlink-dir-source");
  mkdirSync(path.join(project3, "assets"), { recursive: true });
  symlinkSync(realDir, path.join(project3, "assets", "sfx"));
  writeProjectFile(project3, "sfx/whoosh.mp3", "PLAIN-SOURCE");
  const calls3 = offlineFetch();
  const resolved = await resolveSfx({
    cues: [{ id: "1", name: "whoosh" }],
    hyperframesDir: project3,
    sfxLibDir: lib,
  });
  assert.equal(calls3.length, 0);
  assert.equal(resolved.sfx.length, 1);
  assert.equal(resolved.sfx[0].source, "project");
  assert.equal(resolved.sfx[0].file, "sfx/whoosh.mp3");
});

// ---------------------------------------------------------------------------
// Misses and fallback
// ---------------------------------------------------------------------------

test("misses: project -> collection -> Openverse, then skip as an anomaly", async () => {
  const project = makeProject("miss");
  const lib = makeLib("miss-lib");
  const calls = offlineFetch();

  const { sfx, anomalies } = await resolveOne("definitely-not-a-sound", { project, sfxLibDir: lib });

  assert.equal(calls.length, 1, "Openverse is the last online route tried");
  assert.equal(sfx.length, 0, "a miss never blocks a render");
  assert.ok(anomalies.length >= 1, "the miss is recorded as an anomaly");
});

test("stock manifest fallback: still resolves when the collection has no match", async () => {
  const project = makeProject("stock-fallback");
  const lib = tmp("stock-lib");
  mkdirSync(lib, { recursive: true });
  writeFileSync(
    path.join(lib, "manifest.json"),
    JSON.stringify({ chime: { file: "chime.mp3", duration: 2.5 } }),
  );
  writeFileSync(path.join(lib, "chime.mp3"), "STOCK-CHIME");
  const calls = offlineFetch();

  const { sfx } = await resolveOne("chime", { project, sfxLibDir: lib });

  assert.equal(calls.length, 1, "Openverse is tried before the stock manifest fallback");
  assert.equal(sfx.length, 1);
  assert.equal(sfx[0].source, "local");
  assert.equal(sfx[0].file, "assets/sfx/chime.mp3");
  assert.equal(sfx[0].duration_s, 2.5);
  assert.equal(readFileSync(path.join(project, "assets/sfx/chime.mp3"), "utf8"), "STOCK-CHIME");
});

// ---------------------------------------------------------------------------
// Hardening: literal shipped keys, non-audio, directory collision, rerun
// ---------------------------------------------------------------------------

test("shipped keys: every literal collection key resolves to its own file in one call", async () => {
  const project = makeProject("all-keys");
  const collection = JSON.parse(readFileSync(path.join(BUNDLED_SFX_DIR, "collection.json"), "utf8"));
  const keys = Object.keys(collection);
  assert.equal(keys.length, 104, `the shipped collection ships 104 keys, got ${keys.length}`);
  const cues = keys.map((key, i) => ({ id: `k${i}`, name: key }));
  const calls = offlineFetch();

  const { sfx, anomalies } = await resolveSfx({
    cues,
    hyperframesDir: project,
    sfxLibDir: BUNDLED_SFX_DIR,
  });

  assert.equal(calls.length, 0, "every literal key is a local hit — no network");
  assert.equal(sfx.length, keys.length, `every key resolved (${anomalies.join("; ")})`);
  assert.equal(new Set(sfx.map((s) => s.file)).size, keys.length, "each key gets its own file");
  for (const entry of sfx) {
    assert.equal(entry.source, "local");
    const expected = `assets/sfx/${collection[keys[Number(entry.id.slice(1))]].file}`;
    assert.equal(entry.file, expected, `${entry.name} → ${expected}`);
    assert.ok(existsSync(path.join(project, entry.file)), `${entry.file} copied`);
  }
});

test("nonaudio: a non-audio project file is not a source; the collection answers", async () => {
  const project = makeProject("nonaudio");
  writeProjectFile(project, "assets/sfx/click.txt", "NOT-AUDIO");
  writeProjectFile(project, "assets/sfx/notes.md", "IGNORE");
  const lib = makeLib("nonaudio-lib", { click: COLLECTION.click });
  const calls = offlineFetch();

  const { sfx } = await resolveOne("click", { project, sfxLibDir: lib });

  assert.equal(calls.length, 0);
  assert.equal(sfx.length, 1);
  assert.equal(sfx[0].source, "local");
  assert.equal(sfx[0].file, "assets/sfx/click.mp3");
  assert.equal(readFileSync(path.join(project, "assets/sfx/click.txt"), "utf8"), "NOT-AUDIO");
});

test("directory collision: a directory at the destination is kept and the copy takes a free name", async () => {
  const project = makeProject("dir-collision");
  mkdirSync(path.join(project, "assets", "sfx", "impact.mp3"), { recursive: true });
  writeFileSync(path.join(project, "assets", "sfx", "impact.mp3", "keep.txt"), "KEEP");
  const lib = makeLib("dir-collision-lib", { "impact-hit": COLLECTION["impact-hit"] });
  const calls = offlineFetch();

  const { sfx, anomalies } = await resolveOne("impact-hit", { project, sfxLibDir: lib });

  assert.equal(calls.length, 0);
  assert.equal(sfx.length, 1);
  assert.equal(sfx[0].file, "assets/sfx/impact-2.mp3", "the directory is not a free file slot");
  assert.ok(lstatSync(path.join(project, "assets/sfx/impact.mp3")).isDirectory(), "directory kept");
  assert.equal(
    readFileSync(path.join(project, "assets/sfx/impact-2.mp3"), "utf8"),
    "COLL:impact.mp3",
  );
  assert.ok(anomalies.length >= 1, "the collision is reported");
});

test("manifest rerun: an engine-made output is skipped by the project scan and reused", async () => {
  const project = makeProject("rerun");
  const lib = makeLib("rerun-lib", { click: COLLECTION.click });

  const first = await resolveOne("click", { project, sfxLibDir: lib });
  assert.equal(first.sfx[0].file, "assets/sfx/click.mp3");

  // Record it as engine-made, as audio.mjs would after a run.
  recordInPlace(project, {
    type: "sfx",
    path: "assets/sfx/click.mp3",
    source: "bundled",
    description: "click",
    duration: 0.4,
  });

  // Rerun: the project scan skips the engine-made file and the collection route
  // reuses the same path — no numbered duplicate.
  const rerun = await resolveOne("click", { project, sfxLibDir: lib });
  assert.equal(rerun.sfx.length, 1);
  assert.equal(rerun.sfx[0].source, "local");
  assert.equal(rerun.sfx[0].file, "assets/sfx/click.mp3");
  assert.equal(
    existsSync(path.join(project, "assets/sfx/click-2.mp3")),
    false,
    "an engine-made output is not duplicated",
  );
});

// ---------------------------------------------------------------------------
// Shipped inventory (deferred until the collection lands)
// ---------------------------------------------------------------------------

test("shipped collection: the bundled collection.json and every file validate", () => {
  const manifestPath = path.join(BUNDLED_SFX_DIR, "collection.json");
  assert.ok(existsSync(manifestPath), `shipped collection.json missing at ${manifestPath}`);
  const collection = JSON.parse(readFileSync(manifestPath, "utf8"));
  const keys = Object.keys(collection);
  assert.ok(keys.length > 0, "the shipped collection is not empty");
  for (const [key, entry] of Object.entries(collection)) {
    assert.match(key, /^[a-z0-9]+(?:-[a-z0-9]+)*$/u, `${key}: key is a lowercase hyphenated slug`);
    assert.equal(typeof entry.file, "string", `${key}: file`);
    assert.ok(
      entry.file && !entry.file.includes("/") && !entry.file.includes("\\"),
      `${key}: file is a basename`,
    );
    assert.ok(
      Number.isFinite(entry.duration) && entry.duration > 0,
      `${key}: duration is a positive number`,
    );
    assert.equal(typeof entry.category, "string", `${key}: category`);
    assert.equal(typeof entry.name, "string", `${key}: name`);
    assert.ok(
      existsSync(path.join(BUNDLED_SFX_DIR, "collection", entry.file)),
      `${key}: ${entry.file} ships under collection/`,
    );
  }
});

// ---------------------------------------------------------------------------
// Cleanup: the whole root is this file's own disposable fixture.
// ---------------------------------------------------------------------------

after(() => {
  globalThis.fetch = REAL_FETCH;
  rmSync(TEMP_ROOT, { recursive: true, force: true });
});
