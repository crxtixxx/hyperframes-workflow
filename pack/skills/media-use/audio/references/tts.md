# Text To Speech

`npx hyperframes tts` synthesizes locally with Kokoro. It does not accept a
`--provider` or `--words` flag, and it ignores whatever keys are configured —
credential availability changes nothing about it. For HeyGen audio plus word
timestamps, use the bundled `heygen-tts.mjs` script below.

> **Run the Preflight first — no credential is not a green light to silently use the local voice.** Before generating a voiceover, always offer both choices: a paid/API route (HeyGen, ElevenLabs, or Gemini) and local Kokoro. Complete the sign-in **Preflight** (see `../../SKILL.md` → Preflight): run `npx hyperframes auth status`, recommend signing in, and **STOP for the user's choice** (sign in for HeyGen voices, use an own-key API route, or continue offline with local Kokoro). This applies to a one-off "generate a voiceover" request just as much as inside a full workflow. When the person chooses local Kokoro, read [the Kokoro reference](kokoro.md) first — setup, voices, and timing limits.

## Narrating a HyperFrames docs video

Anything that will sit on hyperframes.heygen.com uses one narrator, so the site
does not sound like two products.

|                |                                                |
| -------------- | ---------------------------------------------- |
| Voice          | **River** — "Relaxed, Neutral, Informative"    |
| Provider       | ElevenLabs                                     |
| `voice_id`     | `SAz9YHcvj6GT2YYXdXww`                         |
| Model          | `eleven_multilingual_v2`                       |
| Pace           | 145–155 words per minute, with room to breathe |
| Music under it | about −31 LUFS, never masking the voice        |

```bash
node <SKILL_DIR>/audio/scripts/audio.mjs \
  --hyperframes "<project>" --only tts \
  --provider elevenlabs --voice SAz9YHcvj6GT2YYXdXww
```

