# Ownership matrix, usage stats, telemetry, privacy

Maintainer-facing reference. Nothing here changes how you resolve or operate on media.

## What it owns (the gaps HyperFrames leaves)

HyperFrames owns media _playback_; media-use owns everything else. Each row is enforced by `packages/cli/src/media-use/lib/coverage.test.mjs` so the claim can't rot.

| HyperFrames gap                            | media-use owns it via                                                                                                                                                                                                                                    |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Audio-only, no image/icon                  | `resolve --type image\|icon` (heygen asset search)                                                                                                                                                                                                       |
| No third-party brand logos                 | `resolve --type logo` (theSVG → GitHub org avatar → domain favicon)                                                                                                                                                                                      |
| No voice / audio generation                | `resolve --type voice` (HeyGen TTS free-usage path; optional local Kokoro) + the audio engine (`audio/scripts/audio.mjs`)                                                                                                                                |
| Scattered/duplicated audio engine          | one consolidated engine under `audio/` (hyperframes-media retired)                                                                                                                                                                                       |
| No agent media-ops (cut/reframe/transform) | `references/operations.md` + `resolve --from` to register outputs                                                                                                                                                                                        |
| No transcript-driven cutting               | `scripts/transcript-cut.mjs` compiles word-timestamp edits into cut lists                                                                                                                                                                                |
| No auto-duck / publish loudness            | `scripts/audio-duck.mjs` + `references/operations.md` loudnorm/sidechain recipes                                                                                                                                                                         |
| No cross-project memory                    | project `.media/` ledger is the documented scope; cross-project reuse is explicit opt-in (`--candidates` → `--reuse`); the upstream global cache (`~/.media`) auto-promotes unless `HYPERFRAMES_MEDIA_HOME` pins it |
| Grade recipes and LUT freezing             | `resolve --type grade` emits a paste-ready recipe and `resolve --type lut` freezes validated `.cube` files; direct element analysis/authoring lives in `hyperframes media-treatment`                                                                     |
| No image generation                        | `resolve --type image` — RAM-graded local mflux (FLUX), codex `image_gen` upsell                                                                                                                                                                         |
| No video generation                        | `resolve --type video` — HeyGen avatar video first (free-usage path, sign-in nudge on auth failure), local LTX fallback (`videogen` ladder); image-to-video, photo-avatar, dub/translate remain manual `heygen` CLI recipes (`references/operations.md`) |
| Weak local-model defaults                  | HeyGen free-usage path via the `heygen` CLI; local open-source tools only as opt-in alternatives                                                                                                                                                         |

## Usage stats

Use `resolve --stats` for a local, shareable report over the current project's `.media/` manifest, the global `~/.media/` cache, and local resolve misses. Human output is compact; add `--json` for a single machine-readable object, and `--days N` to window timestamped records.

```bash
npx hyperframes media-use resolve --stats --project . --days 7
# media-use stats
# total resolves: 12
# misses: 2
# hit rate: 86%
```

## Telemetry

The bundled media-use helper is a compatibility no-op: `track()` sends nothing
and `optedOut()` always returns true, so the **local edit helpers** (`transcribe`,
`transcript-cut`, `audio-duck` and the audio engine) emit **no** usage events
from this bundle, and no PostHog project key is included. `resolve` (and the
other CLI commands) do not go through that helper: they run the separately
acquired official HyperFrames CLI, which is unchanged and keeps its own
telemetry, identity and opt-outs (`HYPERFRAMES_NO_TELEMETRY=1`,
`DO_NOT_TRACK=1`, `hyperframes telemetry disable`). CI is not one opt-out across
that tool: its `media-use` engine (`resolve`) does stop on `CI=true`/`CI=1` and
`NODE_ENV=development` through its own helper, while its `events`/`feedback`
commands do not — for those, CI only excludes canary cohorts, so a CI run still
sends unless one of the three explicit switches is set. Use an explicit switch
when portability matters. A no-op helper never waits on or fails from telemetry.

**Consent in this bundle.** No bundled instruction runs `hyperframes events
--skill=<id>` or `hyperframes feedback` automatically; both are opt-in and run
only when the person explicitly asks. That matters because the official CLI's own
default is to send: it emits `media_use_*` (and CLI) events on every resolve
unless disabled, so an untouched `resolve` is a send. Verified on the pinned
`0.9.72`: `HYPERFRAMES_NO_TELEMETRY=1` and `DO_NOT_TRACK=1` each suppress it
completely (no socket attempt, no install id minted), and `hyperframes telemetry
disable` writes the same switch to `~/.hyperframes/config.json`.

HeyGen request tagging: every generating `heygen` call (TTS, avatar video, catalog
search) carries the allowlisted `X-HeyGen-Client-Source: media-use` header, sourced
from one shared constant (`HEYGEN_CLIENT_SOURCE_ARGV` in `packages/cli/src/media-use/lib/heygen-cli.mjs`)
so a future call site can't silently ship untagged. Read-only discovery calls
(`voice list`, `avatar list`) are intentionally left untagged.

## Privacy

This bundle's local edit helpers do not read or write a telemetry install id and
send no usage events, so they do not link anything to a HeyGen account.
`resolve` runs the official CLI, which may still use its own shared install id
and account linkage exactly as documented upstream; its opt-outs
(`HYPERFRAMES_NO_TELEMETRY=1`, `DO_NOT_TRACK=1`) govern that official tool, not
this no-op helper. Intent text, file names and paths are not collected by the
bundled helpers because nothing is sent.

Media scope is a privacy matter too: the official CLI auto-promotes resolved
assets into the shared `~/.media/` library, which is readable by every later
project on the machine. This bundle's documented scope is the project's own
`.media/`; set `HYPERFRAMES_MEDIA_HOME=<project dir>` to keep the global tier
inside one project, and import a global asset only through explicit
`--candidates` → `--reuse` with the person's agreement.
