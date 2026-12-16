// sfx.mjs — sound effects for the media audio engine. A cue resolves against the
// project's own files first (assets/sfx, sfx, .media/sfx), then the shipped local
// collection (audio/assets/sfx/collection.json), then Openverse (CC0 / CC BY only,
// see openverse.mjs), then the bundled stock manifest when present. A cue that
// matches nothing is skipped (recorded as an anomaly); SFX never blocks a render.
// Every cue sits at volume ~0.35, under voice + BGM.

import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { downloadTo } from "./heygen.mjs";
import { OpenverseUnavailableError, searchOpenverseSfx, writeSfxCredit } from "./openverse.mjs";
import { AGENT_SOURCES, latestRecordFor } from "../../../scripts/lib/manifest.mjs";
import { agentWritePath, recordInManifest, sfxAssets } from "./media-record.mjs";
import { isMainModule } from "./main-module.mjs";
import { isPlainProjectPath } from "./project-path.mjs";

export const BUNDLED_SFX_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "assets",
  "sfx",
);
const SFX_VOLUME = 0.35;
const MISSING_STOCK =
  "stock audio is not included in this skill bundle — skipped. Use Openverse online " +
  "or the separately acquired official HyperFrames CLI for stocked/offline SFX.";
// Project SFX folders searched before the shipped collection, in order.
const PROJECT_SFX_DIRS = [join("assets", "sfx"), "sfx", join(".media", "sfx")];
const COLLECTION_FILE = "collection.json";
const COLLECTION_DIR = "collection";
// A project file is only a source when its extension is an audio format.
const AUDIO_EXT = new Set([
  ".mp3",
  ".wav",
  ".ogg",
  ".opus",
  ".flac",
  ".m4a",
  ".aac",
  ".aif",
  ".aiff",
  ".webm",
]);
// Category plurals fold to their singular so "clicks" matches "click" and
// "wooshes" matches "whoosh".
const TOKEN_ALIASES = {
  clicks: "click",
  risers: "riser",
  impacts: "impact",
  whooshes: "whoosh",
  stutters: "stutter",
};

const slug = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "x";
const r3 = (x) => Number(x.toFixed(3));

// Tokens of a query or catalog name: lowercased, "woosh" normalized to
// "whoosh", category plurals folded to their singular.
function tokenize(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/woosh/g, "whoosh")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((t) => TOKEN_ALIASES[t] ?? t);
}

// Deterministic pick. Rank: a literal (case-insensitive) exact catalog key wins
// first, then the normalized exact key or name, then whole-token matches (every
// query token present). Within a rank prefer the shortest key, then alphabetical.
function matchEntry(query, entries) {
  const raw = String(query ?? "").trim().toLowerCase();
  const qTokens = tokenize(query);
  if (!qTokens.length) return null;
  const qKey = qTokens.join("-");
  let best = null;
  for (const entry of entries) {
    let rank;
    if (raw && raw === entry.key) rank = 0;
    else if (qKey === entry.key || qKey === entry.nameKey) rank = 1;
    else {
      const tokenSet = new Set(tokenize(`${entry.key} ${entry.nameKey} ${entry.category ?? ""}`));
      if (!qTokens.every((t) => tokenSet.has(t))) continue;
      rank = 2;
    }
    if (
      !best ||
      rank < best.rank ||
      (rank === best.rank &&
        (entry.key.length < best.entry.key.length ||
          (entry.key.length === best.entry.key.length && entry.key < best.entry.key)))
    )
      best = { rank, entry };
  }
  return best?.entry ?? null;
}

// The duration of `absPath` via ffprobe (argv, never a shell string). NaN when
// ffprobe is missing or the file has no readable media duration.
function probeDuration(absPath) {
  const r = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", "--", absPath],
    { encoding: "utf8" },
  );
  if (r.status !== 0) return NaN;
  return parseFloat(String(r.stdout).trim());
}

