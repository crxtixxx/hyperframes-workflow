---
name: install-hyperframes-skills
description: Install or refresh the HyperFrames workflow skills in the current project from this bootstrap's local cache.
metadata:
  opencode/autoinvoke: false
---

# Install HyperFrames workflow skills

When asked to install or refresh the HyperFrames workflow skills, use this
bootstrap's bundled cache by default. Run the absolute launcher path below with
Node.js; its path is quoted because it may contain spaces:

```sh
node "{{INSTALLER_PATH}}" --mode local --source cache --project "<absolute current workspace root>"
```

Resolve the workspace root from the current OpenCode project/workspace context,
not from this bootstrap's installation directory. On Windows, use the same
quoted absolute path with `node` in PowerShell or Command Prompt and pass the
workspace's absolute path as `--project`.

Use `--source online` only when the user explicitly asks for a fresh/online
install. Do not ask a follow-up question and do not show the interactive menu:
invoke the launcher directly with explicit flags. Never silently fall back to
online.

If the launcher or cache is missing, stop and explain that the checkout's
installer can reinstall or recover the bootstrap with `--mode bootstrap`, but
that mode acquires sources online unless an already-local `--repo <local
repo>` is explicitly provided, so it requires the user's authorization first.
Run it only with that authorization or an explicitly provided local `--repo`;
never turn a cache-only request into a network request. After an interrupted
project upgrade, wait for the installer to stop and rerun the same command for
the same project. An unfinished transaction is rolled back before retrying. If
recovery stops because files changed or the journal or lock is damaged, keep
the paths it reports for inspection.
