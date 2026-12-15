# SuperReels backlog

The installer adds eight skills and a managed `AGENTS.md` block to an OpenCode project. The eighth, `motion-designer`, supplies per-shot curves, timing, and motion devices; it is bundled, documented, and tested like the other seven. The installed workflow uses the separate HyperFrames CLI to make films. Keep `install.mjs` on Node.js with no npm dependencies; test and document the installer and CLI requirements separately.

Work top to bottom. Treat the first section as the gate for unattended upgrades and routine use of paid narration. Audit IDs refer to the local [deep audit](../.agents/Deep-Audit.md), where available.

## 1. Protect project files and paid narration

- [x] **Implement installer regression tests.** Use built-in `node:test`, local Git fixture repositories, and isolated project, home, and temporary directories. Start with first and repeat installs, upgrades, conflict refusal for edited skills, unrelated file preservation, and an incomplete pack. Require no network, credentials, or live projects.
- [x] **~~Install from a single verified cache generation~~ (DA-001). Superseded by the simple cache decision in section 2.**
- [x] **Make interrupted upgrades recoverable** (DA-002). Record the planned changes and backup paths before the first live write. Test interruption during both project and bootstrap upgrades. The next run should be able to finish or roll back without losing an existing skill or guide.
- [x] **Require explicit selection of a paid provider using the user’s own key** (DA-015). If the selected route is unavailable, explain why instead of switching payer or data destination. Use provider mocks to prove an available key alone never triggers a request.
- [x] **Enforce the selected project’s spending cap before direct TTS calls** (DA-016). Pass the project through all provider paths. Decide and document how to handle providers whose costs cannot be measured against the cap. Test a zero-cap project launched from another working directory, with no billable calls.

## 2. Make installation and updates predictable

- [x] **Require a complete eight-skill bundle** (DA-004). Report missing IDs before writing anything.
- [x] **Add `motion-designer` to the bundled pack.** Ship `SKILL.md`, `LIBRARY.md`, and `motion-kit.js`; add its ID to the installer allowlist and the complete-bundle check; include it in tests, the managed `AGENTS.md` block where relevant, and the installed skill list.
- [x] **Protect unmanaged `AGENTS.md` text** (DA-007). Reject invalid UTF-8 before writing or preserve unmanaged spans byte-for-byte. Test existing UTF-8, BOM, CRLF, and non-UTF-8 guides.
- [ ] **Validate Git timeout configuration and generated launcher paths** (DA-006, DA-008). Report invalid timeout values directly. Verify the launcher works in paths with spaces and shell-significant characters on the supported shells.
  - [x] Validate the Git timeout before cloning and verify the generated offline launcher on macOS with `sh`, `bash`, `zsh`, and `dash`.
  - [x] Run the generated launcher on Linux: Debian Bookworm ARM64 in Docker Desktop, Node 22.24.0, with `/bin/sh`, Bash, and structured argv. Each route installed all eight skills and the guide with the container network disabled.
  - [ ] Run the generated launcher with native Windows CMD and structured argv when the Windows machine is available. Deferred for this round.
- [x] **Define what install receipts cover** (DA-003). Keep version 1: the receipt covers regular-file paths and contents; permission bits and empty-directory-only changes do not count.
- [x] **Define staging and backup retention** (DA-012). Document the separate source, staging, and recovery paths and when each can be moved to Trash after success, failure, or a no-op.

### Option 2: SuperReels installer skill and offline cache