// The shipped compact collection (collection.json + collection/). Entries with a
// safe `.mp3` basename and a positive duration are usable; the rest are dropped.
function loadCollection(sfxLibDir) {
  const dir = join(sfxLibDir, COLLECTION_DIR);
  const manifestPath = join(sfxLibDir, COLLECTION_FILE);
  if (!existsSync(manifestPath)) return { entries: [], dir };
  let raw;
  try {
    raw = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch {
    return { entries: [], dir };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { entries: [], dir };
  const entries = [];
  for (const [key, entry] of Object.entries(raw)) {
    const file = typeof entry?.file === "string" ? entry.file : "";
    const duration = entry?.duration;
    if (
      !file ||
      file === "." ||
      file === ".." ||
      file.includes("/") ||
      file.includes("\\") ||
      !/\.mp3$/i.test(file) ||
      !Number.isFinite(duration) ||
      duration <= 0
    )
      continue;
    const name = typeof entry.name === "string" ? entry.name : key;
    entries.push({
      key,
      name,
      nameKey: tokenize(name).join("-"),
      category: typeof entry.category === "string" ? entry.category : "",
      file,
      duration,
    });
  }
  return { entries, dir };
}

// Lookups by manifest key, file basename, and slug of either, so a cue can name
// "whoosh", "whoosh.mp3", or "ui click" (→ slug match). { error } when unusable.
// `audioPresent` is true only when at least one manifest-backed file exists on
// disk (a custom --sfx-lib may legitimately supply its own library).
function loadBundledLibrary(sfxLibDir) {
  const manifestPath = join(sfxLibDir, "manifest.json");
  if (!existsSync(manifestPath)) return { error: `no bundled SFX library at ${sfxLibDir}` };
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (e) {
    return { error: `bundled SFX manifest parse failed (${e.message})` };
  }
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest))
    return { error: `bundled SFX manifest is not an object (${sfxLibDir})` };
  const byKey = new Map();
  for (const [key, entry] of Object.entries(manifest)) {
    if (!entry?.file || !Number.isFinite(entry.duration)) continue;
    const rec = { key, file: entry.file, duration: entry.duration };
    byKey.set(key, rec);
    byKey.set(entry.file, rec);
    byKey.set(slug(key), rec);
    byKey.set(slug(entry.file.replace(/\.\w+$/, "")), rec);
  }
  const audioPresent = [...new Set([...byKey.values()].map((v) => v.file))].some((file) =>
    existsSync(join(sfxLibDir, file)),
  );
  return { byKey, audioPresent };
}

// Every audio regular file under the project's SFX folders, recursively, with no
// symlink path and no engine-made output (an earlier copy must not shadow a
// later query — the collection/Openverse route owns it). `latestSafe` reads the
// manifest only when the project's `.media` is a plain folder.
function scanProjectSfx(hyperframesDir, latestSafe) {
  const plain = (rel) => {
    try {
      return isPlainProjectPath(hyperframesDir, rel);
    } catch {
      return false;
    }
  };
  const entries = [];
  const walk = (absDir, relDir) => {
    let dirents;
    try {
      dirents = readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const dirent of dirents) {
      if (dirent.isSymbolicLink()) continue; // never follow a link: file or folder
      const rel = `${relDir}/${dirent.name}`;
      if (dirent.isDirectory()) {
        walk(join(absDir, dirent.name), rel);
        continue;
      }
      if (!dirent.isFile()) continue;
      const ext = extname(dirent.name).toLowerCase();
      if (!AUDIO_EXT.has(ext)) continue;
      if (AGENT_SOURCES.includes(latestSafe(rel)?.source)) continue;
      const stem = dirent.name.slice(0, dirent.name.length - ext.length);
      if (!stem) continue;
      entries.push({
        key: slug(stem),
        name: stem,
        nameKey: tokenize(stem).join("-"),
        category: null,
        file: rel,
      });
    }
  };
  for (const dir of PROJECT_SFX_DIRS) {
    if (!plain(dir)) continue; // a linked or escaping root is not a project source
    const abs = join(hyperframesDir, dir);
    const st = lstatSync(abs, { throwIfNoEntry: false });
    if (!st?.isDirectory() || st.isSymbolicLink()) continue;
    walk(abs, dir);
  }
  return entries;
}

