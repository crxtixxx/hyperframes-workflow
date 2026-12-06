# Kokoro TTS — setup & workflow report

Use this reference when the person chooses local Kokoro for narration; it records the working setup, voice choices, and known limits.

Local, on-device narration with **Kokoro-82M** (Apache-2.0, so commercial use is fine
and no attribution is required in the render).

---

## 1. How it was set up on this machine

| Piece | Location |
| --- | --- |
| Python venv | `~/.venvs/kokoro` (Python 3.12) |
| Packages | `kokoro-onnx 0.6.1`, `soundfile 0.14.0`, `onnxruntime 1.32.0` |
| Model (auto-downloaded once) | `~/.cache/hyperframes/tts/models/kokoro-v1.0.onnx` (~310 MB) |
| Voice data | `~/.cache/hyperframes/tts/voices/voices-v1.0.bin` (~28 MB) |

**Why a venv:** the system Python here is Homebrew 3.15, which is PEP 668
"externally managed" — a plain `pip install` refuses to write to it. A venv is not
optional, and installing into the system Python is not a shortcut.

### The three settings that matter

```sh
export HYPERFRAMES_PYTHON="$HOME/.venvs/kokoro/bin/python"   # required
export HYPERFRAMES_CLI_ENTRY="/opt/homebrew/lib/node_modules/hyperframes/bin/hyperframes.mjs"
```

**Easy to miss:**

- The CLI **does not auto-detect a venv.** Without `HYPERFRAMES_PYTHON` it probes
  `python3` on `PATH` and fails with "kokoro-onnx package is not installed".
- `HYPERFRAMES_PYTHON` **cannot** be supplied from a project `.env`. It is on the
  deliberately-blocked list (alongside `HEYGEN_API_BASE` and `NODE_OPTIONS`) so a
  repo can't choose which interpreter runs. It must come from the real environment.
- `HYPERFRAMES_CLI_ENTRY` is only needed by the **media-use audio engine**
  (`audio.mjs`), not by `hyperframes tts`. Omit it and every line fails with
  "No HyperFrames CLI was handed to this helper".
- The first synthesis downloads ~340 MB. It looks like a hang for a minute or two.

### Reproduction

```sh
uv venv ~/.venvs/kokoro --python 3.12
uv pip install --python ~/.venvs/kokoro/bin/python kokoro-onnx soundfile
```

---

## 2. How to work it

### One line

```sh
npx hyperframes tts "Your line here." --voice af_heart -o assets/voice/take.wav
npx hyperframes tts --list                 # shows 12 curated, but all 54 work
```

Output is **24 kHz mono WAV**. `--speed` is applied at synthesis and baked into the
file — it is not a playback knob.

### A whole script (voices + timings in one pass)

`audio_request.json`:

```json
{
  "voice": "af_heart",
  "lang": "en",
  "lines": [
    { "id": "intro", "text": "First sentence." },
    { "id": "outro", "text": "Second sentence." }
  ],
  "bgm": { "mode": "none" }
}
```

```sh
node .opencode/skills/media-use/audio/scripts/audio.mjs \
  --request ./audio_request.json --out ./audio_meta.json --only tts
```

Each `lines[].id` becomes `assets/voice/<id>.wav`. `audio_meta.json` gives each
file's real `duration_s` and `words[]` timestamps.

**Easy to miss:**

- `id` is a bare filename: no `/`, `\`, `:`, and not empty, `.` or `..`.
- **Kokoro produces no word timestamps.** The `words[]` come from a separate
  transcription pass (Parakeet, else whisper). They are estimated alignment, not
  ground truth — don't distribute words evenly or trust them to a frame.
- `bgm.mode: "none"` matters offline: the default is auto, which tries HeyGen first.
- Use `--only tts` when you only want voice; it merges into an existing `--out`
  instead of wiping the BGM/SFX records.

### Placing it in a composition

```html
<audio
  id="vo-intro"
  src="assets/voice/intro.wav"
  data-start="0"
  data-duration="1.856"     <!-- read from audio_meta.json, never guess -->
  data-volume="1"
  data-track-index="1"      <!-- voice gets its own lane -->
