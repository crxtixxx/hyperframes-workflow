# SuperReels release verification — §3 (pin and verify the workflow)

Durable release evidence for `to_fix.md` §3: pin a tested HyperFrames CLI
release, one launcher/update convention (DA-011, DA-017), and reproducible
provenance. macOS only; no Windows run, no npm publication. Sections 1–8 record
the 2026-12-14 pre-polish state; §9 records the 2026-12-15 post-polish
verification and zero-drift replay (DA-009/010/013/014/018/019/020/021).

## 1. Pinned release

- **Pin: `hyperframes@0.9.72`.** It is the release the six upstream pack skills
  were copied from and the release the 2026-12-14 evaluation ran against, so it
  is used unchanged; no upgrade.
- npm `hyperframes` metadata at verification time: `latest` = **0.10.44**,
  packument `modified` 2026-12-14. `0.9.72`: engines `{ "node": ">=22" }`,
  published 2026-11-20T04:14:17Z, tarball
  `https://registry.npmjs.org/hyperframes/-/hyperframes-0.9.72.tgz`, 735 files,
  25,479,613 bytes unpacked.
- **Why the pin is required (DA-017).** The launcher's previous selection was the
  floating range `hyperframes@>=0.9.68`. On the 2026-12-14 machine that range did
  not resolve to a fresh download: a cached/global `0.9.72` was already present,
  so that Mac happened to run `0.9.72` — while upstream `latest` was already
  `0.10.44`. A floating range therefore does not assure the same CLI version
  across machines. The launcher now selects the exact `hyperframes@0.9.72`.

## 2. Provenance and integrity (candidates + how to capture them)

- **Pin the resolved commit, not only the tag.** GitHub `refs/tags/v0.9.72`
  resolves to commit `cf28a00053074df2afeb20da225400bd0dc7add0`
  (`GET https://api.github.com/repos/heygen-com/hyperframes/git/ref/tags/v0.9.72`),
  matching `NOTICE.md`. A Git tag is a movable ref, so the reproducible identity
  is the commit SHA, not the tag name.
- **Package integrity** (packument, exact version):
  - `dist.integrity` =
    `sha512-c7dC2WL0rFnCjerO8UEgy0Y+LKcMNAexHlvjIhVWeyt883PRL8+lxX42rCeMnbQ9YgChfkMpSrZuYGy+mf1FPw==`
  - `dist.shasum` = `f36f7d96275a6d25c3ed00ad4dbf4ac0f9257067`
- **Capture npm provenance / digests:**
  - `GET https://registry.npmjs.org/-/npm/v1/attestations/hyperframes@0.9.72`
    returns two Sigstore bundles: an npm publish attestation
    (`https://github.com/npm/attestation/tree/main/specs/publish/v0.1`) and an
    SLSA provenance v1 predicate (`https://slsa.dev/provenance/v1`).
  - `npm view hyperframes@0.9.72 dist.integrity dist.shasum` — registry digests.
  - `npm audit signatures` — verifies the Sigstore attestations locally.
  - `dist.attestations.url` in the packument points at the endpoint above.
  - Repository: `git+https://github.com/heygen-com/hyperframes.git`, directory
    `packages/cli`, license Apache-2.0.
- All three releases checked (`0.9.68`, `0.9.72`, `0.10.44`) carry both
  attestations; `0.9.72`'s are recorded above.

## 3. Runtime requirement and Node lifecycle

- Declared engines for `0.9.72`: `node >=22` (looser than reality — DA-017).
- **Independently computed floor: Node 22.12.0.** The declared dependency ranges
  of `0.9.72` resolve to packages whose `engines.node` are:
  - `puppeteer-core` `^25.10.0` → 25.19.0: `>=22.12.0`
  - `@puppeteer/browsers` `^3.2.2` → 3.3.2: `>=22.12.0`
  - `undici` pinned `7.30.1`: `>=20.18.1`; `esbuild` `>=18`; `sharp` `>=20.9.0`
  - Maximum = **22.12.0**. Matches the audit's 22.11 `EBADENGINE` fail / 22.12
    pass.
