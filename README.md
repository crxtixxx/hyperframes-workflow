# SuperReels

SuperReels installs a filmmaking workflow for OpenCode powered by HyperFrames: eight skills — a local designer and motion designer plus six upstream skills pinned to v0.9.72. The exact source, license, and exclusion details are in [NOTICE.md](NOTICE.md) and [LICENSE](LICENSE). The pinned CLI release, its runtime floor, and the release verification evidence are recorded in [RELEASE-VERIFICATION.md](RELEASE-VERIFICATION.md).

## npm installation (planned)

Once SuperReels is published, run this from the project where you want the skills:

```sh
npx superreels
```

Fetching the package from npm requires network access unless it is already cached. The installer uses the skill pack shipped in the package, so the installation itself needs no Git or network access. It writes the eight skills under `.opencode/skills/` and merges a managed block into the project's `AGENTS.md`, leaving any existing content in place. Running it again is a no-op. Until publication, use the checkout instructions below.

## Requirements

- **Installer:** Node.js 22 or newer.
- **Pinned workflow runtime:** the pinned HyperFrames CLI (`hyperframes@0.9.72`) requires Node.js 22.12 or newer, plus Chrome and FFmpeg for rendering. SuperReels bundles the skills and their launcher, not the upstream CLI binary: the bundled launcher resolves and downloads that separate pinned version through `npx` on demand, which needs network access unless it is already cached. The installer does not install these. A newer HyperFrames CLI chosen above the floor can raise the Node requirement; the pinned release and what was verified are in [RELEASE-VERIFICATION.md](RELEASE-VERIFICATION.md).
- The `npx` install needs no Git and no repository access: the skill pack ships inside the package.
- Git and private repository access are needed to obtain a checkout or fetch from that repository. Installing from a complete checkout's bundled pack needs neither.

## Get the installer

Use GitHub CLI (recommended for a private repository):

```sh
gh auth login
gh auth setup-git
gh repo clone crxtixxx/hyperframes-workflow SuperReels
```

Or use Git over HTTPS:

```sh
git clone https://github.com/crxtixxx/hyperframes-workflow.git SuperReels
```

If you already have HTTPS Git credentials with access to the repository, you can skip GitHub CLI setup. The installer's online mode disables Git terminal and askpass prompts (`GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=Never`, cleared `GIT_ASKPASS`/`SSH_ASKPASS`), so set up authentication before choosing an online install with a plain, non-interactive credential helper. Credential helpers or URL rewrites you configure yourself may still perform their own authentication or prompting outside the installer's control. Do not put access tokens in clone URLs.

The commands below assume the clone is next to your project, in a directory named `SuperReels`. Change the paths if you cloned elsewhere. Quote paths that contain spaces.

Relative paths are resolved against your current working directory, so run commands from a directory where those relative paths make sense. For the shortest, least surprising flow, `cd` into the project you want to install into and point at the installer by relative path:

```sh
cd "/path/to/my-film-project"
node "../SuperReels/install.mjs" --mode local
```

```powershell
cd "C:\path\to\my-film-project"
node "..\SuperReels\install.mjs" --mode local
```

Without `--project`, the destination is the current working directory. You can also stay anywhere and pass `--project` explicitly (the examples below); `--project` must be an existing directory.

## Install in a project

From the parent directory containing both `SuperReels` and `my-film-project`, run:

```sh
node "./SuperReels/install.mjs" --mode local --project "./my-film-project"
```