- [x] **Install the launcher skill for the selected harness and populate its cache.** Option 2 and `--mode bootstrap` support OpenCode and Codex under `~/.agents/skills/`, and Claude Code under its native skills directory. The fixed `~/.agents/SuperReels` cache stores the eight skills and guide. First-time setup prefers the bundled pack and can fall back to a verified legacy cache while preserving `install-hyperframes-skills`. Options 1 and 3 leave the cache alone.
- [x] **Resolve the project and apply the home-directory check first.** Show the canonical project path, pass it explicitly, and require confirmation when it is the user's home, including aliases. Ordinary projects inside home need no second confirmation.
- [x] **Check the cached pack version online on every invocation, without updating automatically.** Record the source revision or bundled release and content digest. Compare with upstream `HEAD` in a read-only Git check capped at five seconds. Show differing versions before asking for refresh approval. If the check fails or the user declines, install from the verified cache.
- [x] **Document the commands and preserve the last usable cache.** The installed launcher documents resolution, check, refresh, and install. Refresh verifies the approved revision and stages a complete replacement before switching the cache pointer. Cache metadata stays separate from project receipts, and a missing or invalid cache cannot install a partial pack.
- [x] **Test the installer-skill workflow with isolated homes and local Git fixtures.** Cover shared and native destinations, home confirmation and alias routing, current and mismatched revisions, approval and refusal, offline and timed-out checks, failed refresh, interrupted initial setup, and options 1 and 3 leaving the cache alone. Verify the interactive harness picker on macOS and Linux, and all eight skills and the guide in a network-disabled Linux run from the npm archive. OpenCode v2.5.1 activated `install-superreels` in a fresh project with no local skills. Native Windows verification is tracked above.

### Option 3: Global multi-harness skill installer

- [x] **Route option 3 “Install skills globally (not recommended)” and `--mode global` to the same selection flow.** Both open the harness picker and use only the bundled pack. Options 1 and 2 retain their existing behavior.

  Show the warning on option 3 in the initial menu, above the choice prompt, so it is visible before the user selects an option:

  ```text
  1) Install in the current project
  2) Install the SuperReels installer skill and offline cache
  3) Install skills globally (not recommended)
  Choose 1, 2, or 3:
  ```

  Explain that global installation adds both the skills and their selection guidance across projects, where they may conflict with the user's existing skills or instructions. This is the reason for the warning.

- [x] **Add a static harness registry and deduplicate destinations.** The packaged `harnesses.mjs` module lists OpenCode V2, Codex CLI, Pi, Claude Code, and Antigravity App 2.0 using documented user-global paths and overrides. The installer records which harnesses share each resolved destination and writes it once. The wider roster below is still a list of candidates, not a support claim; older harness versions are not claimed where no minimum is documented.

  | Candidate harness IDs | Proposed user-global destination |
  | --- | --- |
  | `codex`, `opencode`, `pi`, `gemini-cli`, `cursor` (local), `cline`, `roo-code`, `goose`, `zed`, `kiro`, `amp`, `augment`, `copilot` | `~/.agents/skills/`, for each harness confirmed to read it globally |
  | `claude-code` | `~/.claude/skills/`, or `skills/` under `CLAUDE_CONFIG_DIR` |
  | `antigravity` | `~/.gemini/config/skills/` for the desktop app; verify separately from Gemini CLI |
  | `windsurf`, `trae`, `qwen-code` | `~/.codeium/windsurf/skills/`, `~/.trae/skills/`, `~/.qwen/skills/`, respectively |
  | `continue` | `~/.continue/skills/`, or `skills/` under `CONTINUE_HOME` if supported |
  | `openclaw`, `hermes` | `~/.openclaw/skills/`, `~/.hermes/skills/`, respectively |

- [x] **Build a searchable terminal multi-select.** Filter by name or ID, navigate with arrows, toggle with Space, and confirm with Enter. Selections persist across filters. Empty submission stays in the picker; Esc and Ctrl+C cancel without writing. The picker restores the terminal state and rejects noninteractive runs.
- [x] **Install the managed HyperFrames guidance globally.** Append or refresh one managed block at each resolved global guidance file, preserving unrelated instructions. Deduplicate guidance files independently of skills directories and leave project guides alone.
- [x] **Copy the complete pack safely and report the actual results.** Validate all eight skill IDs and descriptions, preflight all destinations, and stage each group with receipts and recovery. Refuse unmanaged or edited skills, symlinks, conflicts, and invalid guide text. Leave unrelated skills and both caches untouched, and report completed and unchanged destinations.
- [x] **Verify global installer writes with isolated homes and the packaged CLI.** Tests cover filtering, cancellation, non-TTY use, invalid home and pack inputs, deduplication, reruns, conflicts, and interrupted recovery. In a packaged macOS terminal run, OpenCode, Codex, and Pi shared one skills directory; Claude Code and Antigravity used their native directories. All five guides contained one managed block and neither cache changed. The Node 22/26 [matrix](RELEASE-VERIFICATION.md) rechecked the packaged project and offline cache flows.
- [ ] **Verify global discovery and film routing inside each harness.** OpenCode V2 resolved the isolated global config and accepted explicit activation of both global HyperFrames skills from a fresh project without a model call. The other four harnesses have documented paths and filesystem coverage; verify live discovery there and automatic film routing in all five. Native Windows testing stays deferred.

