# Deep Audit — HyperFrames workflow installer

- Date: 2026-12-06
- Status: COMPLETE
- Scope: Installer, bundled workflow, docs/contracts, installation and upgrade safety, distribution and verification. No source changes.
- Scope mode: Whole-repo audit
- Execution: multi-lane
- Lanes: trust/state (A/B/C/D/M/N/P); system quality (E/F/G/H/J/K/L/O/Q/R); product surfaces (I/T); Wave 2 provider safety (B/O/P/R).
- Lane coverage: Wave 1: 2 complete, 1 partial; Wave 2: 1 partial. All four calls accepted `openai/gpt-6.2-sol#low`; no default-model audit lanes were launched. Navigation `explore` was accepted without a model override.
- Findings: 21 raw lane candidates → 20 retained; 1 additional verified finding from aggregate runtime evidence (21 total).
- Design readiness: CONCERNS (advisory; shipped presets only)
- Verdict: READY WITH FIXES
- Confidence: Medium — core installer and two regressions verified on macOS, with high-severity state and provider findings traced but not dynamically exercised.
- Baseline: `71712db`; pre-existing unstaged addition to `pack/AGENTS.md`; no previous report.

Previous review: none  
Legacy report: none

## Top risks

- Private Git source and verified offline cache trust; conflict detection for existing user-owned files.
- Interruption, rollback, and portability across macOS/Linux and native Windows.
- Bundled workflow/tooling prerequisites and maintainability of pinned upstream material.

## Scope and method

The Git checkout is the audit root. The sibling `Testing/` is installer output; only disposable paths were used for dynamic checks. The concurrently added root `AGENTS.md`, `tools/folder_map.py`, `FOLDER_MAP.md`, `FOLDER_MAP.json`, and `.codegraph/` are excluded from scope and audit side-effect attribution. Initial navigation combined Git inventory and one `explore`; CodeGraph was not indexed at baseline. All applicable passes were covered at least by targeted sampling, with test/build verification and browser limitations specified below. Web-app-only security, mandatory frontend responsiveness for fixed-frame video, database/migration, and service observability were not applicable.

## Summary

The core installer installs seven skills and reliably recognizes an unchanged repeat on the tested host. Do not rely on unattended upgrades yet: cache refresh and process interruption leave gaps in the state guarantees. Separately, the bundled audio engine can auto-select an own-key provider and does not reliably enforce a project credit limit. Keep Node, but document and test installer and CLI runtime versions separately. No source was changed.

## Installer runtime decision — Node.js vs. shell

**Keep the dependency-free Node installer.** It checks Node major ≥22 (`install.mjs:660–662`), imports only Node built-ins (`install.mjs:1–12`), and does not install npm packages. Git and private access are needed to obtain sources and seed the optional bootstrap cache; a fully populated cache can then install without Git or network (`README.md:5–9,53–57,99–107`; `install.mjs:278–321`). Cache mode still needs Node. The optional bootstrap *skill* is a shortcut for later installs, not a workflow runtime, and direct project installation does not require setting it up.

