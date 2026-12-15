---
name: install-hyperframes-skills
description: Install or refresh the SuperReels skills in the current project from this bootstrap's local cache.
metadata:
  opencode/autoinvoke: false
---

# Install SuperReels

When asked to install or refresh SuperReels, use this bootstrap's bundled cache
by default. The stock shell tool is the primary route.

## Run the cached install from the shell

1. Resolve the active project path from the current OpenCode
   project/workspace context, not from this bootstrap's installation
   directory.
2. Set the shell tool's working directory to that resolved project path, using
   the tool's own `workdir`/`cwd` parameter rather than a `cd` command.
3. Run exactly this single command. It contains neither path literally:

```sh
node -e "const launcher=Buffer.from(process.argv[1],'base64').toString('utf8'); process.argv.push('--project',process.cwd()); import(require('node:url').pathToFileURL(launcher).href)" -- {{INSTALLER_PATH_BASE64}} --mode local --source cache
```

The base64 string is the launcher path stored as data, not a shell word: the
shell sees only that token and the fixed flags, and the script decodes the
path, adds the tool's working directory (`process.cwd()`, an absolute path) as
`--project`, then imports the launcher. Because neither the launcher path nor
the project path is written into the command as shell syntax, spaces and
shell-significant characters in either one stay literal.

For an explicitly requested fresh/online install, change only the final `cache`
argument to `online`. Do not ask a follow-up question and do not show the
interactive menu: invoke the launcher directly with explicit arguments. Never
silently fall back to online.

## Alternative: pass the launcher as argv

If your tool invokes an executable with an argv array instead of a shell, decode
the single JSON string below and pass it as the first argument to the `node`
executable, followed by `--mode`, `local`, `--source`, `cache`, `--project`, and
the resolved absolute project path.

```json
{{INSTALLER_PATH_JSON}}
```

## Recovery

If the launcher or cache is missing, stop and explain that the checkout's
installer can reinstall or recover this legacy bootstrap with
`--mode legacy-bootstrap` (`--mode bootstrap` in older checkouts). A
complete checkout supplies the bundled pack without fetching. An explicitly
provided `--repo <local repo>` also works offline. Ask the user before using a
recovery command that would fetch from a remote repository. After an interrupted
project upgrade, wait for the installer to stop and rerun the same command for
the same project. An unfinished transaction is rolled back before retrying. If
recovery stops because files changed or the journal or lock is damaged, keep
the paths it reports for inspection.
