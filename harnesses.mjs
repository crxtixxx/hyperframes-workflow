// Static user-global harness registry for Option 3 ("Install skills globally").
// Dependency-free: Node.js 22+ standard library only (`node:fs`, `node:path`).
//
// Contract (agreed with the runtime and the Option 3 picker in global-picker.mjs):
//
//   GLOBAL_GUIDE_NAMES
//     A `Set` (treat as read-only) of every guide-file basename this registry can
//     select. The transaction journal validates a requested global-guide
//     destination against these names before it stages or writes, so no harness
//     can redirect the managed block at an unexpected file. Additional basenames
//     must be relayed to the runtime before they are trusted by the journal.
//
//   globalHarnesses(home, env = process.env)
//     Async. Returns the static roster in display order as
//     `[{ id, name, skillsDir, guidePath }]`, every path an absolute string.
//     It performs NO harness/binary detection (the picker lists every entry
//     whether or not the tool is installed) and NO writes. The only I/O is a
//     `stat` of a *potential* guide file (Codex/Pi) to decide which documented
//     file their loader actually reads; user content is never read. Codex
//     ignores an empty override, Pi selects an existing one regardless of size.
//
// Paths follow each harness's documented user-global layout and are normalized
// with `node:path`. A nonempty, non-absolute environment override is rejected
// with an actionable error rather than silently producing a wrong path. The
// registry never invents installer behavior and never mutates a configured
// guide; the transaction layer owns symlink/ownership/refusal policy on the
// destinations it selects.
//
// Each entry carries a source comment with the upstream doc and the supported or
// documented version ("minimum unknown" when upstream states none). Only
// harnesses whose *user-global* discovery is documented are listed; gemini-cli,
// cursor, cline, roo-code, goose, zed, kiro, amp, augment, copilot, windsurf,
// trae, qwen-code, continue, openclaw and hermes stay out until separately
// verified.

import { statSync } from 'node:fs';
import path from 'node:path';

// Every guide basename the roster below can return (see per-entry comments).
// The transaction journal validates a destination's `basename` against this set.
//
// Pi is the reason for the extra AGENTS.MD/CLAUDE.MD names: its global context
// file is the first *existing* candidate among
// ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"]
// in the agent directory, so any of those five may be the active guide.
export const GLOBAL_GUIDE_NAMES = Object.freeze(new Set([
  'AGENTS.md',          // OpenCode, Codex (canonical), Pi, Antigravity (personal)
  'AGENTS.override.md', // Codex (active when non-empty), Pi (active when it exists)
  'CLAUDE.md',          // Claude Code; also a Pi candidate
  'AGENTS.MD',          // Pi candidate (uppercase extension)
  'CLAUDE.MD',          // Pi candidate (uppercase extension)
]));

// A nonempty env override must be an exact, absolute path; otherwise we cannot
// build a correct absolute destination, so we refuse instead of guessing.
function envDirectory(env, name) {
  const raw = env === undefined || env === null ? undefined : env[name];
  if (raw === undefined || raw === null) return undefined;
  const value = String(raw).trim();
  if (value === '') return undefined;
  if (!path.isAbsolute(value)) {
    throw new Error(`${name} must be an absolute path when set (got ${JSON.stringify(raw)}); ` +
      'unset it or point it at an absolute directory.');
  }
  return path.normalize(value);
}

function homeDirectory(home) {
  if (typeof home !== 'string' || home.trim() === '') {
    throw new Error('globalHarnesses needs the absolute home directory (pass os.homedir()).');
  }
  if (!path.isAbsolute(home)) {
    throw new Error(`home must be an absolute path (got ${JSON.stringify(home)}).`);
  }
  return path.normalize(home);
}

// True only for a real, non-empty regular file. A stat is the whole check — no
// user content is read — and it is what distinguishes an empty override (which
// Codex ignores) from an active one.
function isNonEmptyFile(file) {
  try {
    const info = statSync(file);
    return info.isFile() && info.size > 0;
  } catch {
    return false;
  }
}

