#!/usr/bin/env node
// audio.mjs — the shared HyperFrames audio engine. ONE implementation of TTS +
// BGM + SFX. Callers do NOT vendor a copy: they write a neutral
// `audio_request.json` (mapping their storyboard/scenes into it) and call:
//
//   node <MEDIA_DIR>/scripts/audio.mjs --request ./audio_request.json --hyperframes . --out ./audio_meta.json
//
// TTS's route comes ONLY from an explicit selection (request.provider / --provider);
// missing or "auto" is the local Kokoro route — an available key alone never selects
// a remote narration route (DA-015). BGM still degrades on whether HeyGen is
// configured (credential present, NOT the CLI); SFX needs no credential. This mirrors ../SKILL.md:
//
//   TTS : explicit heygen | elevenlabs | gemini | kokoro → else Kokoro (CLI, local)
//   BGM : HeyGen retrieve  → (no credential) Lyria/MusicGen generate
//   SFX : Openverse (CC0 / CC BY) → (if available) local library → skip
//
// ── audio_request.json (input) ────────────────────────────────────────────────
//   {
//     "provider": "auto",          // auto|heygen|elevenlabs|kokoro|gemini (override: --provider)
//     "lang": "en", "speed": 1.0,
//     "lines": [                   // one TTS unit each; id joins back to the caller's model
//       { "id": "01", "text": "...", "sfx": ["whoosh", "ui click"] }
//     ],
//     "bgm": { "mode": "retrieve", // retrieve|generate|none (override: --bgm-mode / --no-bgm)
//              "query": "calm cinematic underscore",   // mood for retrieval
//              "prompt": null,      // full prompt for generation (else inferred)
//              "blob": "...", "archetype": "...", "arc": "..." }  // optional mood-inference hints
//   }
//
// ── audio_meta.json (output, id-keyed) ───────────────────────────────────────
//   { tts_provider, voice_id, voice_credit,
//     bgm: { path, volume, mode, query?, duration_s? } | null,
//     bgm_pending, bgm_provider, bgm_pid, bgm_log, bgm_mode, bgm_target_duration_s, …,
//     voices: [ { id, path, duration_s, words: [{id,text,start,end}] } ],
//     sfx:    [ { id, name, file, source, offset_s, duration_s, volume, license?, credit? } ],
//     total_duration_s }
//
// --only tts,bgm,sfx  runs a subset and MERGES into an existing --out (so a
// caller can do TTS+BGM early, then SFX later once cues exist). When BGM uses
// the generate path it is spawned detached (bgm_pending:true) — run wait-bgm.mjs
// before assembling.

import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { heygenAuthHeaders, heygenCredential, loadEnvFromDir } from "./lib/heygen.mjs";
import {
  assertDirectTtsBudget,
  ffprobeDuration,
  pickProvider,
  resolveVoiceId,
  synthesizeOne,
  transcribeWav,
  withWordIds,
} from "./lib/tts.mjs";
import { generateBgmDetached, inferBgmPrompt, retrieveBgm } from "./lib/bgm.mjs";
import { BUNDLED_SFX_DIR, resolveSfx } from "./lib/sfx.mjs";
import { voiceCredit } from "./lib/voice-credit.mjs";
import { parseWords, recordingSource, scaleWords, stretchToWav } from "./lib/recording.mjs";
import { mapWithConcurrency } from "./lib/concurrency.mjs";
import { openAudioMeta } from "./lib/audio-meta.mjs";
import { recordInManifest, voicePaths, writtenAssets } from "./lib/media-record.mjs";
import { engineBgmLog, projectPath } from "./lib/project-path.mjs";
import { terminalText } from "../../scripts/lib/terminal-text.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const die = (m) => {
  console.error(`✗ audio engine: ${m}`.split("\n").map(terminalText).join("\n"));
  process.exit(1);
};
const r3 = (x) => Number(x.toFixed(3));

