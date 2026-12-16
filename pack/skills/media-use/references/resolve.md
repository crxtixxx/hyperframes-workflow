# Resolve — command, flags, reuse, adopt, inventory

```bash
npx hyperframes media-use resolve --type <type> --intent "<description>" --project <dir>
```

Returns one line: `resolved <id> → <path> (<type>, <metadata>)`

## Sound effects: local resolver first

SFX resolve locally, offline, with no account. Reach for the media-use resolver
directly before the generic `resolve` below:

```bash
node "<SKILLS>/media-use/audio/scripts/lib/sfx.mjs" --project "<dir>" --query "mouse click"
```

`<SKILLS>` is the folder holding the installed skills (where `media-use` lives). It
prints JSON; use `sound.file` (relative to the project) and `duration_s`. It searches
the project's own files (`assets/sfx`, `sfx`, `.media/sfx`) first, then the bundled
compact collection (`media-use/audio/assets/sfx/collection.json` — browse it for
concrete exact keys), then Openverse. A miss is an anomaly, never a failure. The
generic `resolve --type sfx` below only reaches the upstream CLI's larger
stocked/offline library; it is optional, not the default route.

A weak match is still returned, with a `media-use: low-confidence match` line on stderr and a `match` object in `--json` output: `{score, min_score, low_confidence}` for a HeyGen sound under 0.5, or `{matched_words, intent_words, low_confidence, resolved_for?}` for a project file found by its name. Listen to a low-confidence sound before placing it, or resolve again with other words. A sound effect nothing matches fails with `no sound effect matched`, naming the min score the search used.

## Types

| Type    | What it finds                    | Provider / cascade                                           |
| ------- | -------------------------------- | ------------------------------------------------------------ |
| `bgm`   | Background music                 | HeyGen audio catalog (10k+ tracks)                           |
| `sfx`   | Sound effects                    | Local resolver first (project → bundled collection → Openverse); larger stocked library via the official CLI |
| `image` | Photos, backgrounds              | HeyGen asset search (75k+ vectors)                           |
| `icon`  | Icons, symbols                   | HeyGen asset search (type=icon)                              |
| `logo`  | Official brand marks             | theSVG → GitHub org avatar → domain favicon                  |
| `voice` | TTS voiceover                    | HeyGen TTS free-usage path; optional local Kokoro            |
| `grade` | HyperFrames color-grading blocks | Core preset → look index params/CDN LUT → deterministic cube |
| `lut`   | Reusable `.cube` LUT files       | Look index params/CDN LUT → deterministic cube               |

## Examples

```bash
# Background music
npx hyperframes media-use resolve --type bgm --intent "upbeat tech launch" --project .
# → resolved bgm_001 → .media/audio/bgm/bgm_001.mp3 (bgm, 25s)

# Sound effect (local resolver first — see "Sound effects: local resolver first")
node "<SKILLS>/media-use/audio/scripts/lib/sfx.mjs" --project . --query "whoosh"
# → {"sound":{"file":"assets/sfx/whooshes-whoosh.mp3","source":"local","duration_s":1.176,…},"anomalies":[]}

# Image
npx hyperframes media-use resolve --type image --intent "gradient tech background" --project .
# → resolved image_001 → .media/images/image_001.jpg (image)

# Icon
npx hyperframes media-use resolve --type icon --intent "rocket" --project .
# → resolved icon_001 → .media/images/icon_001.png (icon, transparent)

# Brand logo (official mark — never redrawn by hand)
npx hyperframes media-use resolve --type logo --entity linkedin --intent "LinkedIn logo" --project .
# → resolved logo_001 → .media/images/logo_001.svg (logo, official mark)

# Color grade block
npx hyperframes media-use resolve --type grade --intent "warm daylight" --project . --json
# → {"ok":true,"preset":"warm-daylight","grading":{"preset":"warm-daylight","intensity":1},...}

# LUT file
npx hyperframes media-use resolve --type lut --intent "teal orange blockbuster" --project .
# → resolved lut_001 → .media/luts/lut_001.cube (lut)
```

## Flags

| Flag            | Description                                                                          |
| --------------- | ------------------------------------------------------------------------------------ |
| `--type, -t`    | Media type: bgm, sfx, image, icon, logo, voice, grade, lut                           |
| `--intent, -i`  | What you need (natural language)                                                     |
| `--entity, -e`  | Entity name for cache matching (optional)                                            |
| `--project, -p` | Project directory (default: .)                                                       |
| `--candidates`  | List reusable assets (this project first, then the global cache) for `--type`; no download, no mutation |
| `--reuse <sha>` | Explicit opt-in: import one global-cache asset (by content sha/prefix, from `--candidates`) |
| `--from`        | Freeze a local file or direct public URL (ingest)                                    |
| `--for`         | Analyze a local image/video and add measured adjust suggestions (`grade` only)       |
| `--local-only`  | Offline: skip every network provider (cache + local only)                            |
| `--provider`    | Force one generator (e.g. `codex`, `mflux`, `kokoro`, `heygen`)                      |
| `--adopt`       | Bulk-import existing assets/ into manifest                                           |
| `--doctor`      | Check local CLI dependencies; no manifest changes                                    |
| `--stats`       | Print local usage stats from `.media/` and `~/.media`; no manifest changes           |
| `--days N`      | Limit `--stats` to timestamped records/misses from the last N days                   |
| `--json`        | Output JSON instead of one-line result                                               |

## Reuse before you resolve

Before resolving bgm/sfx/image/icon/logo/grade/lut, **check what already exists and reuse it when it fits.** media-use does not semantically match for you — you are the judge. It surfaces candidates; you decide.