- Evaluation host: Node v26.13.0, FFmpeg 9.0.2, Chrome/GPU.
- Node support lifecycle (`nodejs/Release/schedule.json`): v22 in maintenance
  since 2025-10-21, **EOL 2027-04-30**; v24 EOL 2028-04-30; v26 active LTS,
  EOL 2029-04-30. Plan: recommend a current 24.x/26.x for new workflow installs;
  the installer stays at Node 22+ while the workflow runtime floor for the pinned
  CLI is **22.12+** (a newer CLI chosen above the floor can raise it — `0.10.44`
  declares `>=22.19.0`).

### Platform matrix — packaged installer (4 cells)

One frozen local archive (fingerprint below) was installed and exercised in all
four cells; each cell ran 25 checks with **25 pass / 0 fail / 0 skip**. Cells use
`npm exec --offline` against a disposable project and home with a space in the
path and with no Git on `PATH`: Option 1 installs the bundled pack, and Option 2
runs bootstrap + cache-install with explicit argv, under both `/bin/sh` and bash.
Each verified the eight skills, exactly one managed guide block, and the installed
launcher pinned to the exact `0.9.72`.

| Host | Node | npm | Network | Checks (pass/fail/skip) |
| --- | --- | --- | --- | --- |
| Darwin 27.2.0 arm64 | 22.24.0 | 10.9.9 | npm cache offline only | 25 / 0 / 0 |
| Darwin 27.2.0 arm64 | 26.13.0 | 11.20.0 | npm cache offline only | 25 / 0 / 0 |
| Debian Bookworm arm64 (Docker), image `sha256:a9d1a8d55c021ed343f07bf360b214da01a663c00e1ea1ab925e64b296611a31` | 22.24.0 | 10.9.9 | networking disabled | 25 / 0 / 0 |
| Debian Bookworm arm64 (Docker), image `sha256:b355f0cc26c413eda7a4e04be3d14a992b5aa37ee2a5d772f626f01f77c47255` | 26.15.0 | 11.21.3 | networking disabled | 25 / 0 / 0 |

**Private clone (real, credentialed).** The packaged CLI in `--mode local
--repo` cloned the private HTTPS GitHub repository in **2.49 s** (exit 0),
installed the eight skills and the managed guide, and a read-only `ls-remote`
returned in **0.67 s**: `c92654eb5db16a211fac1273a6a19b25ab3412aa refs/heads/main`.
No credentials were printed. (macOS only; Linux cells had networking disabled.)

**Tested archive.** The packaged installer with the final runtime fixes was
tested in every cell:
- sha256 `81f387940009083a856f1ed5aa240cd1c7bb5aadf5270116938f3ae525f2931b`
- npm integrity `sha512-UGjjWXQW7dF3xBrK0tnoPKDmxOaT/VXTVubfhS3s5QTtO5stD9LBXCfSMlNxkICRPM+ud+uOqsGb1u3xYJWsxQ==`
- 214 files, 740,196 bytes
- Built from base commit `c92654e` plus the local working tree at capture time,
  before subsequent documentation edits. This is a tested local snapshot, not
  an immutable SuperReels release revision. The private clone check above was
  performed separately against the earlier archive.

**Global install (Option 3).** A macOS terminal smoke test of the packaged CLI
selected all five harnesses, preflighted eight destination groups, installed
eight skills into each of three distinct skill roots, wrote one managed block
to each of five guides, and left both caches untouched. The macOS source suite
passed **140/140**. On Linux ARM64 with Node 22.24.0 and networking disabled,
**128 passed**, with **12 macOS-only PTY cases skipped** and zero failures.
OpenCode V2 resolved the isolated global config from a fresh project and
accepted both `hyperframes-designer` and `hyperframes` through explicit skill
activation with model execution disabled. That verifies OpenCode discovery;
automatic film routing and live discovery in the other harnesses remain open.

**Windows is deferred explicitly** — no Windows commands were run.

## 4. Launcher and pack changes

All under `source/pack/`, mirrored in `source/NOTICE.md`:

- `skills/hyperframes/scripts/plugin-cli.mjs` — added `PINNED_CLI = "0.9.72"`;
  `STANDALONE_CLI` is now the exact `hyperframes@0.9.72` instead of a floating
  `>=` range. `CLI_FLOOR` (the literal Desktop reads), the `--cli-version`
  override, the `HYPERFRAMES_STANDALONE_CLI_VERSION` override and the
  plugin-manifest pin are unchanged, so a true upstream standalone or plugin
  install keeps its behavior.