## 3. Pin and verify the workflow

- [x] **Pin a tested HyperFrames CLI release and use one launcher/update convention** (DA-011, DA-017). The launcher defaults to `hyperframes@0.9.72`, the designer prefers installed bundled siblings, and the installer owns bundle updates. An offline regression test covers the exact pin, explicit overrides, and the minimum-version guard.
- [x] **Record the macOS and Linux platform and runtime matrix.** The packaged installer passed on both ARM64 platforms under Node 22.x and 26.x, including cached installs without Git, native shells, structured arguments, and paths with spaces. A separate install from the private GitHub repository passed. [Release verification](RELEASE-VERIFICATION.md) records the matrix and Node 22 end-of-support plan. Native Windows remains deferred.
- [x] **Add a short deterministic render smoke test.** DeepSeek V4.1 Flash 1214 followed the installed skills and rendered a five-second fixture twice with HyperFrames `0.9.72` on macOS, without using a generation provider. The two MP4s and all decoded frame hashes matched. The exact [fixture source](test/fixtures/hyperframes-zero-drift/) and [replay instructions](RELEASE-VERIFICATION.md) are kept with the checkout.
- [x] **Record provenance for the tested renderer and installer archive.** Record the resolved HyperFrames commit, exact npm version, and package digests, along with the local SuperReels test archive digest. The README describes install receipts as local integrity checks. An immutable SuperReels release revision is part of the deferred publication step.

## 4. Check external behavior and polish the shipped workflow

- [ ] **Decide defaults for telemetry and media reuse across projects** (DA-018, DA-019). Verify what the supported upstream CLI actually sends and stores and whether its opt-outs work. Test with two isolated projects. Align bundled instructions with the chosen consent and project-only behavior.
- [ ] **Bound remote TTS and keep provenance current** (DA-020, DA-021). Add deadlines and response-size limits, test stalled and oversized responses with mocks, and update recorded provider metadata when audio is replaced.
- [ ] **Make detached render waits bounded** (DA-014). Check both process exit and elapsed time. Surface the exit status and useful log output when rendering fails.
- [ ] **Verify and fix showcase readability** (DA-009, DA-010, DA-013). Check the affected typography grids on narrow screens and at browser zoom. Check caption and cover contrast in an exported sample and keep the preview and copyable preset in sync.

## 5. Verify the workflow again after polish

- [ ] **Re-run release verification on the polished bundle.** From a clean project and isolated home, retest the packaged installer and update paths, then have the designated evaluation model follow the installed skills and produce the same provider-free render fixture. Compare routing, install and render results, artifacts, and the time and effort needed against the pre-polish baseline. Record the pinned versions and any remaining platform gaps before deciding whether to publish.

## 6. Consider publishing an npm package

- [ ] **Evaluate publishing `superreels` to npm, after user confirmation and further design review.** Recheck availability of the unscoped lowercase name before publishing; the product name is SuperReels. Settle supported Node versions and compatibility policy. Record the immutable SuperReels source commit and release package digest. From a fresh npm cache, run the packed `superreels` bin and verify it installs the same eight-skill bundle and managed project `AGENTS.md`. Do not treat a local installer receipt as publisher authentication, and do not publish without explicit user approval.
