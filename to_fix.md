# HyperFrames workflow backlog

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
- [ ] **Keep the cache simple and skill-only.** Store the downloaded pack at `~/Hyperframes-skill-cache`. Validate only that the expected file count and relative file names match; do not verify digests, receipts, locks, or immutable generations. Use the cache only for installer option 3; options 1 and 2 always clone the latest public GitHub source and never read it. After every successful online project install (option 1 or `--mode local --source online`), check the cache: leave it untouched when valid, otherwise replace it with the freshly fetched pack. Ensure a cache-source install uses the cache whether launched from the installed skill or a checkout. Replace the DA-001/DA-005-based cache safety work with this design and remove tests that only exercised the old bootstrap-receipt/overlapping-refresh model.
- [x] **Protect unmanaged `AGENTS.md` text** (DA-007). Reject invalid UTF-8 before writing or preserve unmanaged spans byte-for-byte. Test existing UTF-8, BOM, CRLF, and non-UTF-8 guides.
- [ ] **Validate Git timeout configuration and generated launcher paths** (DA-006, DA-008). Report invalid timeout values directly. Verify the launcher works in paths with spaces and shell-significant characters on the supported shells.
- [ ] **Define what install receipts cover** (DA-003). Decide whether changes to executable bits and empty directories count. If the receipt format changes, handle existing receipts explicitly and test upgrades on Windows and POSIX systems.
- [ ] **Define staging and backup retention** (DA-012). Separate throwaway clone and staging files from recovery backups, and document what can be cleaned up after success, failure, or a no-op.

## 3. Pin and verify the workflow

- [ ] **Pin a tested HyperFrames CLI release and use one launcher/update convention** (DA-011, DA-017). Make the designer prefer its bundled sibling skills. Align the README, launcher, and skill update guidance so the pack installer owns upgrades to this bundle.
- [ ] **Publish a tested platform and runtime matrix.** Run installer smoke tests on macOS, Linux, and native Windows before claiming support. Test Node 22.x and 26.x, then document the Node 22 end-of-support plan. Cover online Git, cached install without Git, native shell arguments, and paths with spaces. Verify private GitHub access separately from local fixture tests.
- [ ] **Add a short deterministic render smoke test.** Use the exact supported CLI release to preview or render a local fixture with Chrome and FFmpeg and no providers. The audit verified installer flows on macOS and CLI startup on Node 26; it did not verify a render. CLI `0.9.72` dependency resolution failed on Node `22.11` and passed on `22.12`.
- [ ] **Make release provenance reproducible.** Use an immutable release ref for supported distributions and record the resolved revision and digests. Correct the README so it describes a local receipt as an integrity check, without implying that it authenticates the publisher or binds a cache to a user.

## 4. Check external behavior and polish the shipped workflow

- [ ] **Decide defaults for telemetry and media reuse across projects** (DA-018, DA-019). Verify what the supported upstream CLI actually sends and stores and whether its opt-outs work. Test with two isolated projects. Align bundled instructions with the chosen consent and project-only behavior.
- [ ] **Bound remote TTS and keep provenance current** (DA-020, DA-021). Add deadlines and response-size limits, test stalled and oversized responses with mocks, and update recorded provider metadata when audio is replaced.
- [ ] **Make detached render waits bounded** (DA-014). Check both process exit and elapsed time. Surface the exit status and useful log output when rendering fails.
- [ ] **Verify and fix showcase readability** (DA-009, DA-010, DA-013). Check the affected typography grids on narrow screens and at browser zoom. Check caption and cover contrast in an exported sample and keep the preview and copyable preset in sync.

## 5. Consider publishing an npm package

- [ ] **Evaluate publishing to npm for `npx` installation, after user confirmation and further design review.** Choose a package name, distribution scope, supported Node versions, release-tag convention, package layout, and compatibility policy before publishing. Verify `npx` installation from a fresh cache with the same eight-skill bundle and managed `AGENTS.md` behavior. Do not treat an existing local installer receipt as publisher authentication, and do not publish without explicit user approval.