The project directory must already exist. If `--project` is omitted, the current working directory is the destination. A local install uses the bundled pack when present (including the npm/`npx` case), so it needs no Git. For repeat offline installs through your agent, use the [installer skill](#install-the-installer-skill-and-offline-cache).

To explicitly fetch the latest installer source from the configured repository:

```sh
node "./SuperReels/install.mjs" --mode local --project "./my-film-project" --source online
```

Online mode clones this project's repository, which is private: it works only for people with access. The bundled pack and a verified installer-skill cache both work offline.

Git-backed installs use `HYPERFRAMES_GIT_TIMEOUT_MS` (milliseconds) to control when the installer stops the Git process it starts. Unset, the clone deadline is 180000 (3 minutes). A set value must be an ASCII decimal integer from 1 to 2147483647; other values are rejected before creating a clone root or starting Git. Bundled and offline project installs ignore this setting. The installer-skill setup and refresh report a timeout at the deadline; the read-only version check is capped at five seconds. Direct project installs and legacy bootstrap report the timeout once Git's output streams close, which helper processes can delay.

You can override the source repository with a URL or Git source:

```sh
node "./SuperReels/install.mjs" --mode local --project "./my-film-project" --repo "https://github.com/crxtixxx/hyperframes-workflow.git"
```

On macOS/Linux, a bundled install using absolute paths looks like this:

```sh
node "/path/to/SuperReels/install.mjs" --mode local --project "/path/to/my-film-project"
```

In PowerShell:

```powershell
node ".\SuperReels\install.mjs" --mode local --project ".\my-film-project"
```

## Interactive menu and other modes

For a guided menu, run the installer without arguments in a terminal:

```sh
node "./SuperReels/install.mjs"
```

The menu offers:

1. **Install in the current project.** The menu shows the current directory before you choose. This uses the bundled pack when available.
2. **Install the SuperReels installer skill and offline cache.** Choose the harness that should discover the launcher.
3. **Install skills globally (not recommended).** Installs the eight bundled skills and the managed guidance block into the *user-global* locations of the harnesses you pick, so they apply across projects. This is the same flow as `--mode global`. The menu warns before you can choose it.

Bare `--mode local` (and any local install without `--project`) also defaults to the current working directory, so `cd` into the project first or pass `--project`.

## Install the installer skill and offline cache

Choose option 2 or run `--mode bootstrap` to open the harness picker. For noninteractive setup, pass `--harness`:

```sh
node "./SuperReels/install.mjs" --mode bootstrap --harness opencode
```

| Harness | Launcher directory |
| --- | --- |
| [OpenCode](https://opencode.ai/docs/skills/) (`opencode`) and [Codex](https://developers.openai.com/codex/build-skills#where-codex-loads-local-skills) (`codex`) | `~/.agents/skills/install-superreels/` |
| [Claude Code](https://code.claude.com/docs/en/skills#where-skills-live) (`claude-code`) | `~/.claude/skills/install-superreels/`, or `skills/install-superreels/` under an absolute `CLAUDE_CONFIG_DIR` |

Open the target project and invoke `@install-superreels` in OpenCode, `$install-superreels` in Codex, or `/install-superreels` in Claude Code. The skill shows the resolved target and asks for approval if it is your home directory. It makes a read-only Git version check with a five-second deadline and asks before refreshing the cache. Declining a refresh, a failed refresh, or an offline check still allows installation from the last verified copy. The exact launcher commands are in the installed `SKILL.md`.

The shared cache lives at `~/.agents/SuperReels` regardless of the harness. A clone can record its Git revision; a bundled or migrated pack with no known revision uses a content digest. An update check may therefore offer the upstream revision on the first invocation even when the eight skills already match. You can set the initial source and update upstream with `--repo`; a relative local repository path is resolved at setup. Setting up another harness reuses the existing verified cache. Each project install still writes the OpenCode-format workflow under `.opencode/skills/` and manages `AGENTS.md`.

### Upgrade from the legacy launcher

If you previously installed `install-hyperframes-skills` under `~/Desktop/Hyperframes Video/Global-dir-test/.opencode/skills/`, Option 2 leaves its launcher and cache in place. First-time setup prefers the bundled pack when available and can fall back to the verified legacy cache when it is absent. `--mode local --source cache` still addresses that legacy cache. Use `--mode legacy-bootstrap` only to repair or recreate the old layout.

Available command-line modes:

```text
--mode local [--project <existing dir>] [--source bundled|online|cache] [--repo <url or Git source>]
--mode bootstrap [--harness opencode|codex|claude-code] [--repo <url or Git source>]
--mode legacy-bootstrap [--repo <url or Git source>]
--mode global
--help
```

Noninteractive use prints a summary and returns an exit status suitable for scripts. `--mode global` selects harnesses interactively; without a terminal it reports the requirement and writes nothing.

## Install skills globally

Menu option 3 and `--mode global` share one flow: choose harnesses, then install the eight bundled skills and the managed guidance block into each one's *user-global* locations, so they apply across every project instead of a single one.

```sh
node "./SuperReels/install.mjs" --mode global
```

This mode uses only the pack bundled beside `install.mjs`. It never clones Git, uses the network, or reads or writes the SuperReels cache or the legacy installer tree, and it refuses a destination that falls inside either cache.

The menu warns before you choose it, because global skills and guidance apply everywhere and can conflict with skills or instructions you already have. Choosing option 3, or running `--mode global`, opens the same searchable terminal picker. Type to filter by harness name or ID, Up/Down to move the highlight, Space to toggle a harness, Backspace to edit the filter, and Enter to confirm; Esc or Ctrl+C cancels. The picker prints each harness's resolved skills and guide paths as you select, and requires an interactive terminal — with no TTY it refuses and writes nothing. A cancel writes nothing.

The picker lists the harnesses whose user-global discovery is documented:

| Harness | Global skills | Global guidance |
| --- | --- | --- |
| [OpenCode](https://opencode.ai/docs/rules) V2 (`opencode`) | `~/.agents/skills/` | `~/.config/opencode/AGENTS.md`, or `opencode/AGENTS.md` under an absolute `XDG_CONFIG_HOME` |
| [Codex CLI](https://developers.openai.com/codex/guides/agents-md) (`codex`) | `~/.agents/skills/` | `$CODEX_HOME/AGENTS.md` (default `~/.codex/AGENTS.md`); the non-empty `AGENTS.override.md` when one is present |
| Pi (`pi`) | `~/.agents/skills/` | the first existing of `AGENTS.override.md`, `AGENTS.md`, `AGENTS.MD`, `CLAUDE.md`, `CLAUDE.MD` in `$PI_CODING_AGENT_DIR` (default `~/.pi/agent`) |
| [Claude Code](https://code.claude.com/docs/en/claude-directory) (`claude-code`) | `~/.claude/skills/` | `~/.claude/CLAUDE.md`, or both under an absolute `CLAUDE_CONFIG_DIR` |
| [Antigravity](https://antigravity.google/docs/customization-discovery) (`antigravity`) | `~/.gemini/config/skills/` | `~/.gemini/AGENTS.md` |

OpenCode, Codex, and Pi read the same `~/.agents/skills/` directory, so selecting them installs that skills destination once; any destination shared by more than one selection is handled a single time. A harness whose skills and guide live in different places (Antigravity) is still handled as separate destinations.

Before changing anything, the installer prints every resolved destination and marks the groups that are already up to date. When it finishes, or if a later group fails, it names the groups it completed so a rerun is easy to read. It never prunes: only the eight fixed skill IDs are added or refreshed under a selected skills directory, and the managed block is appended to or refreshed inside the guide, leaving your own content in place. It refuses, without writing, a skill directory it does not own or that no longer matches its receipt, a symlinked path, and a guide that is not valid UTF-8. If a run stops partway, rerun the same command: the installer rolls back the unfinished group before retrying and keeps recoverable staging and backups for the groups it changed. Running it again when every selected destination already matches reports that they are up to date and writes nothing.

If another installer owns a conflicting skill, remove it through that installer or back up and move the reported directory outside all skill search paths before retrying. To keep existing global skills in place, install directly into the project with Option 1 or invoke the installer skill set up by Option 2. If Option 2 and Option 3 share `~/.agents` and an interrupted run blocks the other mode, rerun the mode that created the journal before switching: `--mode bootstrap` for the installer skill or `--mode global` for the global pack.

For example, running the command above on a machine where OpenCode, Codex, and Pi are the selection writes the eight skills under `~/.agents/skills/` once and refreshes the managed block in each of their guides. It leaves your other global skills, other configuration, and the SuperReels installer cache and legacy installer tree untouched.

## What gets installed

A local install places skills under `<project>/.opencode/skills/` and manages a block in the project's `AGENTS.md`. This release ships a fixed set of eight skill IDs; the installer only adds or refreshes those IDs and never prunes or deletes other skills, so anything you or another source put under `.opencode/skills/` stays in scope. Rendering needs the pinned HyperFrames CLI (Node.js 22.12 or newer at run time), which the bundled launcher resolves and downloads as a separate `npx`-managed version, plus its local browser and FFmpeg dependencies. Provider sign-ins are needed only for the routes that use them. The installer does not set up these dependencies. “Offline” describes installing from the bundled pack or the saved source cache, not every step of authoring or rendering a film.

The installer avoids overwriting conflicting content. It stops if it encounters a conflicting third-party or user-modified skill with the same ID, an existing `CLAUDE.md` without `AGENTS.md`, or symlink paths. Resolve the conflict yourself and retry; back up your project first. Existing `AGENTS.md` content is preserved, with the installer's managed block merged into it.

Each installed skill, legacy bootstrap root, and SuperReels cache generation carries a version-1 `.hyperframes-install.json` receipt. Its SHA-256 digest covers the relative paths and contents of the regular files in that tree, so added, changed, renamed, and missing regular files are detected. The root receipt file itself and the ignored names `.DS_Store`, `Thumbs.db`, and `desktop.ini` are excluded from the digest. Permission or executable bits, file timestamps, and changes to empty directories alone do not count toward it. The installer still copies POSIX regular-file permissions and empty directories whenever it stages a replacement, so a permission-only or empty-directory-only change does not trigger a refresh, and local metadata edits may be replaced during a later content upgrade. Existing version-1 receipts continue to work unchanged. A receipt is a local integrity and ownership check: it shows that a tree still matches what the installer recorded, but does not authenticate the publisher.

If a project or launcher upgrade stops partway through, wait for the previous installer to stop and rerun the same command with the same project or home and source options. The installer records the planned changes before replacing live files and rolls back an unfinished transaction before retrying. To reinstall `install-superreels`, run option 2 or `--mode bootstrap` from a complete SuperReels checkout or npm distribution. Use `--mode legacy-bootstrap` for the older launcher.

If recovery stops because files were edited or the journal or lock is damaged, keep the reported paths for inspection. A staged or recovered guide may be hard-linked to the live `AGENTS.md`; make a separate copy before editing any recovery artifact. For a known-stale lock left by an older installer, archive the lock only after confirming the old installer is stopped; keep its staging and backups.

### Temporary and retained recovery files

The installer does not remove these files automatically. The notes below describe what is safe to move to the Trash by hand, and only after the stated conditions hold.

- **Source temp copies.** Online and `--repo` installs use `hyperframes-install-*`, cache refresh uses `hyperframes-refresh-*`, and cache snapshots use `superreels-cache-*` or `hyperframes-cache-*` in the process temp directory. These are source inputs. Once the installer and any Git helpers it started are stopped, a source temp root can be moved to the Trash.
- **Transaction staging.** A project write stages under the target `.opencode` in `.hyperframes-stage-*`. Launcher transactions stage in `.hyperframes-bootstrap-stage-*` beside the harness's `skills/` directory. Global pack transactions stage in `.hyperframes-global-stage-*` beside the destination `skills/` directory or guide file.
- **Transaction backups.** Replaced or displaced files are kept in `.hyperframes-backup-*` (project), `.hyperframes-bootstrap-backup-*` (launcher), or `.hyperframes-global-backup-*` (global pack).
- **SuperReels cache generations.** An approved refresh stages and verifies a complete replacement before switching `current.json`; the prior generation is retained. Keep `current.json` and its referenced generation in place.
- **Journal and lock.** The live journal is `.hyperframes-install-transaction.json` and the lock is `.hyperframes-install.lock`; retired lock candidates and archives live under `.hyperframes-install-recovery`.

After a successful install or a confirmed rollback, once no installer is running and no active journal or lock remains, retired staging directories and lock archives can be moved to the Trash. Keep recovery backups for as long as you may need the prior files or a diagnosis: committed and rolled-back transaction records live there, and a failed recovery or a conflict artifact can hold the only copy of your edits.

A true no-op install creates no new transaction stage or backup, but it may still read through a temp clone or snapshot and may create a lock archive or candidate, and an earlier interrupted install is recovered before the no-op check. Before recovery, or if a rollback fails, leave the stage, backup, lock, and journal in place and rerun the same command; the legacy lock and manual-recovery guidance above still applies. The hard-link caution above also still applies: copy a staged or recovered guide before editing it.

## Help

```sh
node "./SuperReels/install.mjs" --help
```