- `skills/hyperframes-designer/SKILL.md` — `$HF` now resolves the **bundled
  `hyperframes` sibling first** (global npm copy only as fallback); one launcher
  invocation convention; pack-owned update and pinned-CLI policy.
- `skills/hyperframes/references/plugin-installation.md` — pinned default plus a
  "SuperReels pack" (receipt-managed fork) invocation/update section; upstream
  standalone rules intact.
- `skills/hyperframes/references/skill-lifecycle.md` — core-set/update commands
  scoped away from the receipt-managed pack (installer owns updates).
- `skills/hyperframes-cli/SKILL.md` — runtime line states the pinned release's
  Node floor (22.12+).
- `skills/hyperframes-designer/notices/NOTICE.md` — records the modified upstream
  files and the `motion-designer` provenance paragraph.

Eight skill IDs, directory names and `SKILL.md` frontmatter names are unchanged.

## 5. Verification performed (quantified)

- `node --check` on **every** `pack/**/*.mjs`: clean.
- Launcher assertions from `plugin-cli.mjs`: `STANDALONE_CLI` =
  `hyperframes@0.9.72`; default `--version` argv =
  `["--yes","hyperframes@0.9.72","--version"]`; `--cli-version latest` →
  `hyperframes@latest`; `--cli-version 0.9.72` → exact; `--cli-version 0.9.67`
  refused with the floor error.
- **Live pinned-launcher check (CLI `--version` only; no render).** The launcher
  was copied into an isolated project (`<tmp>/proj/.opencode/skills/hyperframes`)
  with an isolated `HOME` and a fresh npm cache; it printed **`0.9.72`**, exit 0,
  and the npx debug log shows the registry fetch and install of
  `hyperframes@0.9.72`. (A global `hyperframes` 0.9.72 also existed on the host,
  but the launcher runs `npx hyperframes@0.9.72` and does not depend on it.)
- Structural: eight skill dirs each match their `SKILL.md` `name:`; pack JSON
  parses.

### Evaluation artifact (independent re-check, read-only)

`Testing/skill-eval-1214/hyperframes/zero-drift/output/zero-drift.mp4`:
- sha256 `7a0a481284354508c8b4fcefaae23944fa6b11ab34728c88eba9ef3a8ee1cf96`
- ffprobe: h264, 1920×1080, 30/1 fps, 150 frames, 5.000000 s, 276,669 bytes.
- A second render and its decoded framemd5 were byte-identical (deterministic).

## 6. Portable render fixture and replay recipe

The 1214 evaluation's authored render inputs are preserved byte-for-byte as a
static fixture at `source/test/fixtures/hyperframes-zero-drift/` — the exact files
the render reads, and nothing run-dependent:

| fixture file | sha256 |
| --- | --- |
| `index.html` | `9fbcb3b4ad7774462177ecc8334b879eeab5e5251be60ea45c5d273205837f35` |
| `compositions/title.html` | `0f19e06b10f39f9828ac043d0cc9c2ccd334c523dd738a0f410b6622746c1d06` |
| `compositions/card.html` | `20dedfb547c6d5786fb1318fcb5bf200bbd8180a60f6a579e2e7132e93da3939` |
| `hyperframes.json` | `21cbd46d11b4724def2c1f1bb2d6f7f99b39fa345b9e7ac7903e57a8e04e0700` |
| `meta.json` | `a4cf479cd9ad56cd10084e968968ec3a2a8899158940c8fdab2f6cfdcca1583a` |
| `package.json` | `c81c3038a59f0a171ce150b7dc190264b5bc22010a6a8dc7135705c3fea75381` |

Each was `cmp -s`-verified identical to
`Testing/skill-eval-1214/hyperframes/zero-drift/work/<same path>`. Excluded as
run-dependent or non-input: `output/` and `work/renders/` (rendered media),
`work/.hyperframes/` (snapshots, checks, history, state), `AGENTS.md`/`CLAUDE.md`
(scaffold instructions), `SPEC.md`/`STORYLINES.md`/`REVIEW.md` (process docs,
which stay in `Testing`), and `.DS_Store`. The fixture has no private or local
inputs: no `assets/`, no font or media files, no local paths, and it needs no
changes to run.

