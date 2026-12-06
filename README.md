# HyperFrames workflow installer

This private repository distributes a project-level OpenCode workflow: a local director and six upstream skill sources pinned to v0.9.72. The exact source, license, and exclusion details are in [NOTICE.md](NOTICE.md) and [LICENSE](LICENSE).

## Requirements

- Node.js 22 or newer.
- Git for online installs (not required when installing from the saved cache).
- Access to this private GitHub repository to clone it or fetch online sources. You can install with cached sources after obtaining the installer and cache.

## Get the installer

Use GitHub CLI (recommended for a private repository):

```sh
gh auth login
gh auth setup-git
gh repo clone crxtixxx/hyperframes-workflow
```

Or use Git over HTTPS:

```sh
git clone https://github.com/crxtixxx/hyperframes-workflow.git
```

If you already have HTTPS Git credentials with access to the repository, you can skip GitHub CLI setup. The installer's online mode disables Git terminal and askpass prompts (`GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=Never`, cleared `GIT_ASKPASS`/`SSH_ASKPASS`), so set up authentication before choosing an online install with a plain, non-interactive credential helper. Credential helpers or URL rewrites you configure yourself may still perform their own authentication or prompting outside the installer's control. Do not put access tokens in clone URLs.

The commands below assume the clone is next to your project, in a directory named `hyperframes-workflow`. Change the paths if you cloned elsewhere. Quote paths that contain spaces.

Relative paths are resolved against your current working directory, so run commands from a directory where those relative paths make sense. For the shortest, least surprising flow, `cd` into the project you want to install into and point at the installer by relative path:

```sh
cd "/path/to/my-film-project"
node "../hyperframes-workflow/install.mjs" --mode local
```

```powershell
cd "C:\path\to\my-film-project"
node "..\hyperframes-workflow\install.mjs" --mode local
```

Without `--project`, the destination is the current working directory. You can also stay anywhere and pass `--project` explicitly (the examples below); `--project` must be an existing directory.

## Install in a project

Run the installer from the clone, targeting the project where you want the workflow:

```sh
node "./hyperframes-workflow/install.mjs" --mode local --project "./my-film-project"
```

The project directory must already exist. If `--project` is omitted, the current working directory is the destination. Local installs use online sources by default. To use the saved cache instead, the cache must first be populated by a full bootstrap install (menu option 3 or `--mode bootstrap`) in the same home directory and same OS user:

```sh
node "./hyperframes-workflow/install.mjs" --mode local --project "./my-film-project" --source cache
```

To explicitly fetch the latest source available from the configured repository:

```sh
node "./hyperframes-workflow/install.mjs" --mode local --project "./my-film-project" --source online
```

You can override the source repository with a URL or Git source:

```sh
node "./hyperframes-workflow/install.mjs" --mode local --project "./my-film-project" --repo "https://github.com/crxtixxx/hyperframes-workflow.git"
```

On macOS/Linux, the equivalent example using absolute paths is:

```sh
node "/path/to/hyperframes-workflow/install.mjs" --mode local --project "/path/to/my-film-project" --source cache
```

In PowerShell:

```powershell
node ".\hyperframes-workflow\install.mjs" --mode local --project ".\my-film-project" --source cache
```

## Interactive menu and other modes

For a guided menu, run the installer without arguments in a terminal:

```sh
node "./hyperframes-workflow/install.mjs"
```

The menu offers:

1. Install the workflow in the current project. The menu prints the exact absolute destination for this option before you choose, and uses your current working directory as the destination.
2. Global placeholder — this option makes no writes.
3. Install the `install-hyperframes-skills` bootstrap skill and its source cache.

Bare `--mode local` (and any local install without `--project`) also defaults to the current working directory, so `cd` into the project first or pass `--project`.

The bootstrap mode can also be run directly:

```sh
node "./hyperframes-workflow/install.mjs" --mode bootstrap
```

The bootstrap installer places the skill and its cache at `~/Desktop/Hyperframes Video/Global-dir-test/.opencode/skills/install-hyperframes-skills/`. Its default behavior is to install from that cache. To fetch online sources for a project, explicitly request the online option when invoking the skill. To refresh the bootstrap's saved cache, run the installer again and choose menu option 3.

Cache installs require a complete bootstrap install that has been initialized in the **same home directory and same OS user account** (menu option 3 or `--mode bootstrap`). Cloning the repository alone, or copying only the `.cache` folder, is not enough: the installer resolves the cache path from your home directory, verifies the bootstrap's install record, and refuses to use a cache that is missing, modified, or belongs to a different location. If the cache is missing or invalid, the installer says so and tells you to rerun option 3; it never falls back to online automatically.

The bootstrap folder in this distribution is a test/example location, not automatically discovered as a global skill by OpenCode from arbitrary projects. If you want OpenCode to discover a skills directory outside its normal locations, you may add a `skills` entry to your own OpenCode configuration, for example:

```json
{
  "skills": ["~/Desktop/Hyperframes Video/Global-dir-test/.opencode/skills"]
}
```

Alternatively, run the launcher directly from the project you want to install into:

```sh
node "$HOME/Desktop/Hyperframes Video/Global-dir-test/.opencode/skills/install-hyperframes-skills/install.mjs" --mode local --source cache
```

For an explicit model prompt, use a fresh request such as:

> @install-hyperframes-skills Install the cached workflow in this project.

Available command-line modes:

```text
--mode local [--project <existing dir>] [--source online|cache] [--repo <url or Git source>]
--mode bootstrap [--repo <url or Git source>]
--mode global
--help
```

Noninteractive use prints a summary and returns an exit status suitable for scripts. `--mode global` is a placeholder and does not write anything.

## What gets installed

A local install places skills under `<project>/.opencode/skills/` and manages a block in the project's `AGENTS.md`. This release ships a fixed set of seven skill IDs; the installer only adds or refreshes those IDs and never prunes or deletes other skills, so anything you or another source put under `.opencode/skills/` stays in scope. Rendering needs the HyperFrames CLI and its local browser and FFmpeg dependencies. Provider sign-ins are needed only for the routes that use them. The installer does not set up these dependencies. “Offline” describes installing from the saved source cache, not every step of authoring or rendering a film.

The installer avoids overwriting conflicting content. It stops if it encounters a conflicting third-party or user-modified skill with the same ID, an existing `CLAUDE.md` without `AGENTS.md`, or symlink paths. Resolve the conflict yourself and retry; back up your project first. Existing `AGENTS.md` content is preserved, with the installer's managed block merged into it.

If installation stops partway through an upgrade, wait for the previous installer to stop and rerun the same command with the same project or home and source options. The installer records the planned changes before replacing live files and rolls back an unfinished transaction before retrying. If the bootstrap launcher is missing, use the checkout's installer with `--mode bootstrap` (or menu option 3). Bootstrap can fetch sources after recovery: pass `--repo <local repo>` for an offline run or get approval to fetch online.

If recovery stops because files were edited or the journal or lock is damaged, keep the reported paths for inspection. A staged or recovered guide may be hard-linked to the live `AGENTS.md`; make a separate copy before editing any recovery artifact. For a known-stale lock left by an older installer, archive the lock only after confirming the old installer is stopped; keep its staging and backups.

## Help

```sh
node "./hyperframes-workflow/install.mjs" --help
```