></audio>
```

Every `<audio>` needs an `id` or it is dropped from the mix.

### Voice quality levers

| Lever | Effect |
| --- | --- |
| Voice choice | timbre; the biggest factor |
| `--speed 0.7–1.2` | 0.75 = tutorial, 1.0 = natural, 1.15 = upbeat |
| Punctuation / sentence breaks | the only way to get pauses |
| Line length | target **100–200 tokens** |

There are **no emotion or style tags** — no SSML, no `style` field. If a script
needs directed delivery ("warmly", "with a pause before *story*"), that is Gemini
TTS or HeyGen, not Kokoro.

**Goldilocks range (from the model card):** voices are weakest under ~10–20 tokens
(flat, unstable) and rush past ~400. Very short lines like "Welcome!" are the worst
case — bundle them into one utterance instead.

---

## 3. The comparison page

https://terokarvinen.com/kokoro-voice-comparison/ — every voice, filterable by
language / gender, graded against the official `VOICES.md`. Sample line:

> "The quick brown fox jumps over the lazy dog, near the riverbank at dawn."

### Useful rows

| Voice | Grade | Note |
| --- | --- | --- |
| `af_heart` | **A** | default flagship |
| `af_bella` | **A−** | most-trained female voice |
| `af_nicole` | B− | breathy / ASMR-style |
| `bf_emma` | B− | best-trained British female |
| `am_fenrir`, `am_michael`, `am_puck` | C+ | best US male options |
| `bm_george`, `bm_fable` | C | best UK male options |
| `af_sky` | C− | bright, but minimal training data |
| `am_adam` | **F+** | lowest-graded voice in the set |
| `am_santa` | D− | novelty/seasonal |

### Four things easy to miss on that page

1. **It mixes v0 legacy voices with v1.0.** `af_jadzia`, and every `*_v0*` ID
   (`af_v0`, `af_v0bella`, `am_v0gurney`, `bf_v0emma`, …) do **not** exist in the
   v1.0 voices file. Copying them into a script fails at synthesis.
2. **It omits `bf_isabella`,** which *is* a real v1.0 voice. The page lists
   `bf_v0isabella` instead. Don't treat the page as the complete v1.0 list —
   `VOICES.md` is.
3. **The sample line is ~14 tokens** — inside the model card's "weak on short
   utterances" zone (under 10–20). Grades come from training data, not from that
   clip, so a voice can sound worse there than it will on real script.
4. **"?" grade = ungraded, not bad.** Applied to most non-English voices and all v0.
   For those, judge by ear only.

### Non-English

26 of the 54 voices need `espeak-ng` system-wide, which is **not installed here**:

```sh
brew install espeak-ng
```

Prefix = language (`a` US English, `b` UK English, `e` Spanish, `f` French,
`h` Hindi, `i` Italian, `j` Japanese, `p` Brazilian Portuguese, `z` Mandarin);
second letter = `f`/`m` gender.

---

## Gotcha checklist

- [ ] `HYPERFRAMES_PYTHON` exported, pointing at the venv — every single run
- [ ] `HYPERFRAMES_CLI_ENTRY` exported when using `audio.mjs`
- [ ] Neither put in a project `.env` (blocked by design)
- [ ] `--list` is not the full catalogue; 54 voices exist
- [ ] Don't copy `*_v0*` / `af_jadzia` IDs from the comparison page
- [ ] Durations read from `audio_meta.json`, not estimated
- [ ] Lines long enough to avoid the <10–20 token flatness
- [ ] `espeak-ng` installed if any non-English voice is used
- [ ] Apache-2.0: commercial use fine, no attribution required