**Cold network assets (fetched on a cold cache):**
- GSAP CDN — `https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js`
  (referenced by `index.html`; the only network dependency inside the fixture).
- Remote Google Fonts — the `Archivo Black` (display) and `Outfit` (body)
  families are named by the compositions but not vendored, so a cold run pulls
  them from Google Fonts (observed on the 1214 first run).
- `hyperframes.json` also names remote `$schema`/registry URLs, but those are
  schema/catalog only and are not read to render.

**Replay recipe — copy out of `source/`, then render, never inside `source/`:**

```bash
# 1. copy the fixture to a disposable project outside source/
work="$(mktemp -d)/zero-drift-work"
cp -R source/test/fixtures/hyperframes-zero-drift "$work"

# 2. run through the pack launcher from inside the project; it selects the pinned
#    0.9.72 by default (add --cli-version 0.9.72 to be explicit). <SKILLS> is the
#    installed skills folder, e.g. <project>/.opencode/skills, or the pack copy at
#    source/pack/skills.
cd "$work"
node "<SKILLS>/hyperframes/scripts/plugin-cli.mjs" check
node "<SKILLS>/hyperframes/scripts/plugin-cli.mjs" snapshot --at 0,0.6,2.95,4.97,4.85
node "<SKILLS>/hyperframes/scripts/plugin-cli.mjs" render -q delivery --skill=hyperframes-designer -o renders/zero-drift.mp4 .
```

**Recorded baseline (this environment only).** The 1214 delivery render produced
a 5.000000 s, 1920×1080 @30 fps, 150-frame H.264 silent file with sha256
`7a0a481284354508c8b4fcefaae23944fa6b11ab34728c88eba9ef3a8ee1cf96`. Treat that
hash as the baseline recorded for the 1214 environment (macOS arm64, Node
26.13.0, FFmpeg 9.0.2, Chrome/GPU, warm external assets) and do not expect the
same encoded hash on a different OS, GPU, or cold external assets — there, compare
structure (duration, fps, frame count, codec) instead. The pinned CLI package
digest is recorded separately in §2. Only the designated animation operator runs
this; the fixture is never rendered, installed, or used to generate output inside
`source/`.

## 7. 2026-12-14 evaluation evidence (DeepSeek V4.1 Flash 1214 operator)

Procedure: the plugin-cli launcher; `init --skip-skills` in
`hyperframes/zero-drift/work`; `check` clean; snapshots caught and fixed baseline
alignment; render to `hyperframes/zero-drift/output/zero-drift.mp4` (5 s,
1920×1080 @30 fps, 150-frame H.264 silent). Environment: macOS M1 Pro, Node
26.13.0, FFmpeg 9.0.2, Chrome/GPU. The completed 1214 session recorded
**$0.03868** including its final report, with **65,829 input / 16,842 output /
18,343 reasoning / 2,564,480 cache-read tokens**.

**Cold-start network caveat:** the first run fetched remote Google Fonts and the
GSAP CDN, so a cold cache needs network. Documented, not polished.

## 8. Limits and deferred items

- macOS and Linux (Debian Bookworm arm64) installer cells are recorded in §3;
  **native Windows is deferred** (no Windows commands were run).
- The 1214 evaluation ran two matching renders. §9 adds two post-polish
  replays of the §6 fixture through the pinned launcher, both byte-identical to
  the 1214 baseline; see §9 for the remaining post-polish limits.
- The pin is verified against the pack launcher in an isolated project; the 1214
  installed project predates the pin and still floats until reinstalled.
- The private GitHub clone was tested through the packaged CLI (see §3); npm
  publication was not tested.
- **SuperReels release tag and publication are deferred; the release archive
  (matrix baseline, §3) is still local and is not an immutable released revision.**
- Option 3 end-to-end harness tests are a separate lane.
- Node 22.x *render* smoke (as opposed to the installer matrix) is a separate,
  not-yet-run item.

## 9. 2026-12-15 post-polish verification (DA-009/010/013/014/018/019/020/021)

Covers `to_fix.md` §§4–5. Source base `1ab066d`, final `0ec15c5` (clean tree).
Environment: macOS arm64 (Apple M1 Pro), Node 26.13.0, FFmpeg/ffprobe 9.0.2,
pinned `hyperframes@0.9.72`, Chrome/GPU. Native Windows and npm publication
remain deferred.

