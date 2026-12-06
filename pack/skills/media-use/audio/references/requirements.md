# Requirements & Caches

## Credential & key priority

Run `npx hyperframes auth status` to see what's configured (see the skill's **Preflight** section). Narration takes its route only from an explicit selection — a configured key never picks one — and once a route is in use its keys resolve in this order — **first match wins**:

| Provider                         | Resolution order (first non-empty wins)                                                                                                                                                                                                     | Local deps when used                             |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| **HeyGen** (TTS + BGM retrieval) | `$HEYGEN_ACCESS_TOKEN` → the `~/.hyperframes/credentials` login → `$HEYGEN_API_KEY` → `$HYPERFRAMES_API_KEY` → a saved API key → a project `.env` key when nothing is saved (`$HYPERFRAMES_CONFIG_DIR` overrides the root; dev uses `dev/`) | none (REST)                                      |
| **ElevenLabs** (TTS, when selected) | `$ELEVENLABS_API_KEY`                                                                                                                                                                                                                       | `pip install elevenlabs`                         |
| **Lyria** (BGM fallback)         | `$GEMINI_API_KEY` → `$GOOGLE_API_KEY`                                                                                                                                                                                                       | `pip install google-genai`                       |
| **Kokoro** (TTS, no key)         | no account or key; the default route when no provider is selected — local setup required ([Kokoro reference](kokoro.md))                                                                                | `pip install kokoro-onnx soundfile`              |
| **MusicGen** (BGM, no key)       | always — final music fallback                                                                                                                                                                                                               | `pip install transformers torch soundfile numpy` |

`hyperframes auth login` (browser OAuth) is the recommended setup: one sign-in, every project, no per-repo `.env`. An OAuth login is sent as `Authorization: Bearer`; an API key as `X-Api-Key`; only OAuth is tagged with `X-HeyGen-Source: cli`. The server decides HyperFrames eligibility and charges; API keys use API billing. An expired or foreign OAuth session never selects a saved API key; for narration it must be refreshed or signed in again — strict TTS reports the auth failure instead of letting a shell key stand in for it (`audio/references/tts.md`). Narration without an explicitly selected provider runs fully locally (Kokoro) whatever is configured; BGM with no HeyGen credential runs fully locally (MusicGen) — `hyperframes auth status` and `hyperframes doctor` both report whether those local deps are installed.

## Model caches & system dependencies

Each command downloads its own model on first run and caches it under `~/.cache/hyperframes/`:

- **TTS (HeyGen)** — no local deps; needs a HeyGen credential + `ffmpeg` on PATH (to transcode the mp3 response to `.wav`). Credential resolves by the priority above — narration runs in strict mode, where an expired, foreign or unreadable saved login is reported rather than covered by a shell key, and a project `.env` key never pays a host gateway (`audio/references/tts.md`); run `npx hyperframes auth login` for its isolated OAuth store. An OAuth login is sent as `Authorization: Bearer`; an API key as `X-Api-Key`; only OAuth includes `X-HeyGen-Source: cli`; the server selects billing from the verified credential.
- **TTS (ElevenLabs)** — no local deps; API key + `ffmpeg` on PATH.
- **TTS (Kokoro)** — Kokoro-82M (~311 MB) + voices (~27 MB) in `tts/`. Requires Python 3.8+ with `kokoro-onnx` and `soundfile` (`pip install kokoro-onnx soundfile`). Non-English text also needs `espeak-ng` system-wide. Export `HYPERFRAMES_PYTHON` to that environment; the audio engine also needs `HYPERFRAMES_CLI_ENTRY`. Neither can come from a project `.env`. See [the Kokoro reference](kokoro.md).
- **BGM (Lyria)** — needs `$GEMINI_API_KEY` or `$GOOGLE_API_KEY` + `pip install google-genai`. No local model cache.
- **BGM (MusicGen)** — `pip install transformers torch soundfile`. `facebook/musicgen-small` (~300 MB) cached under `~/.cache/huggingface/` on first run.
- **Transcribe** — Whisper model size depending on choice (75 MB – 3.1 GB) in `whisper/`, downloaded from HuggingFace on first use. `whisper.cpp` itself is NOT bundled: the CLI resolves it from PATH, installs via Homebrew (macOS), or builds it from source with git+cmake on first use (`$HYPERFRAMES_WHISPER_PATH` overrides).
- **Remove-background** — `u2net_human_seg` (~168 MB ONNX) in `background-removal/models/`. Peak inference RAM ~1.5 GB.

Run `npx hyperframes doctor` if a command fails because of a missing dependency.