**Using the installed workflow is a separate dependency tier.** The pack does not ship the HyperFrames CLI. Its instructions route CLI commands and bundled helpers through `node …/plugin-cli.mjs`; the normal CLI path uses npm/npx and can obtain CLI code separately from the verified pack (`pack/skills/hyperframes/references/plugin-installation.md:3–27`; `pack/skills/hyperframes/scripts/plugin-cli.mjs:125–166`). Local rendering additionally needs the supported browser and FFmpeg; provider credentials are route-specific (`README.md:140`). Static reading/editing of the skills or staging the payload for a different build host does not need Node merely to read the files. Hosted rendering can avoid local Chrome or FFmpeg for that route, but the documented [Docker path](https://github.com/heygen-com/hyperframes/blob/main/docs/guides/rendering.mdx) is `npx hyperframes render --docker`, not a Node-less host entry point.

**Document two version floors.** As checked on 2026-12-06, the upstream [`main` CLI manifest](https://github.com/heygen-com/hyperframes/blob/main/packages/cli/package.json) says **`>=22.19.0`** and the [CLI README](https://github.com/heygen-com/hyperframes/blob/main/packages/cli/README.md) agrees and lists FFmpeg. The primary supplied the [v0.9.72 CLI documentation](https://github.com/heygen-com/hyperframes/blob/v0.9.72/packages/cli/README.md) and [npm metadata](https://www.npmjs.com/package/hyperframes/v/0.9.72): the pinned-era CLI declares `>=22` while its Puppeteer package ranges resolve releases reporting `>=22.12.0`. The pinned-era/transitive data is independently supplied metadata, not a render test; `main` is not proof of what npm resolves on a given machine. Preserve installer 22.x compatibility initially, recommend the latest patched **tested** LTS for new installs, and publish an exact tested CLI/Node pair for the workflow. The [Node release schedule](https://github.com/nodejs/Release/blob/main/schedule.json) puts 22.x in maintenance until 2027-04-30, 24.x in maintenance until 2028-04-30, and 26.x in active LTS (EOL 2029-04-30). Test 22.x and 26.x before claiming support; document the 22 EOL plan.

**Why not shell:** POSIX shell removes one prerequisite for *install-only* users on macOS/Linux, but native PowerShell/Command Prompt users would need another implementation or a compatibility layer such as Git Bash/WSL. The existing installer uses portable path/symlink and name checks, canonical hashing, JSON receipts, exclusive file creation, same-filesystem staging/renames, best-effort rollback, and argument-array Git spawning without a shell (`install.mjs:85–257,330–344,381–446,478–626`). Reproducing those guarantees in shell means selecting and testing platform-specific tools and filesystem/quoting behavior; shell is not inherently less secure, but this rewrite would duplicate the risky state machine. Likewise Node does not make a floating source authentic or an interrupted transaction safe. Publish the tested OS/runtime matrix (macOS, Linux, native Windows are documentation targets, not equivalent to verified support), keep one mutation implementation, avoid a `curl | sh` bootstrap, and only add a no-Node import path if an install-only audience actually needs it. Prefer a versioned verified artifact or a package that reuses the same installer over a second shell transaction implementation.

The primary independently installed published `hyperframes@0.9.72` with `--ignore-scripts` in isolated HOME/npm cache, then ran `--version` and `doctor` under Node v26.13.0 on Darwin arm64. The CLI started as 0.9.72 and reported Node, FFmpeg, FFprobe, and Chrome present. Optional Kokoro/MusicGen were absent and the Docker daemon was stopped. This was an environment check, not a local render, Node-22 test, or verification that the standalone launcher currently selects 0.9.72.

The primary also tested checksum-verified Node **22.11.0** and **22.12.0** in disposable Darwin arm64 environments. Installer `--help` passed under both; `npm install --package-lock-only --ignore-scripts --engine-strict hyperframes@0.9.72` rejected 22.11.0 (`EBADENGINE`, `@puppeteer/browsers` needs `>=22.12.0`) and passed 22.12.0. That verifies a dependency-resolution floor for the tested snapshot, not CLI startup or rendering under either Node 22 minor.

## What's solid

- The installer keeps npm and provider setup out of project installation. Git gets a separate argument vector with shell expansion disabled, and user-entered HTTPS URLs with embedded credentials are refused.
- It refuses non-owned or edited skill trees, preflights portable paths and the guide markers, retains backups on upgrades, rechecks the guide before replacement, and leaves unrelated skills alone. The repeat install was a no-op in a disposable project.
- The bootstrap skill requires an explicit request and uses cache by default without falling back to online. Pack provenance and font notices are shipped with the installed skill trees (`pack/skills/hyperframes-designer/notices/NOTICE.md:5–11,55–65`).

## Findings

### DA-001 — Cache refresh can invalidate the verified source during a project install

- Severity: High; Category: concurrency; Lane: 1.
- Location: `install.mjs:293–297,460–473,504–507,593–612`.
- Confidence: High — Verified paths and the two independent locks; Confirmed by: traced.
- Evidence and guard check: Cache verification returns the live pack pathname. The project stage later reopens paths and creates a receipt for the resulting bytes; it does not compare the staged set with one verified source generation. The bootstrap replaces the source under its own `.opencode` lock, not the destination project's lock. Existing stage/receipt checks for the bootstrap writer do not synchronize readers.
- Impact: A simultaneous refresh can abort an install or let the old guide and different generations of skills coexist in one ostensibly verified install.
- Fix: Verify and stage from one immutable snapshot (or acquire a shared cache lock while creating and verifying the snapshot). Effort: M; Fix confidence: needs tests first.
- Affected dependents and verification: `bootstrap/SKILL.md:10–15,23–28` and `README.md:99–107` describe the cache flow. Use two benign fixture revisions and synchronized refresh/read; assert all committed content comes from one revision or installation aborts before live writes.

### DA-002 — Interrupted upgrades have no recoverable transaction record

- Severity: High; Category: data; Lane: 1.
- Location: `install.mjs:405–425,514–555,608–621`.
- Confidence: High — Both promotion and recovery paths read; Confirmed by: traced.
- Evidence and guard check: For each installed skill, the code renames the old tree into a UUID backup, then promotes the staged tree. `AGENTS.md` is replaced later. Bootstrap also renames old then new in separate calls. Exception rollback relies on process memory; abrupt termination bypasses it. The next invocation can identify a stale lock, but not the relevant transaction or whether a retry, commit, or restore is safe. Backups reduce loss but do not prevent mixed versions or a missing skill/bootstrap.
- Impact: An interrupted upgrade can leave the workflow unusable until manual recovery; archiving the lock alone does not restore pre-upgrade state.
- Fix: Journal planned paths and a recoverable commit state before the first live write; inspect/reconcile unfinished records under lock and make rollback failures explicit. Effort: M; Fix confidence: needs tests first.
- Affected dependents and verification: Update `README.md:138–142` and bootstrap recovery instructions; test simulated interruption between the two rename steps and between the last skill and guide promotions. No process interruption was attempted in a real project.

### DA-015 — Auto TTS can send narration using an own-key provider without selecting it

- Severity: High; Category: privacy; Lane: wave2-a.
- Location: `pack/skills/media-use/audio/scripts/lib/tts.mjs:38–66,272–282,304–320`; `pack/skills/media-use/audio/scripts/audio.mjs:120–122,154–171,184–205`; `pack/skills/media-use/SKILL.md:22,34,38`.
- Confidence: High — Followed auto configuration to SDK dispatch; Confirmed by: traced.
- Evidence and guard check: When HeyGen is unavailable and ElevenLabs credentials and Python package are available, auto selects ElevenLabs and passes the script text to the keyed SDK. The engine logs the selection but does not stop for approval. The TTS reference documents auto-selection (`pack/skills/media-use/audio/references/tts.md:43–47`); the top-level skill reserves own-key routes for requests that explicitly ask.
- Impact: A default narration request can transmit unreleased copy and use an API account the user did not choose for the task.
- Fix: Make own-key routes explicit and report an unavailable authorized provider rather than silently changing payer or data destination. Effort: S; Fix confidence: needs decision.
- Affected dependents and verification: Align the top-level skill and TTS reference. Stub provider calls and assert auto plus an available key does not submit a request. No live provider call was made.

### DA-016 — Direct TTS can miss the selected project's credit limit

- Severity: High; Category: correctness; Lane: wave2-a.
- Location: `pack/skills/media-use/audio/scripts/lib/tts.mjs:293–320,348–357`; `pack/skills/media-use/audio/scripts/audio.mjs:195–205`; `pack/skills/media-use/scripts/lib/credit-limit.mjs:9–16,38–45`; `pack/skills/media-use/SKILL.md:40`.
- Confidence: High — Traced project selection, provider dispatch and cap read; Confirmed by: traced.
- Evidence and guard check: The audio engine passes the selected project, but the dispatcher drops it on the HeyGen path, whose existing limit guard defaults to `process.cwd()`. Gemini and ElevenLabs dispatch without that preflight. Those providers may use different currencies and accounts; the local contract says “every paid call,” not just calls denominated in HyperFrames credits.
- Impact: A capped project may still send direct TTS calls that the local engine cannot price or count, notably when launched from a different working directory.
- Fix: Thread the canonical project through all direct remote paths; before submission, refuse unpriced calls under a project cap unless a separately defined and explicit policy covers them. Effort: M; Fix confidence: needs tests first.
- Affected dependents and verification: Update both request CLI and helper call sites and budget docs. Use provider stubs with a zero cap and different cwd/project paths; no billable traffic.

### DA-003 — Receipts ignore executable modes and empty directories

- Severity: Medium; Category: data; Lane: 1.
- Location: `install.mjs:127–163,181–205,429–442,471–475,583–589`.
- Confidence: High — Compared copy, equality and receipt paths; Confirmed by: traced.
- Evidence and guard check: The hash includes file path, byte length, and content hash, but directory entries and modes are not recorded. `copyTree` preserves empty directories and copies POSIX modes; unchanged detection uses the content hash, not file metadata.
- Impact: A release with an executable-bit-only change may be skipped, or a later content refresh may overwrite a local mode edit that never invalidated ownership. The pack currently tracks `pack/skills/media-use/audio/scripts/heygen-tts.mjs` as executable.
- Fix: Document ignored metadata or include installed entry kinds and normalized execution bits in a versioned portable receipt. Effort: M; Fix confidence: needs decision.
- Affected dependents and verification: Treat existing v1 receipts explicitly. Test content-identical mode changes on macOS/Linux and verify platform behavior on Windows.

### DA-004 — An incomplete source pack can report a successful install

- Severity: Medium; Category: contract; Lane: 2.
- Location: `install.mjs:17–20,239–255`; `README.md:140`; `pack/AGENTS.md:4`.
- Confidence: High — Per-entry and completeness guards inspected; Confirmed by: traced.
- Evidence and guard check: The allowlist rejects unsupported IDs but demands only `hyperframes-designer`. The tree digest checks what exists, not what is absent.
- Impact: A broken distribution can succeed while missing `hyperframes`, the required partner for the default film workflow; absent entries can also make an upgrade silently retain stale copies.
- Fix: Validate equality with the required ID set (or declare a versioned mandatory/optional catalog) before any writes. Effort: S; Fix confidence: needs tests first.
- Affected dependents and verification: Test both bootstrap and project install against a benign fixture with one required skill removed; expect a named missing ID and no project content changes.

### DA-005 — The prescribed cache repair refuses the damaged installation

- Severity: Medium; Category: resilience; Lane: 1.
- Location: `install.mjs:293–295,579,596`; `README.md:105–107`; `bootstrap/SKILL.md:25–28`.
- Confidence: High — Disposable cache with one file moved aside; Confirmed by: reproduced.
- Evidence and guard check: A cache install failed and said to rerun option 3; bootstrap refresh then failed with “Refusing to overwrite manually modified install.” The ownership refusal correctly protects edited content but prevents following the prescribed recovery instruction.
- Impact: Even with access to the source repository, an ordinary missing cache file leaves recipients stuck.
- Fix: Distinguish missing bootstrap from an existing but invalid one. Provide an explicit, non-destructive archive-and-reinstall procedure; do not silently overwrite it. Effort: S; Fix confidence: safe.
- Affected dependents and verification: Update both error cases and documented bootstrap directions; test absent, valid, and incomplete cache recovery separately.

### DA-006 — Invalid Git timeout configuration silently behaves like a near-zero timeout

- Severity: Medium; Category: correctness; Lane: 1.
- Location: `install.mjs:330–352,363–366`.
- Confidence: High — Configuration path traced; Node timer behavior observed separately; Confirmed by: traced.
- Evidence and guard check: `Number(value) || 180000` falls back for missing/zero/NaN, but accepts negative, infinite, and too-large values. Node 26 honored none of those requested delays in the isolated check; callbacks fired within 1–3 ms.
- Impact: An invalid inherited setting can masquerade as an unreachable or slow Git repository, even for local source.
- Fix: Validate the value as an integer within Node's positive timer range and emit a configuration-specific error. Effort: S; Fix confidence: safe.
- Affected dependents and verification: Add CLI/env documentation and unit tests at `-1`, nonnumeric, `0`, default, and maximum; no live clone needed for the timer parser test.

### DA-007 — Non-UTF-8 user guide data is rewritten outside the managed block

- Severity: Medium; Category: data; Lane: 1.
- Location: `install.mjs:116–124,461–475,495–512,531–539`; `README.md:142`.
- Confidence: High — Disposable guide tested; Confirmed by: reproduced.
- Evidence and guard check: Existing bytes are decoded with replacement and the whole string is written back. An original Latin-1 `e9` byte became `ef bf bd` with exit 0. Regular-file and stable-byte guards check the path and concurrent modifications, not encoding validity; the backup permits recovery but does not prevent the change.
- Impact: A recipient's unrelated text can be damaged despite the preservation claim.
- Fix: Reject invalid UTF-8 before staging with a clear message, or preserve unmanaged spans byte-for-byte. Effort: S; Fix confidence: safe.
- Affected dependents and verification: Document the encoding contract and test UTF-8, BOM, CRLF, and non-UTF-8 fixtures with unrelated guide content.

### DA-008 — Generated launcher instructions splice a path into incompatible shell syntax

- Severity: Medium; Category: security; Lane: 1.
- Location: `install.mjs:580`; `bootstrap/SKILL.md:10–21`.
- Confidence: High — Raw interpolation and the required shell consumers are visible; Confirmed by: traced.
- Evidence and guard check: The rendered instruction places the actual launcher path in a double-quoted command shared by POSIX shells, PowerShell and CMD. Canonicalizing a home directory does not escape shell syntax, and the string form of `replaceAll` itself interprets JS replacement tokens. Quotes handle spaces, not every legitimate path.
- Impact: Home paths with shell-significant characters can alter the argument or prevent the generated launcher from starting.
- Fix: Emit the path as data and require argument-based launch, or provide shell-specific escaping and use a replacement callback for literal substitution. Effort: S; Fix confidence: needs tests first.
- Affected dependents and verification: Check ordinary home names with spaces and benign special characters on documented shells; no executable payload required.

### DA-009 — Narrow showcase layouts hide or displace their typography specimens

- Severity: Medium; Category: a11y; Lane: 3 + orchestrator S.
- Location: `pack/skills/hyperframes/assets/frame-presets/blue-professional/frame-showcase.html:55–56,224–246,812–819`, and sibling `biennale-yellow/frame-showcase.html:61–64,231,251–252,672–679`, `blockframe/frame-showcase.html:64–66,230,250–251,775–782`, `cartesian/frame-showcase.html:61–64,238,257–258,750–757`, `daisy-days/frame-showcase.html:89–92,262,283–284,740–747` (all under the same preset directory).
- Confidence: High for the CSS constraint, browser outcome not measured; Confirmed by: traced.
- Evidence and guard check: At 320 CSS px these section paddings leave 120–200 px for a layout whose first track alone is 220 px; the specimen also hides its own overflow. The responsive rules change gallery and swatch grids, not the typography track. This concerns the showcase page, not fixed-frame video.
- Impact: Authors on narrow screens or using zoom can miss the specimens they are there to evaluate.
- Fix: Use a wide-screen two-column grid and a narrow stacked layout with flexible gutters and wrapping. Effort: S; Fix confidence: safe.
- Affected dependents and verification: Check all five showcases at 320 CSS px, 390 CSS px, and at desktop zoom; leave frame/caption composition sizes untouched.

### DA-010 — The Code Editorial default makes upcoming caption words hard to read

- Severity: Medium; Category: design (advisory); Lane: 3 + orchestrator S.
- Location: `pack/skills/hyperframes/assets/frame-presets/code-editorial/frame-showcase.html:15–16,1305–1309,1325,1343–1354,1392–1396`; matching `caption-skin.html:69–73,91–96`.
- Confidence: High for mathematical contrast, rendered export unverified; Confirmed by: traced.
- Evidence and guard check: Legibility requires every word still shown to be readable. The 40% ink mix on cream is 2.56:1 from the shipped colors, below even 3:1. The coral underline and full-ink colors apply to other word states, not the faint upcoming words. The copyable skin repeats the default.
- Impact: Low-vision viewers can miss the text; authors are shown the same low-contrast treatment they may copy to a film.
- Fix: Darken the default to at least 4.5:1; retain the distinct underline for the current word and synchronize showcase and skin. Effort: S; Fix confidence: needs tests first.
- Affected dependents and verification: Check both states in the showcase and an exported sample at actual delivery sizes; no global brand change.

### DA-011 — The designer can bypass the bundle’s CLI and update policy

- Severity: Medium; Category: ai/llm; Lane: 2 + orchestrator S.
- Location: `pack/skills/hyperframes-designer/SKILL.md:66–76,94–103`; `pack/skills/hyperframes/references/plugin-installation.md:3–15,21–33`; `pack/skills/hyperframes/references/skill-lifecycle.md:5–20,32–39`; `pack/skills/hyperframes/scripts/plugin-cli.mjs:43–48,125–166`.
- Confidence: High — Entry path and installed mode traced; Confirmed by: traced.
- Evidence and guard check: The required designer points to global npm skill docs first if present and says to run bare `npx` in the project; the pack's own runtime rule uses the sibling launcher, with npm starting in the home directory. The designer assigns upgrades to the pack, while the shipped standalone lifecycle instructs users to use the upstream updater. The wrapper identifies `.opencode` as standalone, so it does not enable its plugin-managed suppression. Whether the upstream updater overwrites specific fork receipts was not tested.
- Impact: An agent may mix authoring instructions from a different release, bypass the launcher’s project-isolation behavior, or direct a recipient to the wrong updater.
- Fix: Resolve packaged siblings first and use one invocation convention. Treat this receipt-managed pack's upgrades as pack-owned in both the docs and the launch policy; avoid changing semantics of true upstream standalone installs. Effort: M; Fix confidence: needs tests first.
- Affected dependents and verification: Follow the installed `pack/AGENTS.md:4` entry with and without a global CLI and inspect the selected docs, launcher arguments and update policy; do not execute untrusted repository scripts.

### DA-017 — CLI runtime compatibility is not pinned with the skill pack

- Severity: Medium; Category: deps/build/config; Lane: orchestrator.
- Location: `README.md:3,5–9,140`; `pack/skills/hyperframes-cli/SKILL.md:12`; `pack/skills/hyperframes/scripts/plugin-cli.mjs:25–26,125–166`.
- Confidence: High for the tested pinned release and launcher selector; Confirmed by: reproduced (dependency-resolution mismatch), traced (selector).
- Evidence and guard check: The launcher uses a minimum npm range by default and lets callers override to an exact release. The pack’s source pin is not a CLI pin; `Node.js 22+` in the CLI skill is too broad for the tested dependency snapshot. Installer help succeeds on 22.11.0; strict resolution for CLI 0.9.72 fails there, passes on 22.12.0. Upstream `main` currently has a still higher declared minor floor; actual floating npm selection was not tested.
- Impact: Passing installation can be followed by a workflow startup failure or a CLI version different from the one against which the bundled instructions were validated.
- Fix: Publish a supported installer vs. runtime matrix and prefer a documented exact tested CLI pin with an intentional upgrade policy. Effort: S; Fix confidence: needs decision.
- Affected dependents and verification: CLI wrapper, pack instructions, README and release CI. Test exact and explicit-latest lanes separately; run the pinned CLI on each promised host/version.

### DA-018 — The documented resolve path crosses the project boundary by default

- Severity: Medium; Category: privacy; Lane: wave2-a.
- Location: `pack/skills/media-use/references/resolve.md:88–108,148–152`; `pack/skills/media-use/SKILL.md:12–18`; `pack/skills/media-use/scripts/resolve.mjs:11–35`.
- Confidence: High for the instructions; Confirmed by: traced (documented route, external implementation unverified).
- Evidence and guard check: The recipe describes auto-promotion to `~/.media/`, cross-project prompt visibility and automatic reuse on exact normalized matches. Its brand guard addresses loose matching, not global writes or exact reuse. The in-repo shim delegates to external CLI code; this review did not certify actual CLI cache behavior.
- Impact: An agent following the documented flow can choose a route described as persisting sensitive assets/prompt metadata outside the project.
- Fix: Document and test a project-only route first; require explicit opt-in for cross-project reuse/promotion, or explain the limitation and avoid the route for sensitive projects. Effort: M; Fix confidence: needs decision.
- Affected dependents and verification: Align the media entrypoint/recipe; exercise two disposable projects under one isolated home once the supported CLI controls are established.

### DA-019 — Six skill entrypoints request startup telemetry without a per-task choice

- Severity: Medium; Category: privacy; Lane: wave2-a.
- Location: `pack/skills/{hyperframes,hyperframes-cli,hyperframes-registry,media-use,reverse-any-video,style-sampling}/SKILL.md:6–8`; `pack/skills/media-use/scripts/lib/telemetry.mjs:5–9`; `NOTICE.md:23–26,39–42`.
- Confidence: High for requested behavior; Confirmed by: traced (instruction, not upstream send).
- Evidence and guard check: All six entrypoints request a startup `events --skill` command and identify signed-in events as account-linked. Their preceding rule does route the displayed command through the Node launcher; the local disabled tracking helper does not mediate official CLI events. The skills state that CLI opt-out is honored; no bypass or actual emission was observed.
- Impact: Following the startup guide can invoke telemetry even for a local-only task without the user choosing it for that task.
- Fix: Remove startup beacons from this distribution or place them behind explicit opt-in; align disclosure for optional feedback commands as well. Effort: S; Fix confidence: needs decision.
- Affected dependents and verification: `pack/skills/hyperframes-cli/SKILL.md:74` and the telemetry documentation; assert no automatic event invocation in a stubbed default/offline workflow.

### DA-020 — HeyGen TTS buffers audio without an application deadline or size cap

- Severity: Medium; Category: resilience; Lane: wave2-a.
- Location: `pack/skills/media-use/audio/scripts/lib/tts.mjs:348–370`; `pack/skills/media-use/audio/scripts/lib/heygen.mjs:358–372`; `pack/skills/media-use/scripts/lib/media-fetch.mjs:58–84`.
- Confidence: High — Followed authenticated request and media body read; Confirmed by: traced.
- Evidence and guard check: The JSON call lacks an explicit deadline; the returned media is fetched without a signal and read into an unbounded buffer. Redirect validation and the limit on redirect hops do not cap transfer duration or response size. A capped streaming reader exists but is not used in this path.
- Impact: A slow or oversized response can stall the batch or consume excessive memory after a provider call is committed.
- Fix: Apply deadlines and bounded body reads; surface the stage-specific failure without automatic resubmission. Effort: S; Fix confidence: needs tests first.
- Affected dependents and verification: Use fetch stubs to test oversized/stalled responses and check caller metadata reflects failure.

### DA-012 — Successful source clones and recovery artifacts have no retention policy

- Severity: Low; Category: observability; Lane: 2.
- Location: `install.mjs:318–326,412–420,551–556,617–624`.
- Confidence: High — Lane observed retained clone and traced all no-op cleanup paths; Confirmed by: traced.
- Evidence and guard check: Each Git-source install clones before the up-to-date check. `cleanup` is a no-op even after success, and stages/backups/archive locks also accumulate. Cached repeats correctly skip project writes; they do not clean source-mode leftovers.
- Impact: Repeated refreshes can consume disk and bury the backups that matter. This is a retention gap, not a recommendation to remove failure artifacts during the audit.
- Fix: Separate disposable staging from named recovery records, and define an explicit retention policy and a safe cleanup mode. Effort: M; Fix confidence: needs decision.
- Affected dependents and verification: Document paths and retention and test success/no-op/failure policies separately.

### DA-013 — Blue Professional de-emphasizes metadata past legible contrast

- Severity: Low; Category: design (advisory); Lane: 3.
- Location: `pack/skills/hyperframes/assets/frame-presets/blue-professional/frame-showcase.html:15–19,146–150,855–864`.
- Confidence: High for token contrast; Confirmed by: traced.
- Evidence and guard check: Secondary hierarchy is appropriate, but 13 px text uses `#9a9a9a` on `#fdfae7` (2.68:1). It is identifying text, not a decorative line. The foreground of the main heading does not affect its readability.
- Impact: Low-vision readers may miss the frame metadata.
- Fix: Use existing `--muted` (5.08:1 on that backdrop) and preserve hierarchy through size. Effort: S; Fix confidence: safe.
- Affected dependents and verification: Scope the fix to the cover; verify the rendered cover and check separately before changing the token globally.

### DA-014 — Detached render guidance can wait for a log marker that never arrives

- Severity: Low; Category: resilience; Lane: 2.
- Location: `pack/skills/hyperframes-cli/SKILL.md:72`; `pack/skills/reverse-any-video/SKILL.md:36` (related wait guidance).
- Confidence: High for the documented loop, not run; Confirmed by: traced.
- Evidence and guard check: The `until grep …; do sleep …; done` loop checks neither child exit nor elapsed time. An outer tool timeout can stop the loop but cannot supply the actual render failure result.
- Impact: A renderer that stops before writing one of the expected messages can leave the agent waiting instead of explaining the failure.
- Fix: Document a bounded, process-aware wait with an exit status and log-tail fallback. Effort: S; Fix confidence: safe.
- Affected dependents and verification: Align both detached render routes and test using a harmless process that exits without a completion marker.

### DA-021 — Audio re-recording can preserve stale provider provenance

- Severity: Low; Category: data; Lane: wave2-a.
- Location: `pack/skills/media-use/scripts/lib/manifest.mjs:145–165`; `pack/skills/media-use/audio/scripts/lib/media-record.mjs:114–125`; `pack/skills/media-use/audio/scripts/audio.mjs:342–356`.
- Confidence: High — Compared both write paths and equality fields; Confirmed by: traced.
- Evidence and guard check: The manifest lock serializes changes, but deduplication considers source, description, and rounded duration only. The caller passes the provider and writes fresh audio metadata separately.
- Impact: Re-recording the same path under a different provider can leave ledger provenance and actual audio metadata disagreeing.
- Fix: Include normalized provenance and type in the dedupe comparison. Effort: S; Fix confidence: safe.
- Affected dependents and verification: Record one fixture path twice with identical text/source/duration and two provider labels; verify the current record matches audio metadata.

## Affected dependents summary

| Findings | Dependent | What must change together |
|---|---|---|
| DA-001, DA-002, DA-005 | `install.mjs:278–297,405–425,500–555,593–622`; `bootstrap/SKILL.md:23–28`; `README.md:99–107,140–142` | Freeze one generation, provide recoverable stage/backup identity, and make invalid-cache instructions agree with overwrite refusal. |
| DA-003, DA-004, DA-006–008 | `install.mjs:127–257,330–352,429–475,580–607`; `pack/AGENTS.md:4` | Define supported receipt metadata, bundle contents, timeout input, guide encoding and shell launch contract. |
| DA-011, DA-017 | `pack/skills/hyperframes-designer/SKILL.md:66–103`; `pack/skills/hyperframes/references/{plugin-installation,skill-lifecycle}.md`; `README.md:5–9,140` | Coordinate launcher resolution, runtime pin, setup/version support and pack-managed upgrades. |
| DA-015, DA-016, DA-020 | `pack/skills/media-use/audio/scripts/audio.mjs:154–205`; `pack/skills/media-use/audio/scripts/heygen-tts.mjs:98`; `pack/skills/media-use/audio/scripts/lib/tts.mjs:290–370` | Use one provider authorization, project budget and bounded remote request policy across both TTS entrypoints. |
| DA-018, DA-019, DA-021 | `pack/skills/media-use/SKILL.md:6–18`; `pack/skills/media-use/references/resolve.md:88–108`; `pack/skills/media-use/audio/scripts/lib/media-record.mjs:114–125` | Keep consent/cache scope and provenance consistent between skills, helpers and external CLI contract. |
| DA-009, DA-010, DA-013 | `pack/skills/hyperframes/assets/frame-presets/` (see finding locations) | Fix showcase navigation without changing fixed output geometry; synchronize caption colors in template and preview. |

## Lane coverage / gaps

- Wave 1 trust/state — COMPLETE: installer, README, packaged guide and bootstrap contract. Crash and cache-refresh interleavings traced, not injected; guide encoding and corrupt-cache message reproduced by orchestrator.
- Wave 1 system — PARTIAL: project baseline and script syntax, distribution and runtime wiring, bounded helper/docs/dead-code sweep. No authenticated operations, browser/render/provider checks, or exhaustive source provenance diff.
- Wave 1 surfaces — COMPLETE for the static sample: three preset families, caption fragments, menu copy. No browser or assistive technology coverage.
- Wave 2 provider safety — PARTIAL: TTS auto-selection, caps, media recording, cache and telemetry instructions. Official CLI policy/runtime and other paid routes remain open. No third wave.
- Dispatch ledger: `explore` (navigation, default/configured selection; accepted); `deep-audit-lane` ×3 Wave 1 and ×1 Wave 2 (all accepted with `openai/gpt-6.2-sol#low`, no retries or fallbacks). The orchestrator model was unchanged.

## Design review

- Design read (inferred): filmmakers select a preset for the specific brief. The installer has no branded GUI; visual findings concern the distributed examples and copy-ready caption skin.
- Purposeful preset variation and coherent color/type tokens are visible in source. The installer menu identifies the exact default destination before selection.
- Highest-impact design work: let showcase typography grids reflow (DA-009) and keep meaningful caption/cover text readable without losing hierarchy (DA-010, DA-013).
- No screenshots captured; the browser skill was unavailable (`Permission denied: skill`) and some showcases request external assets. Static CSS and contrast arithmetic are not render verification.

## Pass results

| Pass | Result | What was checked |
|---|---|---|
| A correctness | issues found | Argument combinations, timeout parsing and guide bytes (DA-006/007). |
| B security | issues found | Shell-free Git and portable path guards; bootstrap shell quoting and credit gate (DA-008/016). No web-app auth, CSRF, or API exposure to assess. |
| C data/state | issues found | Receipt digest and staged/backup promotion; provider metadata dedupe (DA-002/003/007/021). No database/migrations. |
| D contracts | issues found | Pack completeness, cache-repair messages and actual CLI compatibility (DA-004/005/017). |
| E performance | issues found | Retained clone/recovery output and TTS full-body buffering (DA-012/020); no benchmarks. |
| F architecture | issues found | Global vs. sibling docs, launcher/update policy and mandatory pack IDs (DA-004/011). |
| G tests | issues found | Safe syntax/smoke pass; no checked-in integration/CI harness for regression and platform coverage. |
| H dependencies/config | issues found | No installer npm deps; browser/CLI/runtime floors and pinning drift (DA-017); no repository manifests/CI to scan for CVEs. No independent audit of transitive provider SDKs. |
| I artifacts | issues found | Menu and preset sample semantics/width/caption copy (DA-009); fixed render fragments exempt from responsive webpage requirements. |
| J dead code | no confirmed items | Bounded entrypoint, manifest and exact-name cross-reference sweep only; shim reachability unresolved. |
| K docs | issues found | README vs. bootstrap behavior, runtime docs and updater instructions (DA-005/011/017). |
| L operability | issues found | Installer backup/cleanup, recovery and detached wait diagnostics (DA-002/012/014); no resident service to health-check. |
| M concurrency | issues found | Separate bootstrap/project locks, staged rename and source swap (DA-001/002). |
| N types/static | no separate issue confirmed | Reviewed argument schema, version/digest checks, marker checks and pack allowlist; coverage and encoding defects are recorded under D/C. No TypeScript baseline. |
| O resilience | issues found | Corrupt cache, shutdown/recovery, detached wait and HeyGen deadlines (DA-002/005/014/020). |
| P privacy | issues found | Credential-aware TTS selection, documented global cache and opt-out-only event instructions (DA-015/018/019). No external sends tested. |
| Q portability | issues found | PowerShell/native Windows path model, POSIX executable mode, shell quoting, Node minors (DA-003/008/017). |
| R AI integration | issues found | Review of installed entrypoints, launcher precedence and provider/beacon authorization (DA-011/015/019). No reviewer-directed injection identified in sampled files; normal recipient agent instructions are not reviewer commands. |
| S consistency | issues found | Compared transaction siblings, wrapper vs. pack updater, six beacons, TTS shared helper, and showcase/skin styles (merged above). |
| T design | issues found | Static palette/foreground contrast and showcase legibility; unverified on browser/render output (DA-010/013). |

## Checks run

| Command/check | Status | Owner and evidence |
|---|---|---|
| `node --check install.mjs`; `node install.mjs --help` | PASS | Lane 2 — Node v26.13.0, Git 2.56.0, Darwin arm64. |
| `node --check` per tracked pack `.mjs`; `python3 -I -B` in-memory `compile()` per tracked Python file | PASS | Lane 2 — 54 JS and 4 Python files parsed; no helpers executed. |
| Isolated `--mode bootstrap --repo <local checkout>`; cached `--mode local --source cache`, repeated; `shasum`/`grep`/`cmp` | PASS | Lane 2 — final documented path succeeded; seven skills, second install up to date, unrelated guide line and skill preserved. Initial test invocation with a presumed `~/.config/opencode` launcher path failed (`MODULE_NOT_FOUND`, harness error); the corrected path matches README. Local clone used committed `71712db`. |
| Isolated bootstrap/cache: move one cached file aside, install with cache and retry bootstrap | PASS | Orchestrator regression probe reproduced *both* expected failure messages (DA-005). |
| Isolated cached install with a Latin-1 guide byte | PASS | Orchestrator regression probe reproduced byte replacement despite installer exit 0 (DA-007). |
| `node` boundary-timer probe and CSS contrast calculation | PASS | Orchestrator — timer callbacks 1–3 ms instead of invalid requested durations; static contrast 2.56:1 and 2.68:1. |
| Installer `--help` under 22.11.0 / 22.12.0, strict isolated package-lock resolution for `hyperframes@0.9.72` | PASS / FAIL as described | Primary handoff — help passed on both; package resolution failed on 22.11.0 with `EBADENGINE`, passed on 22.12.0. Not a source build or an introduced regression. |
| Isolated `npm install --ignore-scripts hyperframes@0.9.72`, CLI `--version` and `doctor` | PASS | Primary handoff — pinned CLI started under Node 26 on macOS and detected required local tools. No render. |
| Search/inventory (`rg`, then `grep`/reads) | FAIL, fallback PASS | Lanes 2/Wave 2 — `rg` unavailable in lane shell; this was a tool prerequisite, not a repository failure. |
| Project test/build/lint/typecheck | SKIPPED | Lane 2 — no checked-in runner or configuration; syntax/smoke checks reported above. |
| HTTPS auth/private checkout, Windows/Linux smoke, crash/swap fault injection, screenshot/render, cloud/provider/telemetry execution | SKIPPED | No safe assigned environment or outside static verification; disposable tests used local Git and never needed real accounts. |

Side-effect check — **tree unchanged by audit** except `.agents/Deep-Audit.md`. Pre-existing `pack/AGENTS.md` stays modified with the same two-line addition; concurrently added `.codegraph/`, root `AGENTS.md`, `FOLDER_MAP.md`, `FOLDER_MAP.json`, and `tools/folder_map.py` belong to the separately authorized user task. No other unexpected paths were reported. No commits and no edits to `Testing/`.

## Missing tests

- A dependency-free `node:test` integration suite using local fixture repos, isolated HOME/TMPDIR and throwaway projects. Cover explicit/implicit target, conflict refusal (user-edited skills, malformed guide, symlinks), non-UTF-8/unrelated file preservation, incomplete pack, cache corruption/repair, and idempotent install/upgrade.
- Deterministic interruption and overlapping cache refresh/install coverage: pause at each live rename and assert stale-lock recovery, consistent source generation, and preservation of existing content.
- A matrix of macOS, Linux, Windows with supported Node 22.x and 26.x; test paths with spaces and native arguments, Git/no-Git branches, line endings and file modes. Add an exact pinned workflow-CLI startup and short deterministic local render (no provider calls).
- Mock the direct TTS payer/limit/response paths and two-project manifest/resolve behavior. Confirm startup instructions never send telemetry by default if adopting opt-in.

## Dead code / unused assets

- No dead files confirmed after the bounded exact-name/reference pass.

## Suspicious (not confirmed dead)

- `pack/skills/media-use/scripts/resolve.mjs:9–35` advertises a plugin shim or monorepo CLI fallback. Exact `scripts/resolve.mjs` search in tracked pack and docs found no references and this distribution has neither `packages/cli` nor a plugin manifest. A dynamic or external consumer could still invoke it; no deletion recommendation.

## Plan / docs drift

- No plan/research or previous report at the audited baseline. Workspace `../AGENTS.md:4–12` matched the dependency-free syntax/smoke workflow; checks used disposable substitutes for `Testing/`.
- `README.md:107` overstates identity/location verification: `install.mjs:170–205,278–297,399–403` looks up one home-based path and checks an unsigned content receipt, which stores no user/path identity. It detects mismatch and a missing bootstrap, not publisher authenticity or a cryptographically bound location. Correct that wording. For production releases add an immutable source ref and an independently verifiable release manifest (launcher and pack version/digest); record resolved provenance in the receipt. Avoid equating a checksum stored alongside data with a signature.
- Recovery, update instructions and runtime drift are tracked in DA-005, DA-011 and DA-017. The installed designer's notices are present; no external legal or licensing-compliance determination was made.

## Coverage ledger

- Read in full across lanes/orchestrator: `install.mjs`, `README.md`, `NOTICE.md`, `bootstrap/SKILL.md`, `pack/AGENTS.md`, workspace `../AGENTS.md`; verified the installed designer notices and read decisive sections of every retained finding.
- Sampled: all seven pack entrypoints for wiring; designer/CLI installation and lifecycle references; prioritized media-use/TTS and recording helpers listed in findings; three preset triplets (Blue Professional, Code Editorial, Editorial Forest); four sibling showcases for the same fixed grid. All tracked JS/Python syntax checked, not all behavior reviewed.
- Not reviewed: most other frame/caption rendering behavior, complete directive/reference link coverage, non-TTS provider internals, external upstream source for cache or telemetry operations, full upstream diff, deployed platform behavior, actual render, private GitHub authentication, and all user-excluded mapper files and `Testing/`.
- Candidate dropped: generic pass-through of Git diagnostics was confirmed as a code path, but no secret emission or vulnerable supported helper configuration was established; treat sanitizing debug details as defense-in-depth, not a verified leak.

## Unresolved gaps

- Wave 2 did not confirm what released CLI versions emit when signed in/out, whether opt-outs suppress emission, or whether the CLI has a supported option that disables both global cache reads and writes. The report limits findings to shipped instructions and treats actual behavior as unknown.
- Transaction interruption/cache generation behavior is verified by code trace, not fault injection. Native Windows/Linux and real render pipeline remain unverified. These gaps lower confidence, not the mechanical verdict.

## Assumptions and open questions

- Treat the documented seven skills as the intended required set and the user’s existing guide/skills as authoritative outside the managed footprint.
- Consider native Windows and Linux intended by the docs, not declared tested; the only observed full install host was Darwin arm64. Node 22 checks were help/dependency resolution only.
- Confirm whether provider-specific accounts are meant to be exempt from a HyperFrames credit cap. Until explicit policy and docs agree, do not silently make an unpriced call under a declared limit.

## Action plan

1. [ ] Require affirmative own-key provider selection and enforce the selected project's cap before direct remote TTS (DA-015/016; S/M, needs decision/tests first). Verify with mocks and no credits.
2. [ ] Add isolated smoke/regression CI; define immutable cache snapshots and journal/recovery before unattended upgrades (DA-001/002; M each, needs tests first).
3. [ ] Close current recipient hazards: require a complete pack, provide non-destructive cache recovery, validate timers and preserve guide bytes (DA-004–007; S each, see fix confidence above).
4. [ ] Retain Node; standardize one wrapper/update policy and publish the supported installer/CLI prerequisites, tested release pin and provenance (DA-011/017; M/S, needs tests first/decision). Verify target platforms.
5. [ ] Decide default external-send/cache policy, tighten provider response handling/metadata, and apply the scoped accessibility/operability changes (DA-003, DA-008–010, DA-012–014, DA-018–021).

## What would change the verdict

Repair the four High findings and pass the associated mocked provider and deterministic installer-failure tests. The remaining Medium/Low findings would then support **READY** under the mechanical rule, provided no Blocker or introduced build/test/typecheck failure is discovered. Full native Windows/Linux and local render checks would raise confidence independently.

## Machine-readable summary

```json
{
  "status": "COMPLETE",
  "verdict": "READY WITH FIXES",
  "design_readiness": "CONCERNS",
  "confidence": "Medium",
  "scope_mode": "Whole-repo audit",
  "execution": "multi-lane",
  "lanes": {"wave1": 3, "wave2": 1, "model_override": "openai/gpt-6.2-sol#low"},
  "counts": {"blocker": 0, "high": 4, "medium": 13, "low": 4, "nitpick": 0},
  "checks": {"test": "SKIPPED", "lint": "SKIPPED", "typecheck": "SKIPPED", "build": "SKIPPED", "syntax": "PASS", "cached_install_smoke": "PASS"},
  "tree_unchanged_by_audit": true,
  "unverified_areas": ["transaction fault injection", "native Windows and Linux installs", "private GitHub authentication", "actual render/visual and provider behavior", "CLI cache/telemetry controls"]
}
```