### 9.1 Changes landed

| Commit | Change |
| --- | --- |
| `9a8407b` | Remote TTS bounds (120 s deadline, 64 MiB cap, clamped env overrides, no auto-retry, stage-specific errors) and provenance-aware manifest dedupe. |
| `7f1e7e9` | Consent-first telemetry docs (no startup beacon; `events`/`feedback` opt-in; both opt-outs documented) and project-scoped media reuse docs. |
| `09d091e` | Bounded detached-render waits (process exit + wall-clock deadline + log tail; no `until grep`/`pgrep`). |
| `9e5ae5c` | Showcase readability: narrow-screen stacking, Blue Professional metadata `--muted`, Code Editorial upcoming caption 62% ink mix synced in preview and skin. |
| `e299a39` | Review fixes: cancel capped TTS body on declared oversize; label media failures by stage; classify post-header body stalls as timeouts; document TTS overrides; clamp/cancel tests. |
| `8abe567` | Review fixes: qualify entrypoint consent wording; scope the CI opt-out claim by surface; offer-only feedback bullets; detached wait starts in its own process group and kills it; consent test rejects injected beacons. |
| `3c4cdfb` | Review fixes: zoom scoped to display specimens only (body/micro text keeps desktop size); Blue cover eyebrow `--muted` (5.08:1); Code header in-flow and cover h1 clamps at narrow widths; token-parsing contrast tests. |
| `7b3a2b0` | Review fixes: zsh-safe job-control probe, descendant snapshot reused for KILL, zsh-safe `status` variable. |
| `ef476a1` | Review fixes: gate remaining sends (`start.md` completion event, `preflight.md` search-miss, `preview-render.md`, `search.md`); consent test recursively scans every bundled Markdown file. |
| `0ec15c5` | Review fix: non-OK narration download keeps the `heygen tts: media download failed: HTTP <status>` prefix. |

### 9.2 Install/update verification (final bundle)

- Tarball built from tree `0ec15c5` with `npm pack`:
  `superreels-0.1.0.tgz`, sha256
  `9f006db0d4b1df1b425d40221d441888b2e85c83519f37ae91f8fb31ce58846d`,
  751,032 bytes, 215 entries, 8 skill `SKILL.md` files; contains `install.mjs`,
  `pack/`, `bootstrap/`, `README.md`, `LICENSE`, `NOTICE.md`. (An earlier pack
  from `3c4cdfb` had sha256 `1c77b51d…`; superseded after the focused review
  fixes.)
- Clean project + isolated HOME and npm cache:
  `npm exec --package=<tgz> -- superreels --mode local --project <project>` →
  exit 0 in 1 s; 8 skills; `AGENTS.md` has exactly one managed block (1 start,
  1 end); launcher `PINNED_CLI = "0.9.72"`; installed pack contains the final
  consent, zsh-safe wait and TTS edits.
- Repeat install → `Up to date: 8 skill(s)…; AGENTS.md unchanged`, one block.
- Bootstrap `--mode bootstrap --harness opencode` → cache at
  `~/.agents/SuperReels` (content sha256
  `0850aedf06f9e9621d5ed1f3e9ca5243820ab7b402e93a627f7eeb0b23cf3e66`,
  release 0.1.0) plus `~/.agents/skills/install-superreels`;
  `--mode cache-install` into a fresh project → 8 skills and one block; repeat
  → up to date.
- Observation: successful runs retain recoverable `.hyperframes-stage-*`,
  `.hyperframes-backup-*` and `.hyperframes-install-recovery` directories in
  `.opencode` and `~/.agents` (existing installer design; unchanged here).

### 9.3 Zero-drift replay (evaluation model `deepseek/deepseek-flash#high`)

The evaluator read the installed `AGENTS.md` and skills from the clean project,
was given the fixture copy and the delivery task, and was not given the
baseline command recipe. No generation provider or paid API was used. On the
final bundle it chose: launcher `check --json` (3 s) → `snapshot --review`
(5 s) → `render --quality delivery -o zero-drift.mp4` (6 s; CLI reported 4.8 s,
150 frames) → `ffprobe`/`audio --json` checks → decoded frame inspection and
copy to `output/` (active shell ≈17 s total). `check`: `ok: true`, 0
errors/warnings, contrast 19/19, layout 9 samples 0 issues, craft 40 samples 0
findings, info `audio_none` (5 s silent film). Snapshots showed the title and
card beats, a clean hard cut at 1.6 s, and legible phone-sheet frames. The
earlier replay on the `3c4cdfb` bundle took ≈32 s active shell and needed one
retry of its own frame-extraction command (ffmpeg 9 removed `-vsync`).

