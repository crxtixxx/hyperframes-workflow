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
invoke the launcher directly with explicit flags. If the launcher or its cache
is missing, stop and explain that the user can rerun option 3 of the installer
to install/refresh the global bootstrap and populate its cache. Never silently
fall back to online.