The engine reads the project's existing `audio_request.json` (its `lines` are the
narration), writes each line to `assets/voice/<id>.wav` in that project and
records it in the project's `audio_meta.json`; its ElevenLabs call already pins
`eleven_multilingual_v2`, so the Model row names it and needs no flag. This is an
own-key route: run it only after the person approves ElevenLabs for this
narration (the Preflight above). An `$ELEVENLABS_API_KEY` that happens to be set
is not that approval. Under a project cap this direct route refuses before
sending anything ([Budgets](#budgets-and-the-selected-project)) — a raw vendor
call is not a way around it.

This is the voice every user-journey film on the docs site already uses. Falling
back to local Kokoro because a key was not to hand produces a film that sounds
wrong beside the others — three docs videos were built that way and had to be
re-voiced. If you cannot reach ElevenLabs, say so and stop rather than
substituting a different voice.

Use another voice only for a documented reason, and write the reason down.

## Available routes

The narration provider is selected explicitly: `audio.mjs --provider
heygen|elevenlabs|gemini|kokoro`, or `provider` in the request file. Omitted or
`"auto"` narrates with local Kokoro — a credential that happens to be configured
never picks a provider on its own and never authorizes sending text anywhere.
Gemini is one of those explicit choices: a request to use Gemini already chooses
the provider; do not redirect that user to HeyGen sign-in. Read the Gemini
section for its credential requirement. If the selected route cannot run, say
why and stop — never fall back to another account, another service, or a local
voice. A host gateway (`HEYGEN_API_BASE`, deliberately configured by a host app)
remains a separate, host-paid route.

| Provider          | Selected with                                | Credential needed (only once this provider is selected)                                                                 | Voice IDs                                                                                  | Word timestamps                           | Audio format         |
| ----------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ | ----------------------------------------- | -------------------- |
| HeyGen (Starfish) | `--provider heygen` / `"provider": "heygen"` | `$HEYGEN_ACCESS_TOKEN` / `$HEYGEN_API_KEY` / `~/.hyperframes/credentials`                                                | UUIDs from `GET /v3/voices?engine=starfish`, or your cloned voice ids (`heygen-voice.mjs`) | **Yes** (`word_timestamps[]` in response) | mp3 → wav via ffmpeg |
| ElevenLabs        | `--provider elevenlabs` / `"provider": "elevenlabs"` | `$ELEVENLABS_API_KEY`                                                                                             | UUIDs from elevenlabs.io dashboard                                                         | No                                        | mp3 → wav via ffmpeg |
| Gemini            | `--provider gemini` / `"provider": "gemini"` | `GEMINI_API_KEY` / `GOOGLE_API_KEY`, or service-account credentials (see [Gemini narration](#gemini-narration))          | Prebuilt `Kore`, …                                                                          | No (transcription)                        | wav                  |
| Kokoro-82M        | default when no provider is given, or `--provider kokoro` | none — local, but needs its own setup ([Kokoro reference](kokoro.md))                                  | `am_michael`, `af_heart`, … (54 voices; [Kokoro reference](kokoro.md))                                                    | No                                        | wav direct           |

```bash
# Local Kokoro CLI
npx hyperframes tts "Welcome to HyperFrames" -o narration.wav
```

## Local Kokoro

Kokoro is the free, on-device route: no account and no per-word charge, but it needs a working local install before it can narrate. Read [the Kokoro reference](kokoro.md) before choosing it; it covers setup, all 54 voices, quality grades, and the timing limits.

- Export `HYPERFRAMES_PYTHON` to the Python environment that has `kokoro-onnx` and `soundfile`; the CLI does not auto-detect a venv.
- The audio engine (`audio.mjs`) also needs `HYPERFRAMES_CLI_ENTRY` pointed at the installed HyperFrames CLI.
- Those two variables cannot come from a project `.env` — they must be in the real environment.
- Kokoro returns no word timestamps; `voices[].words` is a separate transcription pass, not exact alignment.

## Budgets and the selected project

A `.hyperframes/credit-limit.json` in the selected project — set to any number,
including 0 — holds every direct HeyGen, Gemini and ElevenLabs synthesis in the
audio engine and in `heygen-tts.mjs`: these calls cannot be measured in
HyperFrames credits, so under a named cap they refuse before dispatching — no
request, no voice-catalog fetch. Local Kokoro and recordings are unaffected, and
`heygen-tts.mjs --list` only reads the voice catalog — it is not synthesis.

- **Which project:** the engine takes `--hyperframes <project>` (its existing
  flag); the standalone script takes `--project <existing dir>` and defaults to
  the current directory. That project's cap — and its `.env` — apply; relative
  text input and output paths stay relative to the caller.
- **No substitution:** a refusal never switches provider or account. HeyGen's
  refusal names the priced alternative, `npx hyperframes media-use generate
  --type voice`, which counts against the cap — only on an approved route.
  Gemini and ElevenLabs have no priced same-provider alternative: say so and
  stop; do not run another provider's call in its place.
- **Fails closed:** a missing cap file means no cap; an empty, damaged or
  unreadable one stops the run naming the file.
- **No raw calls around it:** in a capped project, a raw vendor request (curl, a
  direct API script) goes around the guard the person set — never use one for
  narration there.

## Self-contained HeyGen (no CLI) — `scripts/heygen-tts.mjs`

The published `hyperframes tts` CLI synthesizes locally with Kokoro only. When you
want HeyGen specifically — best quality **plus** word timestamps in one call — use
the skill's bundled script, which calls the HeyGen v3 REST API directly and needs
no CLI provider plumbing. Running it **is** the explicit HeyGen selection: a key
that happens to be configured never starts it, and no other provider is picked
from what the environment carries.

The script resolves a HeyGen credential in this order — first source wins: a
host-injected OAuth `$HEYGEN_ACCESS_TOKEN` → an unexpired login in
`~/.hyperframes/credentials` → `$HEYGEN_API_KEY` → `$HYPERFRAMES_API_KEY` set in
the shell → an API key saved in `~/.hyperframes/credentials` → a key from a
project `.env` (auto-loaded, walks up ≤5 dirs), used only when nothing is saved
(credentials isolated from heygen-cli;
`$HYPERFRAMES_CONFIG_DIR` overrides the root; `HYPERFRAMES_ENV=dev` uses `dev/`). An OAuth login is sent as
`Authorization: Bearer`; an API key as `X-Api-Key`; only OAuth includes
`X-HeyGen-Source: cli`. The server decides HyperFrames eligibility and charges;
explicit API keys use API billing. A host gateway (`HEYGEN_API_BASE`,
deliberately configured by a host app) stays a separate, host-paid route: its key
pays for every call — and in these narration calls a project `.env` key never
pays for that gateway. In these narration calls the order also stops at the saved
login: one that is expired, foreign, or unreadable is reported as an auth failure
— it never falls through to a shell key, a saved API key, or a project `.env`
key — with a hint to run `npx hyperframes auth refresh` (or
`npx hyperframes auth login` for a session from another OAuth client, or to fix an
unreadable credentials path). A project `.env` key can supply the key of a provider
that was already chosen explicitly, under the usual origin and selection rules; it
never authorizes switching provider or payer.

```bash
# Only needed if you haven't run `npx hyperframes auth login`:
export HEYGEN_API_KEY=...   # a project .env key is used only when nothing is saved

# Synthesize + capture word timestamps in one call (skips a Whisper pass)
node <SKILL_DIR>/audio/scripts/heygen-tts.mjs \
  "Welcome to HyperFrames." -o narration.wav --words narration.words.json

node <SKILL_DIR>/audio/scripts/heygen-tts.mjs ./script.txt -o narration.wav
node <SKILL_DIR>/audio/scripts/heygen-tts.mjs --list   # public starfish voices
```

- **Voice:** `--voice <id>` must be a **starfish** voice_id (`--list`, or `GET /v3/voices?engine=starfish`) or one of your cloned voice ids (below). v2-catalog ids are rejected with HTTP 400. Omit `--voice` (English) and it defaults to **Marcia** (`05f19352e8f74b0392a8f411eba40de1`, a fixed default so the choice is deterministic). Non-English with no `--voice` falls back to the first matching catalog voice.
- **Output:** `.wav` → transcoded to 44.1k mono via ffmpeg; `.mp3` → raw bytes (no ffmpeg needed).
- **Words:** `--words <path>` writes the flat `[{id,text,start,end}]` shape below, drop-in for the captions pipeline. HeyGen's `<start>`/`<end>` boundary sentinels are filtered out and ids are re-contiguous.
- **Non-English:** `--lang <code>` (anything but `en`) is sent as the request `language`.
- **Project:** `--project <existing dir>` (default: the current directory) selects the project whose `.hyperframes/credit-limit.json` cap and `.env` apply — e.g. `node <SKILL_DIR>/audio/scripts/heygen-tts.mjs script.txt -o narration.wav --project ../my-film`; relative text input and output paths stay caller-relative ([Budgets](#budgets-and-the-selected-project)).
- **Bounds:** remote HeyGen narration — both `heygen-tts.mjs` and `audio.mjs --only tts` on the HeyGen route — has a 120 s deadline and a 64 MiB response cap. Override with `HYPERFRAMES_TTS_TIMEOUT_MS` (100–600000 ms) and `HYPERFRAMES_TTS_MAX_BYTES` (1–268435456 bytes). There is no automatic retry, and a failure names the stage that failed (`request` vs `media`) instead of a bare transport string. The cap covers narration audio only — not music or SFX downloads, which are outside this route.

## Cloned voices — `scripts/heygen-voice.mjs`

Clone a voice from an mp3 or wav recording, then pass the printed id to
`heygen-tts.mjs --voice`. Same credential resolution as above. Any API refusal
(clone limit reached, plan upgrade required, voice not found) prints HeyGen's own
message to stderr and exits 1.

```bash
node <SKILL_DIR>/audio/scripts/heygen-voice.mjs clone take.mp3 --name "My voice"  # → {"voice_id":"..."}
node <SKILL_DIR>/audio/scripts/heygen-voice.mjs list --prefix "My"   # → [{"voice_id","name","created_at"}]
node <SKILL_DIR>/audio/scripts/heygen-voice.mjs delete <voice_id>
```

`clone` waits up to 120 s for the clone to finish. `list` reads
`GET /v3/voices?type=private`.

## When to use which provider

| Goal                                                      | Use                                                       |
| --------------------------------------------------------- | --------------------------------------------------------- |
| Best voice quality + word timestamps in one call          | **HeyGen**                                                |
| Drop-in cloud TTS, big voice catalog                      | **ElevenLabs**                                            |
| Offline, no API key, fast iteration                       | **Kokoro**                                                |
| Directed delivery with Gemini prebuilt or custom voices   | **Gemini** (explicit selection; transcription for timing) |
| Non-English multilingual with deterministic phonemization | **Kokoro** (`ef_dora`, `jf_alpha`, `zf_xiaobei`, …)       |

## Gemini narration

Use the shared audio engine, not `hyperframes tts`. Authenticate with either:

- `GEMINI_API_KEY` or `GOOGLE_API_KEY` (first set key wins).
- A service-account JSON file at `GOOGLE_APPLICATION_CREDENTIALS`, or injected
  JSON in `GCS_CREDS`. Install `google-auth requests` in the Python 3 environment
  used by the helper. A configured file takes precedence over injected JSON.

API keys take precedence over service accounts: unset both key variables to use
OAuth. Never put credentials in a request file or composition. The helper
obtains a fresh OAuth token for each generation with the
`generative-language.retriever` scope. The quota project resolves from
`GOOGLE_CLOUD_PROJECT`, then `GCLOUD_PROJECT_ID`, then the service-account JSON.
User ADC files and metadata-server authentication are not supported.

Both routes call the Gemini Developer Interactions API, not Cloud TTS or Vertex
AI. Those APIs have separate model catalogs and access requirements.

Save this as `audio_request.json` in the project:

```json
{
  "provider": "gemini",
  "tts_model": "gemini-3.8-flash-tts",
  "voice": "Kore",
  "lang": "en",
  "style": "Warm, clear, conversational. Leave a short pause between sentences.",
  "lines": [
    { "id": "intro", "text": "Every word has a moment. Let the picture follow the voice." }
  ],
  "bgm": { "mode": "none" }
}
```

```bash
node <SKILL_DIR>/audio/scripts/audio.mjs \
  --request ./audio_request.json --hyperframes . --out ./audio_meta.json --only tts
```

The engine saves `assets/voice/intro.wav` (or `intro-2.wav` when a file of yours already has that name; `voices[].path` says which), measures its duration, and transcribes
it into `voices[].words` in `audio_meta.json`. Check that every requested line
has audio and nonempty word timings before building a captioned video. Review
the timings against the actual audio; transcription is estimated alignment,
not native TTS timestamps. Do not distribute words evenly across a clip.

- **Models:** `gemini-3.8-flash-tts` (default), `gemini-3.8-flash-lite-tts`,
  `gemini-3.1-flash-tts-preview`, `gemini-2.5-pro-preview-tts`, and
  `gemini-2.5-flash-preview-tts`. Use these exact Developer API IDs; Cloud TTS
  aliases such as `gemini-2.5-flash-tts` are not accepted.
- **Voice:** `Kore` by default; pass another prebuilt voice or an existing custom
  voice ID for 3.8. Older models require prebuilt voices. Creating or replicating
  voices is outside this helper.
- **Delivery:** Put directions in `style`, not in spoken `text`. Each line can
  override `style`. 3.8 uses structured annotations; older models receive a
  delivery prompt before the transcript. Check that directions were not spoken.
  Use style for pacing; numeric `speed` must be omitted or 1.
- **Audio:** 3.8 returns a complete WAV. Older models return mono 16-bit PCM,
  which the helper wraps as WAV at the returned sample rate without resampling.
  No generation calls run during playback or rendering.
- **Timing:** This adapter requests no native word timestamps. It uses the
  existing transcription pass. `lang` selects transcription language; Gemini
  infers speech language from the text.

An API error is reported as a failed line; an explicitly chosen Gemini voice
never silently falls back to another provider. Check the engine's anomalies
and output metadata, not only its exit code.

API contract: [Google's speech generation guide](https://ai.google.dev/gemini-api/docs/speech-generation).

## ffmpeg requirement

HeyGen + ElevenLabs return mp3. The bundled HeyGen helper transcodes to wav
when `--output` ends in `.wav` (the default and what downstream `ffprobe` +
Whisper expect). If you'd rather skip the transcode, pass `-o file.mp3`.
Without `ffmpeg` on PATH, wav output from cloud providers fails; the local
Kokoro CLI writes wav directly.

## Voice selection (Kokoro)

Default `af_heart`. Curated picks:

| Content type      | Voice                  |
| ----------------- | ---------------------- |
| Product demo      | `af_heart`, `af_nova`  |
| Tutorial / how-to | `am_adam`, `bf_emma`   |
| Marketing / promo | `af_sky`, `am_michael` |
| Documentation     | `bf_emma`, `bm_george` |
| Casual / social   | `af_heart`, `af_sky`   |

Run `npx hyperframes tts --list` for the bundled set.

## Multilingual (Kokoro voice prefix → language)

The first letter of a Kokoro voice ID picks the phonemizer language; `--lang` overrides auto-detection.

| Prefix | Language             |
| ------ | -------------------- |
| `a`    | American English     |
| `b`    | British English      |
| `e`    | Spanish              |
| `f`    | French               |
| `h`    | Hindi                |
| `i`    | Italian              |
| `j`    | Japanese             |
| `p`    | Brazilian Portuguese |
| `z`    | Mandarin             |

```bash
npx hyperframes tts "La reunión empieza a las nueve" --voice ef_dora
npx hyperframes tts "Today is a nice day" --voice af_heart
```

Valid `--lang` codes (only needed to override the voice's auto-detected language): `en-us`, `en-gb`, `es`, `fr-fr`, `hi`, `it`, `pt-br`, `ja`, `zh`.

Non-English phonemization requires `espeak-ng` system-wide (`brew install espeak-ng` / `apt-get install espeak-ng`).

## Speed

- `0.7-0.8` — tutorial, complex content, accessibility
- `1.0` — natural pace (default)
- `1.1-1.2` — intros, transitions, upbeat content
- `1.5+` — rarely appropriate, test carefully

The `hyperframes tts` command honors `--speed` for Kokoro. Provider-specific
helpers document their own pacing controls.

## Long scripts

Past a few paragraphs, write the text to a `.txt` file and pass the path. Inputs over ~5 minutes of speech may benefit from splitting into segments.

## HeyGen word-timestamp shape

When `--words <path>` is passed to a HeyGen call, the file is written in the same flat shape `transcribe` produces — drop-in compatible with the captions pipeline:

```json
[
  { "id": "w0", "text": "Hi", "start": 0.0, "end": 0.21 },
  { "id": "w1", "text": "there", "start": 0.22, "end": 0.55 }
]
```

For ElevenLabs / Kokoro, run `npx hyperframes transcribe narration.wav --model small.en` to get the same shape.