Output: 276,669 bytes, H.264 High yuv420p, 1920×1080, 30/1 fps, 150 frames,
5.000000 s, silent. sha256
`7a0a481284354508c8b4fcefaae23944fa6b11ab34728c88eba9ef3a8ee1cf96`;
`cmp` byte-identical to the 1214 baseline artifact
(`Testing/skill-eval-1214/hyperframes/zero-drift/output/zero-drift.mp4`);
decoded framemd5 sha256
`c58a72fbeba32b9e71c862150049fa9adb39d127f5287039abab4eacf009013e`
identical for both. Both post-polish replays (`3c4cdfb` and `0ec15c5` bundles)
matched the baseline. The CLI `_meta` offered `0.10.46`; the pack pin was kept
at `0.9.72`.

| Run | Model | Cost (USD) | Input | Output | Reasoning | Cache-read | Active shell | Render |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1214 baseline | DeepSeek V4.1 Flash 1214 | 0.03868 | 65,829 | 16,842 | 18,343 | 2,564,480 | not recorded | not recorded |
| post-polish (`3c4cdfb`) | `deepseek/deepseek-flash#high` | 0.02005 | 68,353 | 7,589 | 3,746 | 998,144 | ≈32 s | ≈11 s |
| post-polish final (`0ec15c5`) | `deepseek/deepseek-flash#high` | 0.01840 | 68,012 | 6,596 | 2,578 | 896,640 | ≈17 s | ≈6 s |

### 9.4 Independent review and test suite

- Three parallel review lanes (code/resilience, docs/consent, showcase/a11y)
  ran on `tokenharbor/deepseek-v4.1-flash-1017#high`; all returned
  approve-with-fixes. A focused follow-up found two narrow blockers (zsh
  job-control abort; two remaining auto-send references), both fixed before the
  final commits above.
- Final suite: `node --test test/*.test.mjs` from `source/` → **171 pass, 0
  fail, 0 skip** (Node 26.13.0, ≈25 s). Regression tests include narration
  bounds (11), pack consent (15, recursive all-Markdown scan) and showcase
  contrast (5).
- Detached-wait harness: **61/61** checks across sh, bash, dash and zsh —
  harmless child exit status, timeout exit 124, TERM-ignoring process, setsid
  shim, and the no-`setsid` macOS path. Injection mutation checks for the
  consent and showcase tests fail as expected.
- Showcase measurements: no horizontal overflow at 320/390/640/1440 CSS px for
  all six presets; body/micro/eyebrow text keeps desktop sizes at 320; Blue
  metadata/eyebrow 5.08:1; Code Editorial upcoming caption 5.06:1 in both
  preview and skin; 1920×1080 `.frame` stays 16:9 and the caption band stays
  16.67cqh.

### 9.5 Remaining gaps

- `downloadTo` in `heygen.mjs` (music/SFX only) remains uncapped and unbounded
  by the TTS limits; it is outside the narration path and documented as such.
- The wait snippet was exercised only with harmless shell children and a
  `setsid` shim (real `setsid` is absent on macOS); no real long render hit the
  timeout. A TERM-ignoring process takes the deadline plus the ≈5 s grace.
- Showcase verification used Chromium/Playwright at 320/390/640 (640 as the
  200% zoom proxy)/1440/1920, not real browser zoom keybindings or
  Firefox/Safari; the caption skin was measured in its own DOM, not a mounted
  render.
- No live HeyGen/network calls were made; narration tests are stub-only.
  CI/opt-out behaviour was checked against installed `0.9.72` source and the
  earlier interception traces, not re-intercepted in the final pass.
- Node 22.x render smoke was not run (Node 22 is covered by the installer
  matrix; renders ran on Node 26.13.0).
- Native Windows testing and npm publication remain deferred; unscoped
  `superreels` availability was not rechecked.