// cues: [{ id, name }] (id = the line/frame/scene the cue fires in). Returns
// { sfx: [{ id, name, file, source, offset_s, duration_s, volume, license?, credit? }], anomalies }.
export async function resolveSfx({ cues, hyperframesDir, sfxLibDir = BUNDLED_SFX_DIR }) {
  const sfx = [];
  const anomalies = [];
  const destDir = join(hyperframesDir, "assets", "sfx");
  // Writes go to assets/sfx and the manifest reads `.media`; both must reach
  // their own project folders with no link on the way, or nothing is copied and
  // no manifest is read through a foreign `.media`.
  const plain = (rel) => {
    try {
      return isPlainProjectPath(hyperframesDir, rel);
    } catch {
      return false;
    }
  };
  const mediaSafe = plain(".media");
  const canWrite = mediaSafe && plain(join("assets", "sfx"));
  const latestSafe = (rel) => (mediaSafe ? latestRecordFor(hyperframesDir, rel) : undefined);
  // Each effect's file this run: one effect named twice gets one file, and two effects never share one.
  const fileFor = new Map();
  const taken = () => new Set(fileFor.values());
  // One Openverse sound per effect name this run, so a repeated cue costs no second request.
  const openverseFor = new Map();
  let openverseDown = false;
  // Determine once, from the filesystem only, whether manifest-backed audio exists.
  const library = loadBundledLibrary(sfxLibDir);
  const collection = loadCollection(sfxLibDir);
  const projectEntries = scanProjectSfx(hyperframesDir, latestSafe);

  const isCopyOf = (rel, bytes) => {
    if (!bytes) return false;
    const abs = join(hyperframesDir, rel);
    const st = lstatSync(abs, { throwIfNoEntry: false });
    if (!st?.isFile()) return false;
    return readFileSync(abs).equals(bytes);
  };

  // Dedupe identical (id,name) cues — the same effect named twice in one line
  // downloads/copies once.
  const seen = new Set();
  const uniq = cues.filter((c) => {
    const k = `${c.id}:${c.name}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  async function fromOpenverse({ id, name }) {
    const key = `openverse:${slug(name)}`;
    let entry = openverseFor.get(key);
    if (!entry) {
      const sound = await searchOpenverseSfx(name);
      if (!sound) return null;
      const file = agentWritePath(hyperframesDir, `assets/sfx/${slug(name)}${sound.ext}`, {
        anomalies,
        taken: taken(),
      });
      try {
        await downloadTo(sound.url, join(hyperframesDir, file));
      } catch (e) {
        anomalies.push(`sfx "${name}" (id ${id}): Openverse download failed — ${e.message}`);
        return null;
      }
      fileFor.set(key, file);
      writeSfxCredit(join(destDir, "CREDITS.md"), file, sound);
      entry = {
        file,
        source: "openverse",
        duration_s: r3(sound.durationS),
        license: sound.license,
        credit: sound.credit,
      };
      openverseFor.set(key, entry);
    }
    return { id, name, ...entry, offset_s: 0, volume: SFX_VOLUME };
  }

  // A project file is the person's own: referenced where it lies, never copied,
  // reclassified or overwritten.
  function fromProject({ id, name }) {
    const hit = matchEntry(name, projectEntries);
    if (!hit) return null;
    const d = probeDuration(join(hyperframesDir, hit.file));
    return {
      id,
      name,
      file: hit.file,
      source: "project",
      offset_s: 0,
      duration_s: Number.isFinite(d) && d > 0 ? r3(d) : 0,
      volume: SFX_VOLUME,
    };
  }

  // A shipped collection entry is copied into the project through the same
  // collision logic as any other engine write (never over a person's file).
  function fromCollection({ id, name }) {
    const hit = matchEntry(name, collection.entries);
    if (!hit) return null;
    const src = join(collection.dir, hit.file);
    const st = lstatSync(src, { throwIfNoEntry: false });
    if (!st?.isFile() || st.isSymbolicLink()) {
      anomalies.push(
        `sfx "${name}" (id ${id}): shipped collection file ${hit.file} is missing or not a regular file — skipped`,
      );
      return null;
    }
    const bytes = readFileSync(src);
    mkdirSync(destDir, { recursive: true });
    const destRel =
      fileFor.get(hit.file) ??
      agentWritePath(hyperframesDir, `assets/sfx/${hit.file}`, {
        anomalies,
        taken: taken(),
        reusable: (rel) => !latestSafe(rel) && isCopyOf(rel, bytes),
      });
    if (!isCopyOf(destRel, bytes)) copyFileSync(src, join(hyperframesDir, destRel));
    fileFor.set(hit.file, destRel);
    return {
      id,
      name,
      file: destRel,
      source: "local",
      offset_s: 0,
      duration_s: r3(hit.duration),
      volume: SFX_VOLUME,
    };
  }

  function fromBundled({ id, name }) {
    if (library.error) {
      anomalies.push(`sfx "${name}" (id ${id}): ${library.error} — skipped`);
      return null;
    }
    const { byKey } = library;
    const hit = byKey.get(name) ?? byKey.get(slug(name));
    if (!hit) {
      if (!library.audioPresent) {
        anomalies.push(`sfx "${name}" (id ${id}): ${MISSING_STOCK}`);
        return null;
      }
      const known = [...new Set([...byKey.values()].map((v) => v.key))].slice(0, 8).join(", ");
      anomalies.push(
        `sfx "${name}" (id ${id}): not in bundled library — skipped (have: ${known}…)`,
      );
      return null;
    }
    mkdirSync(destDir, { recursive: true });
    const src = join(sfxLibDir, hit.file);
    const bytes = existsSync(src) ? readFileSync(src) : null;
    // agentWritePath is a write path: only reach for a numbered file when source
    // bytes actually exist to copy. Without them nothing will be written, so an
    // existing file at the exact path is either an engine-owned earlier copy
    // (reused) or the person's own file (left untouched, never relabelled).
    const destRel =
      fileFor.get(hit.file) ??
      (bytes
        ? agentWritePath(hyperframesDir, `assets/sfx/${hit.file}`, {
            anomalies,
            taken: taken(),
            // An unrecorded copy of the library file is one an engine run made before the manifest had it.
            reusable: (rel) => !latestSafe(rel) && isCopyOf(rel, bytes),
          })
        : `assets/sfx/${hit.file}`);
    const dest = join(hyperframesDir, destRel);
    if (bytes) {
      if (!isCopyOf(destRel, bytes)) copyFileSync(src, dest);
    } else {
      // No source bytes: skip unless this exact file already exists and was made
      // by the engine in an earlier run (existing cache reuse). A person's file
      // at the colliding path is never claimed and never gets a fake "writing …
      // instead" note — nothing is written here at all.
      const engineOwned = AGENT_SOURCES.includes(latestSafe(destRel)?.source);
      if (!(existsSync(dest) && (fileFor.has(hit.file) || engineOwned))) {
        anomalies.push(
          library.audioPresent
            ? `sfx "${name}" (id ${id}): bundled file ${hit.file} missing from the local ` +
                `library (${sfxLibDir}) — skipped.`
            : `sfx "${name}" (id ${id}): ${MISSING_STOCK}`,
        );
        return null;
      }
    } // else the engine's earlier copy at dest stands in for the file this install lacks
    fileFor.set(hit.file, destRel);
    return {
      id,
      name,
      file: destRel,
      source: "local",
      offset_s: 0,
      duration_s: r3(hit.duration),
      volume: SFX_VOLUME,
    };
  }

  if (!canWrite)
    anomalies.push(
      "the project's assets/sfx or .media is not a plain folder — only project files are used; nothing was copied or downloaded",
    );
  for (const cue of uniq) {
    let entry = fromProject(cue);
    if (!entry && canWrite) entry = fromCollection(cue);
    if (!entry && canWrite && !openverseDown) {
      try {
        entry = await fromOpenverse(cue);
      } catch (e) {
        if (!(e instanceof OpenverseUnavailableError)) throw e;
        openverseDown = true;
        anomalies.push(
          library.audioPresent
            ? `${e.message}: the remaining SFX cues use the local library`
            : `${e.message}: no stock audio is included in this skill bundle, so ` +
                `unresolved SFX cues are skipped; use the separately acquired official ` +
                `HyperFrames CLI for stocked/offline SFX`,
        );
      }
    }
    if (!entry && canWrite) entry = fromBundled(cue);
    if (entry) sfx.push(entry);
  }
  return { sfx, anomalies };
}

/**
 * One sound effect for `query`, saved under the project's assets/sfx/ (the entry point for hosts).
 * { sound: { file, source, duration_s, license?, credit? } | null, anomalies }.
 */
export async function findSoundEffect(query, { hyperframesDir, sfxLibDir = BUNDLED_SFX_DIR }) {
  const { sfx, anomalies } = await resolveSfx({
    cues: [{ id: "1", name: query }],
    hyperframesDir,
    sfxLibDir,
  });
  if (!sfx.length) return { sound: null, anomalies };
  const { file, source, duration_s, license, credit } = sfx[0];
  return { sound: { file, source, duration_s, ...(license && { license, credit }) }, anomalies };
}

// Direct CLI (guarded main): resolve one SFX cue for a project offline-first and
// record it. Prints the result as JSON.
//   node sfx.mjs --project <dir> --query "<name>" [--sfx-lib <dir>]
// Positional `<project> <query>` is accepted too.
if (isMainModule(import.meta.url)) {
  let values;
  let positionals;
  try {
    ({ values, positionals } = parseArgs({
      args: process.argv.slice(2),
      options: {
        project: { type: "string" },
        query: { type: "string" },
        "sfx-lib": { type: "string" },
      },
      strict: true,
      allowPositionals: true,
    }));
  } catch (error) {
    console.error(`✗ sfx: ${error.message}`);
    process.exit(1);
  }
  const project = values.project ?? positionals[0];
  const query = values.query ?? positionals[1];
  if (!project || !query) {
    console.error(
      'usage: node sfx.mjs --project <project dir> --query "<sound name>" [--sfx-lib <dir>]',
    );
    process.exit(1);
  }
  const hyperframesDir = resolve(project);
  const { sfx: found, anomalies: resolveAnomalies } = await resolveSfx({
    cues: [{ id: "1", name: query }],
    hyperframesDir,
    sfxLibDir: resolve(values["sfx-lib"] ?? BUNDLED_SFX_DIR),
  });
  const anomalies = [...resolveAnomalies, ...recordInManifest(hyperframesDir, sfxAssets(found))];
  console.log(JSON.stringify({ sound: found[0] ?? null, anomalies }, null, 2));
}