```bash
npx hyperframes media-use resolve --type bgm --intent "upbeat tech launch" --candidates --project .
#   [project] upbeat tech launch (25s, heygen.audio.sounds)
#           .media/audio/bgm/bgm_001.wav
#   [global]  energetic tech intro (22s, heygen.audio.sounds)
#           --reuse 06e052c075fd2b80
```

Read the list and judge semantic fit yourself — "upbeat tech launch" ≈ "energetic tech intro" is a call only you can make from the descriptions. Then:

- **A project candidate fits** → just reference its path in your composition. Nothing else to run.
- **A global candidate fits** → `resolve --type bgm --reuse <sha>` copies it into this project (self-contained render) and records it.
- **Nothing fits** → resolve fresh (`--type ... --intent ...`).

**Trust guardrail — when unsure, resolve fresh.** A redundant download is cheap; shipping the wrong asset is not. Judge fit from description + prompt + type + duration/dims. For **brand/entity** assets, reuse a _global_ candidate only when the entity matches exactly — the global cache aggregates every project you have worked on, so a `--candidates` list can surface another client's brand mark and its prompt text. Never reuse a cross-project brand asset on a loose match.

**Reuse is project-scoped by default.** The documented scope is this project's `.media/`: an identical (case/whitespace-insensitive) repeat of an intent already in the project auto-reuses with no `--candidates` step, and that is the only reuse you can count on. `--candidates` is for the semantic layer above that floor — and a fuzzy match is **never** auto-applied; reuse is always your explicit call. Anything from another project is explicit opt-in: list it with `--candidates`, then `--reuse <sha>`. On a resolve that misses the floor and is about to fetch, media-use prints a one-line stderr hint when similar cached assets exist, pointing you back here.

## How it works

`resolve` runs a project-first floor, then falls through to fetching:

1. Check project `.media/manifest.jsonl` for a prompt match (case- and whitespace-insensitive) — auto-reuse
2. Scan existing `assets/` directory for unregistered files that share a word with the need
3. Search via provider (HeyGen audio catalog, HeyGen asset search), or resolve color locally
4. Freeze file to `.media/<type>/`, register in manifest, regenerate `index.md`

Step 1 is the **deterministic floor**: it only auto-reuses an exact-normalized match inside the project, never a fuzzy one. Semantic reuse ("close enough") is the agent's explicit call via [Reuse before you resolve](#reuse-before-you-resolve) — it never happens automatically. The agent gets back **one line**; candidates, scores, provenance stay on disk.

### Global cache: opt-in, with an upstream caveat

The official CLI (`hyperframes@0.9.72`, unchanged by this bundle) additionally maintains a shared library at `~/.media/`: it auto-promotes fetched/ingested assets there and auto-imports a global record whose normalized prompt matches exactly, in any project. That cross-project step is **not** this bundle's default and never needs to be part of your flow; treat it as an upstream behaviour you cannot switch off per command — there is no `--no-global` or `--promote` flag.

- **Project-only:** run with `HYPERFRAMES_MEDIA_HOME=<project dir>` (the official CLI reads it as the global library root), so promotion and any prompt-keyed import stay inside the project. Without it, the upstream CLI still writes the shared `~/.media/` library — this bundle cannot switch that off per command.
- **Consent to global:** only after the person agrees, list `--candidates` and import with `--reuse <sha>`; verify with `resolve --candidates` that nothing unexpected appears.
- Judge fit from the candidates list first: a global hit the CLI would import silently still deserves a look, because it came from another project.

## Stamping provenance when mounting a resolved video

`resolve` never writes composition HTML itself — mounting a `<video>` element
into a composition is always the agent's own edit. When the mounted video's
manifest record has `provenance.provider === "heygen.video"` (check
`.media/manifest.jsonl` or the one-line resolve output for the provider name),
add `data-media-source="heygen"` to that `<video>` tag. Leave the attribute off
entirely for every other provider (`ltx.local`, an adopted/local file, etc.) —
this is not a general provider taxonomy, just the one signal render telemetry
tracks today.

## Adopt existing projects

Most HyperFrames projects already have assets in `assets/`. media-use adopts them:

```bash
npx hyperframes media-use resolve --adopt --project .
# → adopted 9 assets from assets/
#   bgm_001 → assets/bgm/mango-fizz.mp3 (bgm, 146.6s)
#   image_001 → assets/images/avatar.jpg (image, 400×400)
```

`ffprobe` extracts real duration and dimensions. During resolve, unregistered files in `assets/` matching the intent are adopted on the fly.

## Reading the inventory

After resolve or adopt, read `.media/index.md` for the full inventory:

```
# .media · 4 assets

id         type   dur   dims       path                          description
bgm_001    bgm    25s   -          .media/audio/bgm/bgm_001.mp3  upbeat tech launch
sfx_001    sfx    0.6s  -          .media/audio/sfx/sfx_001.mp3  whoosh
image_001  image  -     1920×1080  .media/images/image_001.jpg   gradient tech background
icon_001   icon   -     200×200    .media/images/icon_001.png    rocket
```

## Cross-project reuse

The reuse scope this bundle documents is **this project**. "Re-resolve" inside the same project is cheap: the project manifest match fires first, and a second render never depends on another project's folder.

Moving an asset between projects is explicit opt-in: `--candidates` lists this project's assets first and any global ones after, and `--reuse <sha>` imports the one you pick into the project (self-contained render, recorded with `imported_from`). Never import a global asset — and never a brand/entity asset, whatever the match — unless the person asked for that reuse.

Upstream caveat, verified on `hyperframes@0.9.72`: the official CLI still auto-promotes resolved assets to `~/.media/` and auto-imports a global record on an exact normalized-prompt match. This bundle cannot disable that per command; when the person wants a project-only library, set `HYPERFRAMES_MEDIA_HOME=<project dir>` so the global tier is the project itself.
