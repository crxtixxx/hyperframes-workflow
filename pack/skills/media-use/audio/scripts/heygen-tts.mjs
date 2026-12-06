#!/usr/bin/env node
// Self-contained HeyGen TTS — single text in → one wav (+ optional words JSON)
// out. A thin CLI over lib/tts.mjs (the same code the audio engine uses), so the
// HeyGen REST call, starfish voice pick, mp3→wav transcode, and word-timestamp
// filtering live in exactly one place. Bypasses the `hyperframes` CLI, which in
// the published build is Kokoro-only.
//
// Usage:
//   node heygen-tts.mjs "Text to speak"  -o narration.wav [--words narration.words.json]
//   node heygen-tts.mjs ./script.txt     -o narration.wav --words narration.words.json
//   node heygen-tts.mjs "Bonjour"        -o fr.wav --lang fr --voice <id>
//   node heygen-tts.mjs --list           # list starfish voices and exit
//
// Flags: -o/--output (.wav → ffmpeg transcode; .mp3 → raw bytes), --words,
//   --voice (starfish id), --speed, --lang, --list, --project <dir> (selected
//   project: its .env and credit cap apply; default is the caller's CWD — relative
//   text/output paths stay relative to the caller).
// Requires: $HEYGEN_API_KEY / OAuth ~/.hyperframes credentials and ffmpeg for .wav output.

import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { heygenAuthHeaders, heygenJSON, loadEnvFromDir } from "./lib/heygen.mjs";
import { terminalText } from "../../scripts/lib/terminal-text.mjs";
import {
  assertDirectTtsBudget,
  ffprobeDuration,
  resolveVoiceId,
  synthesizeOne,
  withWordIds,
} from "./lib/tts.mjs";

const argv = process.argv.slice(2);
const die = (m) => {
  console.error(`✗ heygen-tts: ${m}`.split("\n").map(terminalText).join("\n"));
  process.exit(1);
};

// CLI parsing via node:util parseArgs (strict): `--opt value` and `--opt=value`
// both work, unknown options fail HERE — before any env/config read or network
// call. One text/.txt positional is taken (the first, as before); `--` ends the
// options the conventional way. -o and --output share the short form; `--list`
// is boolean-only.
const OPTIONS = {
  output: { type: "string", short: "o" },
  words: { type: "string" },
  voice: { type: "string" },
  speed: { type: "string" },
  lang: { type: "string" },
  project: { type: "string" },
  list: { type: "boolean" },
};
let values;
let positionals;
let tokens;
try {
  ({ values, positionals, tokens } = parseArgs({
    args: argv,
    options: OPTIONS,
    strict: true,
    allowPositionals: true,
    tokens: true,
  }));
} catch (error) {
  // A missing --project value keeps the standalone wording used by its validation.
  if (error?.code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE" && String(error.message).includes("--project"))
    die("--project needs an existing directory");
  die(error.message);
}
// --project is safety-critical: exactly one OPTION token, never an empty value —
// a second or empty project would silently select the wrong cap/environment.
// Counted from parseArgs tokens (kind 'option'), not raw argv: text after the `--`
// terminator stays spoken text (e.g. a literal '--project=…' word) and can never
// be mistaken for a duplicate selection.
const projectCount = tokens.filter((t) => t.kind === "option" && t.name === "project").length;
if (projectCount > 1)
  die(`--project may be given only once (got ${projectCount}) — conflicting selections`);
if (Object.hasOwn(values, "project") && values.project === "")
  die("--project needs an existing directory");

const positional = positionals[0] ?? null;
const output = resolve(values.output || "narration.wav");
const wordsPath = values.words ? resolve(values.words) : null;
const userVoice = values.voice ?? null;
const speedRaw = Number(values.speed ?? 1.0);
const speed = isFinite(speedRaw) && speedRaw > 0 ? speedRaw : 1.0;
const lang = values.lang ?? "en";
const listOnly = values.list === true;

// --project <dir> selects the project whose .env and credit cap apply (default: the
// caller's CWD). Relative text/output paths stay relative to the caller — only env
// loading, the cap and the synthesis project move.
let selectedProject;
if (values.project === undefined) {
  selectedProject = process.cwd();
} else {
  const chosen = resolve(values.project);
  let projectStat;
  try {
    projectStat = statSync(chosen);
  } catch {
    projectStat = null;
  }
  if (!projectStat)
    die(`--project: ${chosen} does not exist — pass an existing project directory`);
  if (!projectStat.isDirectory())
    die(`--project: ${chosen} is not a directory — pass an existing project directory`);
  selectedProject = realpathSync(chosen);
}

loadEnvFromDir(selectedProject);
let authHeaders;
try {
  // The explicit HeyGen direct launcher IS the route selection, so it resolves its auth
  // ONCE, in strict narration mode (DA-015): a saved session that is expired/foreign/
  // unreadable surfaces its own diagnostic instead of a shell API key standing in for
  // it, and a project's key never pays for a host gateway. An API key that is the only
  // credential is fine — this launcher was asked for HeyGen explicitly. The same headers
  // go to --list (catalog) and to the synthesis call below; nothing re-resolves them.
  authHeaders = heygenAuthHeaders({ allowApiKeyFallback: false });
} catch (e) {
  die(e.message);
}

// ---------- --list ----------
if (listOnly) {
  const payload = await heygenJSON(`/voices?engine=starfish&type=public&limit=50`, {
    headers: authHeaders,
  });
  for (const v of payload.data ?? payload.voices ?? []) {
    console.log(terminalText(`${v.voice_id}\t${v.name}\t${v.language ?? ""}`));
  }
  process.exit(0);
}

// ---------- resolve text + voice ----------
if (!positional) die("no text given. Pass a string or a .txt path, or use --list.");
const text =
  positional.endsWith(".txt") && existsSync(resolve(positional))
    ? readFileSync(resolve(positional), "utf8").trim()
    : positional;
if (!text) die("input text is empty");

// ---------- budget guard (DA-016): not for --list — listing is not synthesis ----------
// Runs before the voice catalog or any generation network: under the selected
// project's cap no remote call starts, and the refusal surfaces through die.
try {
  assertDirectTtsBudget("heygen", selectedProject);
} catch (e) {
  die(e.message);
}

const voiceId = await resolveVoiceId({ provider: "heygen", userVoice, lang, headers: authHeaders });
if (!userVoice) console.error(terminalText(`· using voice ${voiceId}`));

// ---------- synthesize (shared engine code) ----------
const { ok, words, error } = await synthesizeOne({
  provider: "heygen",
  text,
  voiceId,
  lang,
  speed,
  wavAbs: output,
  hyperframesDir: selectedProject,
  headers: authHeaders,
});
// HeyGen's own refusal, verbatim: a caller shows it or acts on it (a deleted voice, a limit).
if (!ok) die(error ?? "synthesis failed (HeyGen request/transcode error)");

let wordCount = 0;
if (wordsPath) {
  if (words && words.length) {
    mkdirSync(dirname(wordsPath), { recursive: true });
    writeFileSync(wordsPath, JSON.stringify(withWordIds(words), null, 2));
    wordCount = words.length;
  } else {
    console.error("⚠ no word_timestamps in response — run `hyperframes transcribe` instead");
  }
}

const dur = ffprobeDuration(output);
const durStr = isFinite(dur) ? ` (${dur.toFixed(2)}s)` : "";
console.log(
  terminalText(`✓ ${output}${durStr}${wordCount ? ` · ${wordsPath} (${wordCount} words)` : ""}`),
);
