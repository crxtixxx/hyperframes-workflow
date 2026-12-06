# AGENTS.md

## Navigating this repo

- **CodeGraph** (`.codegraph/`) indexes source symbols and call paths. Use the `codegraph_codegraph_explore` tool or `codegraph explore "<symbol or question>"` before searching source files. The index refreshes automatically; verify it with `codegraph status`.
- **Folder map** (`FOLDER_MAP.md`, `FOLDER_MAP.json`) inventories files and directories, including skill docs, assets, and HTML titles. Consult it for non-code files and regenerate it after adding or removing files: `python3 tools/folder_map.py`. Keep the generated maps local; they describe this checkout, including untracked files.

This file guides work in the installer checkout. `pack/AGENTS.md` is the template the installer distributes to film projects.

## Skills and installation

- The pack bundles eight skills. `motion-designer` is one of them; it supplies per-shot curves, timing, and motion devices and must stay in the allowlist, complete-bundle check, and tests. `validatePack` refuses a pack missing any required skill before writing.
- `install.mjs` is the only installer. Keep it dependency-free on Node.js 22+; do not add npm packages for installation.
- `package.json` is the npm packaging manifest (`@cristi/animation-skills`, bin `animation-skills`). Its `files` allowlist ships `install.mjs`, `pack/`, `bootstrap/`, `LICENSE`, `NOTICE.md`, and `README.md`; there is no build step and no runtime dependency. Publishing is manual and not done yet; a scoped package needs `--access public`.
- Source selection: with no `--source`, an install reads the `pack/` bundled beside `install.mjs` (the npm/npx case) and needs no Git. An explicit `--repo` forces an online clone, `--source online` fetches, and `--source cache` reads the bootstrap cache written by `--mode bootstrap`. Do not add receipt, digest, lock, or generation machinery just for the cache.
- Regression tests live in `test/*.test.mjs`. Run `node --test test/`; fixtures must stay offline, use local Git repositories, and never touch a live project.
- `to_fix.md` is the ordered backlog. Keep completed work checked off and record design decisions there.

## Git

Use one commit per logical change with the subject `<Name> - <type>: <summary>`. Use your model or agent name for agent commits and `user` for human commits. Types: `artifacts`, `docs`, `tooling`, `fix`, `refactor`, `revert`, `config`. Undo with `git revert <sha>`; do not rewrite history.