// CLI parsing via node:util parseArgs (strict): `--opt value` and `--opt=value` both
// work, unknown options and any positional fail HERE — before a config is read or a
// route is picked. The engine takes no positional arguments. `--no-bgm` is boolean;
// every other option takes a string value (same names/defaults as before).
const OPTIONS = {
  hyperframes: { type: "string" },
  request: { type: "string" },
  out: { type: "string" },
  "sfx-lib": { type: "string" },
  "lyria-recipe": { type: "string" },
  only: { type: "string" },
  provider: { type: "string" },
  "bgm-mode": { type: "string" },
  "no-bgm": { type: "boolean" },
  voice: { type: "string" },
  speed: { type: "string" },
  lang: { type: "string" },
  "seed-seconds": { type: "string" },
  "tts-model": { type: "string" },
  style: { type: "string" },
};
let values;
let tokens;
try {
  ({ values, tokens } = parseArgs({
    args: argv,
    options: OPTIONS,
    strict: true,
    allowPositionals: false,
    tokens: true,
  }));
} catch (error) {
  // A bare or ambiguous --provider keeps the fixture-facing wording: it is a
  // selection mistake, never a request to fall back to request.provider (DA-015).
  if (error?.code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE" && String(error.message).includes("--provider"))
    die("--provider needs a value: auto | heygen | elevenlabs | kokoro | gemini");
  die(error.message);
}

// Safety-critical selections: exactly one OPTION token and never an empty value —
// two conflicting --provider/--hyperframes values must not silently pick one, and
// `--hyperframes=` must not resolve to the current directory by accident. Counted
// from parseArgs tokens (kind 'option'), not raw argv, so nothing after a `--`
// terminator can be mistaken for a second selection.
const occurrences = (name) => tokens.filter((t) => t.kind === "option" && t.name === name).length;
for (const [name, hint] of [
  ["provider", "auto | heygen | elevenlabs | kokoro | gemini"],
  ["hyperframes", "the selected project directory"],
]) {
  const count = occurrences(name);
  if (count > 1) die(`--${name} may be given only once (got ${count}) — conflicting selections`);
  if (Object.hasOwn(values, name) && values[name] === "")
    die(`--${name} needs a value: ${hint}`);
}

// Two independent reports of an unbounded Promise.all over TTS lines
// overwhelming a machine: one OOM'd 12/13 concurrent Kokoro TTS +
// whisper-transcribe lines on a resource-constrained laptop, the other saw
// 7/8 lines fail on first run (concurrent cold-start model loads) and pass on
// retry once the model was cached. Kokoro/Whisper each load their own local
// model per subprocess, so firing every line at once multiplies that cost by
// the line count. mapWithConcurrency caps how many run at once — still
// parallel, just bounded.
const ttsConcurrency = Math.max(1, Number(process.env.HYPERFRAMES_TTS_CONCURRENCY) || 4);

const hyperframesDir = resolve(values.hyperframes ?? ".");
const requestPath = resolve(values.request ?? join(hyperframesDir, "audio_request.json"));
const outPath = resolve(values.out ?? join(hyperframesDir, "audio_meta.json"));
const sfxLibDir = resolve(values["sfx-lib"] ?? BUNDLED_SFX_DIR);
const lyriaRecipe = resolve(values["lyria-recipe"] ?? join(HERE, "lyria-recipe.py"));
const onlyArg = values.only ?? "tts,bgm,sfx";
const only = new Set(
  onlyArg
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);
// The bare/missing --provider case was already rejected by the parse block above.
const providerOverride = values.provider ?? null;
const bgmModeOverride = values["bgm-mode"] ?? null;
const noBgm = values["no-bgm"] === true;
const voiceOverride = values.voice ?? null;
const speedOverride = values.speed ?? null;
const langOverride = values.lang ?? null;
const seedSeconds = Number(values["seed-seconds"] ?? "28") || 28;

if (!existsSync(requestPath)) die(`audio_request.json not found at ${requestPath}`);
let request;
try {
  request = JSON.parse(readFileSync(requestPath, "utf8"));
} catch (e) {
  die(`audio_request.json parse: ${e.message}`);
}
const lines = Array.isArray(request.lines) ? request.lines : [];
const lang = langOverride || request.lang || "en";
const speedInput = speedOverride ?? request.speed ?? 1;
const speed = Number(speedInput);
if (!(speed > 0 && speed <= 3))
  die(`speed must be above 0 and at most 3, got ${JSON.stringify(speedInput)}`);

// ── env + HeyGen availability (the single switch) ─────────────────────────────
loadEnvFromDir(hyperframesDir);
const heygenOK = heygenCredential() !== null;

// ── merge base: preserve sections not selected by --only ──────────────────────
// An output inside the project must stay there: a link planted at audio_meta.json must not lead outside.
const outRel = relative(hyperframesDir, outPath);
const outInProject = outRel !== ".." && !outRel.startsWith(`..${sep}`) && !isAbsolute(outRel);
if (outInProject && !projectPath(hyperframesDir, outRel))
  die(`${outPath} leads outside the project folder; replace it with a regular file`);
let audioMeta;
try {
  audioMeta = openAudioMeta(outPath);
} catch (e) {
  die(`audio_meta.json at ${outPath}: ${e.message}`);
}
const prev = audioMeta.value;
const anomalies = [];

// File-identity guard: voicePaths has computed the FINAL relative paths (its
// project-path protection has run, so stat below is safe). Two allocated voice
// outputs that name one file — by collated portable name or by inode when both
// already exist as one regular file (a hard link) — would overwrite each other
// and be paid for twice. It iterates the allocation map itself: a blank line
// shares no allocation, so a blank line merely reusing a spoken line's id
// cannot double count that one real file. ids may differ (a suffix chosen to
// protect existing content can meet a literal id), so the FINAL outputs are
// what is checked. The portable comparison is a single NFC-normalized ordering
// by Intl.Collator("und", { usage: "search", sensitivity: "accent" }) —
// case-insensitive Unicode comparison that keeps accent distinctions: ß/ẞ,
// σ/ς, Intro/intro and NFC/NFD é compare equal while plain ss/ß and è/é stay
// distinct — replacing the homemade case fold, which missed ß vs ẞ. It
// intentionally refuses portable aliases, including equivalent collation names
// some platforms fold and others do not, so a project stays reusable across
// case- or normalization-insensitive disks even when the two names are
// separate files on this machine (e.g. case on Linux). Allocations are sorted
// once (O(n log n)) and only neighbours are compared. Nothing is rewritten and
// no id changes: the guard only refuses. Inode identity uses bigint stats so
// dev/ino compare exactly. Voices only.
const PORTABLE_NAME_COLLATOR = new Intl.Collator("und", {
  usage: "search",
  sensitivity: "accent",
});
function assertDistinctVoiceOutputs(paths, projectDir) {
  const allocations = [...paths].map(([id, rel]) => ({ id, rel, key: rel.normalize("NFC") }));
  allocations.sort((a, b) => PORTABLE_NAME_COLLATOR.compare(a.key, b.key));
  for (let i = 1; i < allocations.length; i++) {
    const prev = allocations[i - 1];
    const cur = allocations[i];
    if (PORTABLE_NAME_COLLATOR.compare(prev.key, cur.key) !== 0) continue;
    die(
      `voice output collision: line ${JSON.stringify(prev.id)} → ${prev.rel} and ` +
        `line ${JSON.stringify(cur.id)} → ${cur.rel} land on the same file on a case-insensitive ` +
        `or Unicode-normalizing disk — change the line ids so the outputs are distinct everywhere`,
    );
  }
  const byInode = new Map();
  for (const { id, rel } of allocations) {
    let stat;
    try {
      stat = statSync(join(projectDir, rel), { bigint: true, throwIfNoEntry: false });
    } catch {
      stat = null;
    }
    if (!stat?.isFile()) continue; // not yet written, or not a regular file
    const inode = `${stat.dev}:${stat.ino}`;
    const prev = byInode.get(inode);
    if (prev)
      die(
        `voice output collision: line ${JSON.stringify(prev.id)} → ${prev.rel} and ` +
          `line ${JSON.stringify(id)} → ${rel} are the same file on disk (hard link) — ` +
          `change the line ids so each line owns its own output`,
      );
    byInode.set(inode, { id, rel });
  }
}

// ── TTS ───────────────────────────────────────────────────────────────────────
let voices = prev.voices ?? [];
let ttsProvider = prev.tts_provider ?? null;
let voiceId = prev.voice_id ?? null;
// Auth for the selected HeyGen route, resolved ONCE in strict narration mode before any
// remote catalog or speech call, then passed through to both — never re-resolved
// mid-request, so the whole route travels on one credential (DA-015).
let heygenTtsHeaders;
if (only.has("tts") && lines.length) {
  // Each spoken or recorded line owns one voice file, keyed String(line.id) by the
  // allocator — a duplicate id (including 1 vs "1") would write and charge the same
  // line twice, so refuse before path allocation, route selection or any traffic.
  // Empty ids stay the allocator's own plain-name error below.
  const seenIds = new Set();
  for (const line of lines) {
    if (!(String(line.text ?? "").trim() || line.audio)) continue;
    const id = String(line.id);
    if (id === "") continue;
    if (seenIds.has(id))
      die(
        `duplicate line id ${JSON.stringify(id)} — every spoken or recorded line needs its own id ` +
          `(1 and "1" count as the same id); nothing was synthesized`,
      );
    seenIds.add(id);
  }
  // Every voice file and recording path is checked before any TTS runs.
  let paths;
  try {
    paths = voicePaths(hyperframesDir, lines, anomalies);
  } catch (e) {
    die(e.message);
  }
  // After allocation and its project-path protection, before provider selection,
  // the recordings map or any write: no two voice outputs may be one file.
  assertDistinctVoiceOutputs(paths, hyperframesDir);
  const recordings = new Map();
  try {
    for (const line of lines.filter((l) => l.audio))
      recordings.set(String(line.id), recordingSource(hyperframesDir, line.audio));
  } catch (e) {
    die(e.message);
  }
  if (lines.some((l) => !l.audio)) {
    // The CLI --provider wins over request.provider; missing/"auto" is local Kokoro.
    // An explicit choice that cannot be honored fails here with its reason (no fallback).
    try {
      ttsProvider = pickProvider(providerOverride ?? request.provider ?? null);
    } catch (e) {
      die(e.message);
    }
    // DA-016: the SELECTED project's cap must clear every direct remote route before
    // auth resolution, the voice catalog or any synthesis. Kokoro/recordings never
    // reach a dispatch inside the guard; an invalid selected project fails clearly.
    try {
      assertDirectTtsBudget(ttsProvider, hyperframesDir);
    } catch (e) {
      die(e.message);
    }
    if (ttsProvider === "heygen") {
      try {
        // Strict narration mode: a saved session that is expired/foreign/unreadable surfaces
        // its own diagnostic instead of a shell API key standing in for it, and a project's
        // key never pays for a host gateway. An API key that is the only credential is fine.
        heygenTtsHeaders = heygenAuthHeaders({ allowApiKeyFallback: false });
      } catch (e) {
        die(e.message);
      }
    }
    voiceId = await resolveVoiceId({
      provider: ttsProvider,
      userVoice: voiceOverride || request.voice,
      lang,
      headers: heygenTtsHeaders,
    });
  } else {
    ttsProvider = "recording"; // every line is the person's own recording: no TTS provider to pick
    voiceId = null;
  }
  console.error(terminalText(`· tts: ${ttsProvider} · voice ${voiceId} · ${lines.length} line(s)`));
  // Remote synthesis attempts this run — an explicitly selected remote provider whose
  // attempted lines ALL failed must not be reported as success (status contract below).
  let synthAttempted = 0;
  let synthSucceeded = 0;
  const synthFailureReasons = [];
  // A line with `audio` is the person's own recording (path inside the project), with optional
  // `words`; `speed` applies to it like to a generated voice. Returns synthesizeOne's shape.
  const useRecording = (line, abs) => {
    const made = stretchToWav(recordings.get(String(line.id)), abs, speed);
    if (!made.ok) return made;
    try {
      const given = parseWords(line.words);
      return { ok: true, words: given && scaleWords(given, speed), source: "recording" };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  };
  const synthLine = async (line) => {
    const id = String(line.id);
    const text = String(line.text ?? "").trim();
    if (!text && !line.audio) {
      anomalies.push(`line ${id}: empty text — skipped`);
      return null;
    }
    const rel = paths.get(id);
    const abs = join(hyperframesDir, rel);
    // A non-recording line with nonblank text is a remote/local synthesis attempt;
    // blank text returned above, so reaching here means it is actually attempted.
    const isSynth = !line.audio;
    if (isSynth) synthAttempted += 1;
    const { ok, words, error, source } = line.audio
      ? useRecording(line, abs)
      : await synthesizeOne({
          provider: ttsProvider,
          text,
          voiceId,
          lang,
          speed,
          model: values["tts-model"] ?? request.tts_model,
          style: values.style ?? line.style ?? request.style,
          wavAbs: abs,
          hyperframesDir,
          headers: heygenTtsHeaders,
        });
    if (!ok) {
      const reason = `line ${id}: ${line.audio ? "recording" : "TTS"} failed — omitted${error ? ` (${error})` : ""}`;
      anomalies.push(reason);
      if (isSynth) synthFailureReasons.push(reason);
      return null;
    }
    let wordArr = words; // heygen: native; else transcribe
    if (!wordArr) wordArr = await transcribeWav({ wavRel: rel, lang, hyperframesDir });
    const dur = ffprobeDuration(abs);
    if (!isFinite(dur) || dur <= 0) {
      const reason = `line ${id}: bad voice duration — omitted`;
      anomalies.push(reason);
      if (isSynth) synthFailureReasons.push(reason);
      return null;
    }
    if (isSynth) synthSucceeded += 1;
    return {
      id,
      path: rel,
      duration_s: r3(dur),
      words: withWordIds(wordArr),
      ...(source && { source }),
    };
  };
  const results = await mapWithConcurrency(lines, ttsConcurrency, synthLine);
  voices = results.filter(Boolean);
  for (const v of voices)
    console.error(
      terminalText(`  voice ${v.id}: ${v.path} (${v.duration_s}s, ${v.words.length} words)`),
    );
  // Status contract: an explicitly selected remote provider (HeyGen/Gemini/ElevenLabs)
  // whose attempted lines ALL failed exits nonzero with the provider's own reasons —
  // never a success banner before BGM/SFX/meta. A recording's success is not remote
  // success; a partial success and the local Kokoro route keep their conventions.
  if (
    (ttsProvider === "heygen" || ttsProvider === "gemini" || ttsProvider === "elevenlabs") &&
    synthAttempted > 0 &&
    synthSucceeded === 0
  ) {
    die(
      `${ttsProvider}: all ${synthAttempted} attempted line(s) failed — no remote narration line succeeded; provider reasons:\n` +
        synthFailureReasons.join("\n"),
    );
  }
}
const hasVoice = voices.length > 0;
const totalDuration = r3(voices.reduce((a, v) => a + (v.duration_s || 0), 0));

// ── BGM ─────────────────────────────────────────────────────────────────────
let bgm = prev.bgm ?? null;
// A running job's pid and log carry over only with the engine's own log in assets/bgm.
const ownJob = engineBgmLog(hyperframesDir, prev.bgm_log) !== null;
const bgmFields = {
  bgm_pending: prev.bgm_pending ?? false,
  bgm_provider: prev.bgm_provider ?? null,
  bgm_pid: ownJob ? (prev.bgm_pid ?? null) : null,
  bgm_log: ownJob ? prev.bgm_log : null,
  bgm_mode: prev.bgm_mode ?? null,
  bgm_target_duration_s: prev.bgm_target_duration_s ?? null,
  bgm_seed_duration_s: prev.bgm_seed_duration_s ?? null,
  bgm_loop_count: prev.bgm_loop_count ?? null,
};
if (only.has("bgm")) {
  bgm = null;
  Object.keys(bgmFields).forEach((k) => (bgmFields[k] = k === "bgm_pending" ? false : null));
  // Mode resolution. An EXPLICIT mode (flag or request.bgm.mode) is strict:
  // "retrieve" means retrieve-or-nothing — it never silently starts a detached
  // generate (a caller with no wait-bgm step must not get a pending job it
  // can't await). Only the UNSET/auto default picks generate
  // when HeyGen is absent.
  const explicitMode = bgmModeOverride || request.bgm?.mode || null;
  let mode = noBgm ? "none" : explicitMode || (heygenOK ? "retrieve" : "generate");
  if (mode === "retrieve" && !heygenOK) {
    anomalies.push(
      "bgm: retrieve requires a HeyGen credential — skipped (no generate fallback for an explicit retrieve)",
    );
    mode = "none";
  }

  if (mode === "none") {
    console.error(`· bgm: disabled`);
  } else if (mode === "retrieve") {
    try {
      bgm = await retrieveBgm({
        query: request.bgm?.query,
        headers: heygenAuthHeaders(),
        hyperframesDir,
        hasVoice,
        anomalies,
      });
      if (bgm) {
        bgmFields.bgm_provider = "heygen";
        bgmFields.bgm_mode = "retrieve";
        console.error(terminalText(`  bgm: ${bgm.path} (retrieve "${bgm.query}")`));
      } else {
        anomalies.push(`bgm: no music match for "${request.bgm?.query ?? ""}" — skipped`);
      }
    } catch (e) {
      anomalies.push(`bgm retrieve failed: ${e.message} — skipped`);
    }
  } else {
    // generate
    const prompt = inferBgmPrompt({
      userPrompt: request.bgm?.prompt,
      blob: request.bgm?.blob || request.bgm?.query,
      archetype: request.bgm?.archetype,
      arc: request.bgm?.arc,
    });
    const gen = generateBgmDetached({
      prompt,
      durationS: totalDuration || 30,
      hyperframesDir,
      lyriaRecipe: existsSync(lyriaRecipe) ? lyriaRecipe : null,
      seedSeconds,
      hasVoice,
      anomalies,
    });
    if (gen.disabled) {
      anomalies.push(`bgm: ${gen.reason}`);
    } else {
      bgm = { path: gen.path, volume: gen.volume, mode: gen.mode, duration_s: null };
      bgmFields.bgm_pending = true;
      bgmFields.bgm_provider = gen.provider;
      bgmFields.bgm_pid = gen.pid;
      bgmFields.bgm_log = gen.log;
      bgmFields.bgm_mode = gen.mode;
      bgmFields.bgm_target_duration_s = gen.target_duration_s ?? null;
      bgmFields.bgm_seed_duration_s = gen.seed_duration_s ?? null;
      bgmFields.bgm_loop_count = gen.loop_count ?? null;
      console.error(
        terminalText(`  bgm: launched ${gen.provider} (detached, pid ${gen.pid}) → ${gen.path}`),
      );
    }
  }
}

// ── SFX ─────────────────────────────────────────────────────────────────────
let sfx = prev.sfx ?? [];
if (only.has("sfx")) {
  const cues = lines.flatMap((l) =>
    (Array.isArray(l.sfx) ? l.sfx : [])
      .map((name) => ({ id: String(l.id), name: String(name).trim() }))
      .filter((c) => c.name),
  );
  const res = await resolveSfx({ cues, hyperframesDir, sfxLibDir });
  sfx = res.sfx;
  anomalies.push(...res.anomalies);
  const openverse = sfx.filter((s) => s.source === "openverse").length;
  console.error(
    `· sfx: ${sfx.length} cue(s) resolved (${openverse} Openverse, ${sfx.length - openverse} local)`,
  );
}

// ── write audio_meta.json ─────────────────────────────────────────────────────
const meta = {
  tts_provider: ttsProvider,
  voice_id: voiceId,
  voice_credit: voiceCredit(voices, ttsProvider),
  bgm,
  ...bgmFields,
  voices,
  sfx,
  total_duration_s: totalDuration,
};
mkdirSync(dirname(outPath), { recursive: true });
audioMeta.write(meta);
const written = writtenAssets({ only, lines, voices, ttsProvider, bgm, bgmFields, sfx });
anomalies.push(...recordInManifest(hyperframesDir, written));

console.log(terminalText(`✓ audio engine → ${outPath}`));
console.log(`  heygen: ${heygenOK ? "yes" : "no"}  ·  ran: ${[...only].join(",")}`);
console.log(
  terminalText(
    `  voices: ${voices.length}  ·  bgm: ${bgm ? `${bgmFields.bgm_provider}${bgmFields.bgm_pending ? " (pending)" : ""}` : "none"}  ·  sfx: ${sfx.length}`,
  ),
);
console.log(`  total voice duration: ${totalDuration}s`);
if (anomalies.length) {
  console.log(`\nanomalies (non-fatal):`);
  for (const a of anomalies) console.log(terminalText(`  - ${a}`));
}