// True for a real, existing regular file regardless of size. Pi selects the
// first *existing* candidate even when it is empty, so existence (not size) is
// what decides Pi's active global context file.
function isRegularFile(file) {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

// Pi's per-directory context-file precedence, in loader order
// (packages/coding-agent/src/core/resource-loader.ts, docs/configuration.md).
const PI_CONTEXT_CANDIDATES = [
  'AGENTS.override.md', 'AGENTS.md', 'AGENTS.MD', 'CLAUDE.md', 'CLAUDE.MD',
];

// The file Pi loads from its global agent directory: the first candidate that
// exists (empty or not), else the canonical AGENTS.md we would create.
function piActiveGuide(agentDir) {
  for (const name of PI_CONTEXT_CANDIDATES) {
    const candidate = path.join(agentDir, name);
    if (isRegularFile(candidate)) return candidate;
  }
  return path.join(agentDir, 'AGENTS.md');
}

export async function globalHarnesses(home, env = process.env) {
  const base = homeDirectory(home);
  const environment = env === undefined || env === null ? {} : env;

  // OpenCode, Codex, and Pi all read the cross-agent `~/.agents/skills/`
  // directory globally, so they share one skills destination; their guide files
  // differ because each has its own config directory.
  const sharedSkillsDir = path.join(base, '.agents', 'skills');

  // --- OpenCode V2 -----------------------------------------------------------
  // Skills: global `~/.agents/skills/` compatibility read is documented, in
  // addition to the native `~/.config/opencode/skills/`; we target the shared
  // directory so OpenCode + Codex + Pi deduplicate to one write.
  //   https://opencode.ai/docs/skills ("Global compatibility: ~/.claude/skills,
  //   ~/.agents/skills"; precedence lists .agents/skills after .claude/skills).
  // Guide: the global rules file `~/.config/opencode/AGENTS.md`. The
  // `$XDG_CONFIG_HOME/opencode/AGENTS.md` form is real behavior via xdg-basedir
  // but is not stated on the docs page (upstream issue sst/opencode#6669); we
  // honor it because it is a documented-shaped override, and fall back to
  // `~/.config/opencode`.
  //   https://opencode.ai/docs/rules
  // Docs version checked 2026-12; minimum supported version unknown.
  const opencodeConfigDir = envDirectory(environment, 'XDG_CONFIG_HOME') ?? path.join(base, '.config');
  const opencode = {
    id: 'opencode',
    name: 'OpenCode V2',
    skillsDir: sharedSkillsDir,
    guidePath: path.join(opencodeConfigDir, 'opencode', 'AGENTS.md'),
  };

  // --- Codex CLI -------------------------------------------------------------
  // Guide: `$CODEX_HOME/AGENTS.md` (default `~/.codex/AGENTS.md`). Codex reads
  // `AGENTS.override.md` when it exists and is the first non-empty file at that
  // level; otherwise it reads `AGENTS.md`. Empty files are ignored, so we only
  // promote the override while it is non-empty. Returning the override as the
  // active guide means the transaction layer writes the file Codex actually
  // loads and refuses a symlinked/ignored canonical file instead of bypassing it.
  //   https://developers.openai.com/codex/guides/agents-md
  // Skills: user scope is `$HOME/.agents/skills`.
  //   https://developers.openai.com/codex/skills
  // Docs version checked 2026-12; minimum supported version unknown.
  const codexConfigDir = envDirectory(environment, 'CODEX_HOME') ?? path.join(base, '.codex');
  const codexOverride = path.join(codexConfigDir, 'AGENTS.override.md');
  const codex = {
    id: 'codex',
    name: 'Codex CLI',
    skillsDir: sharedSkillsDir,
    guidePath: isNonEmptyFile(codexOverride) ? codexOverride : path.join(codexConfigDir, 'AGENTS.md'),
  };

  // --- Pi --------------------------------------------------------------------
  // Skills: reads the shared `~/.agents/skills/` directory globally (plus its own
  // `~/.pi/agent/skills/` and project `.agents/skills/`); we target the shared
  // directory so OpenCode + Codex + Pi deduplicate to one write.
  //   docs/skills.md; src/core/package-manager.ts (`~/.agents/skills` as user
  //   skills) and core/trust-manager.ts (shared dir always trusted).
  // Guide: `<agent-dir>/AGENTS.md` with `<agent-dir>` = `$PI_CODING_AGENT_DIR`
  // (tilde-expanded by Pi) or `~/.pi/agent`. Pi loads the first *existing*
  // candidate among AGENTS.override.md, AGENTS.md, AGENTS.MD, CLAUDE.md,
  // CLAUDE.MD in that directory — and, unlike Codex, it does NOT skip empty
  // files, so an empty AGENTS.override.md still shadows AGENTS.md. We therefore
  // target the active existing file (by existence) and never fall back past a
  // present override, so the managed block lands in the file Pi actually reads.
  //   packages/coding-agent/src/config.ts (getAgentDir, PI_CODING_AGENT_DIR);
  //   core/resource-loader.ts (candidates order); docs/configuration.md.
  // Package version observed 1.10.0; docs/source checked 2026-12; minimum
  // supported version not stated upstream ("minimum unknown").
  const piConfigDir = envDirectory(environment, 'PI_CODING_AGENT_DIR') ?? path.join(base, '.pi', 'agent');
  const pi = {
    id: 'pi',
    name: 'Pi',
    skillsDir: sharedSkillsDir,
    guidePath: piActiveGuide(piConfigDir),
  };

  // --- Claude Code -----------------------------------------------------------
  // Guide and skills both live under the Claude config directory: `CLAUDE.md`
  // and `skills/`. `CLAUDE_CONFIG_DIR` (absolute) relocates the whole directory;
  // default `~/.claude`.
  //   https://code.claude.com/docs/en/claude-directory
  // Docs version checked 2026-12; minimum supported version unknown.
  const claudeConfigDir = envDirectory(environment, 'CLAUDE_CONFIG_DIR') ?? path.join(base, '.claude');
  const claude = {
    id: 'claude-code',
    name: 'Claude Code',
    skillsDir: path.join(claudeConfigDir, 'skills'),
    guidePath: path.join(claudeConfigDir, 'CLAUDE.md'),
  };

  // --- Antigravity (desktop / App 2.0) ---------------------------------------
  // Personal guide `~/.gemini/AGENTS.md` and skills `~/.gemini/config/skills`
  // apply across every project in both the Antigravity App and the CLI. No
  // public env redirect exists (`ANTIGRAVITY_GEMINI_DIR` is undocumented
  // internal), so the path is home-based only. The CLI additionally reads
  // `~/.gemini/skills/` and `~/.gemini/antigravity-cli/skills/`, which the app
  // does not; we do not target those extra CLI-only paths.
  //   https://antigravity.google/docs/customization-discovery
  // Docs version checked 2026-12; minimum supported version unknown.
  const antigravity = {
    id: 'antigravity',
    name: 'Antigravity',
    skillsDir: path.join(base, '.gemini', 'config', 'skills'),
    guidePath: path.join(base, '.gemini', 'AGENTS.md'),
  };

  return [opencode, codex, pi, claude, antigravity];
}
