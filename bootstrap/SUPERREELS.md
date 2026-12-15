---
name: install-superreels
description: Install the eight SuperReels skills and their managed AGENTS.md guide into the active project from the user's verified offline cache.
disable-model-invocation: true
---

# Install SuperReels in a project

Run this workflow only when the user explicitly invokes `install-superreels` or asks for this cached project installation. Use Node.js 22 or newer and the installed launcher below. The cache is at `~/.agents/SuperReels`.

## 1. Resolve the project and show the target

Use the active project root. If the user names a different project, use that directory; if the intended project is unclear, ask. For a shell tool, set its working directory to the project and run this command:

```sh
node -e "const launcher=Buffer.from(process.argv[1],'base64').toString('utf8'); process.argv.push('--project',process.cwd()); import(require('node:url').pathToFileURL(launcher).href)" -- {{INSTALLER_PATH_BASE64}} --mode resolve-project
```

Show the returned `project` path to the user before checking for updates or installing. If `isHome` is true, ask whether to install into the home directory itself; stop if they decline or have not answered. After explicit approval, add `--confirm-home` to the following check, refresh, and install commands. For any other directory, including a project inside home, the invocation is enough confirmation. Use the returned absolute project path as the working directory for all remaining shell commands.

If the tool takes an executable and argument array directly, use executable `node`, with this decoded JSON string as the first argument:

```json
{{INSTALLER_PATH_JSON}}
```

Follow it with the same `--mode`, `--project`, and other flags shown here. Pass the project path as one argument; after resolution, use the returned absolute path. Do not paste the decoded launcher path or project path into a shell command.

## 2. Check for an update

Run this read-only check once per invocation:

```sh
node -e "const launcher=Buffer.from(process.argv[1],'base64').toString('utf8'); process.argv.push('--project',process.cwd()); import(require('node:url').pathToFileURL(launcher).href)" -- {{INSTALLER_PATH_BASE64}} --mode cache-check
```

- **`current`:** Install from the cache.
- **`different`:** Show `cached` and `upstream`, including the bundled release if reported. `cached: null` means there is no verified copy. Ask whether to refresh to the reported upstream revision. If declined, keep the current cache and use it if verified; otherwise report that there is no usable cache.
- **`unavailable`:** Use the verified cache if available and mention that updates could not be checked. If `cached` is null, report the blocker.

## 3. Refresh only after approval

Replace `REVISION` below with the exact approved `upstream` value, confirmed to be 40 or 64 lowercase hexadecimal characters. Never substitute other text into a shell command.

```sh
node -e "const launcher=Buffer.from(process.argv[1],'base64').toString('utf8'); process.argv.push('--project',process.cwd()); import(require('node:url').pathToFileURL(launcher).href)" -- {{INSTALLER_PATH_BASE64}} --mode cache-refresh --revision REVISION
```

If the refresh fails, explain why and try installing from the last verified cache. If that cache is unavailable, stop and report the blocker. Get new approval before refreshing to a different revision.

## 4. Install from the verified cache

```sh
node -e "const launcher=Buffer.from(process.argv[1],'base64').toString('utf8'); process.argv.push('--project',process.cwd()); import(require('node:url').pathToFileURL(launcher).href)" -- {{INSTALLER_PATH_BASE64}} --mode cache-install
```

This command needs no network. Report the installed project path and whether updates could be checked or any approved refresh failed. If the installer refuses to overwrite user-managed files or reports pending recovery, surface the error and follow its recovery guidance before retrying.
