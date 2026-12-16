#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import {
  chmod, copyFile, link, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, stat, writeFile,
} from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import readline from 'node:readline';

const VERSION = 1;
const DEFAULT_REPO = 'https://github.com/crxtixxx/hyperframes-workflow.git';
const IGNORED_NAMES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);
const ALLOWED_IDS = new Set([
  'hyperframes', 'hyperframes-designer', 'hyperframes-cli',
  'hyperframes-registry', 'media-use', 'motion-designer',
  'reverse-any-video', 'style-sampling',
]);
const BEGIN = '<!-- hyperframes-workflow:start -->';
const END = '<!-- hyperframes-workflow:end -->';
const SELF = fileURLToPath(import.meta.url);
const MAX_OUTPUT = 16 * 1024;
// Git deadline: the default applies when HYPERFRAMES_GIT_TIMEOUT_MS is unset;
// the maximum is Node's largest accepted setTimeout delay (2^31 - 1 ms).
const DEFAULT_GIT_TIMEOUT_MS = 180_000;
const MAX_GIT_TIMEOUT_MS = 2_147_483_647;
// The installer skill's read-only update check is deliberately short so an
// offline or slow upstream cannot stall a project install. Tests may shorten
// it with the same validated HYPERFRAMES_GIT_TIMEOUT_MS variable.
const DEFAULT_UPDATE_CHECK_TIMEOUT_MS = 5_000;
const NEW_LAUNCHER_ID = 'install-superreels';
const CACHE_MARKER_NAME = '.superreels-cache.json';
const CACHE_CURRENT_NAME = 'current.json';
const CACHE_MARKER = { version: 1, kind: 'superreels-cache' };
const GIT_REVISION_PATTERN = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const CONTENT_ID_PATTERN = /^sha256:[a-f0-9]{64}$/u;

// Static Option 2 harness roster. Only entries whose user-global discovery
// paths are confirmed belong here; Option 3 owns the broader registry.
const HARNESS_DEFINITIONS = [
  { id: 'opencode', displayName: 'OpenCode', canonicalAgents: true },
  { id: 'codex', displayName: 'Codex', canonicalAgents: true },
  { id: 'claude-code', displayName: 'Claude Code', canonicalAgents: false },
];
const HARNESS_IDS = HARNESS_DEFINITIONS.map((harness) => harness.id);

function usage() {
  return `SuperReels installer

Usage:
  node install.mjs --mode local [--project <dir>] [--source bundled|online|cache] [--repo <https-url-or-local-path>]
  node install.mjs --mode bootstrap [--harness opencode|codex|claude-code] [--repo <https-url-or-local-path>]
  node install.mjs --mode legacy-bootstrap [--repo <https-url-or-local-path>]
  node install.mjs --mode resolve-project --project <dir>
  node install.mjs --mode cache-check --project <dir> [--confirm-home]
  node install.mjs --mode cache-refresh --project <dir> --revision <git-revision> [--confirm-home]
  node install.mjs --mode cache-install --project <dir> [--confirm-home]
  node install.mjs --mode global
  node install.mjs --help

Bare interactive mode offers project install, the SuperReels installer skill
and cache, or the global multi-harness skill install.
Local installs default to the current working directory as the target project.
With no --source, the pack bundled beside this installer is used when present;
otherwise sources are fetched online.
`;
}

function fail(message) {
  throw new Error(message);
}

function parse(argv) {
  if (argv.length === 0) return {};
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      options: {
        mode: { type: 'string' },
        project: { type: 'string' },
        source: { type: 'string' },
        repo: { type: 'string' },
        harness: { type: 'string' },
        revision: { type: 'string' },
        'confirm-home': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    fail(`${error.message}\n\n${usage()}`);
  }
  const { values, positionals } = parsed;
  if (positionals.length) fail(`Unexpected argument: ${positionals[0]}\n\n${usage()}`);
  for (const name of ['mode', 'project', 'source', 'repo', 'harness', 'revision']) {
    if (Object.hasOwn(values, name) && values[name].trim() === '') {
      fail(`--${name} requires a non-empty value.`);
    }
  }
  if (values.help) {
    if (Object.keys(values).some((key) => key !== 'help')) fail('--help cannot be combined with other options.');
    return { help: true };
  }
  if (!values.mode) fail(`--mode is required when using flags.\n\n${usage()}`);
  const modes = [
    'local', 'global', 'bootstrap', 'legacy-bootstrap',
    'resolve-project', 'cache-check', 'cache-refresh', 'cache-install',
  ];
  if (!modes.includes(values.mode)) fail(`Invalid --mode: ${values.mode}`);
  const has = (name) => Object.hasOwn(values, name);
  const forbid = (names) => {
    for (const name of names) {
      if (has(name)) fail(`--mode ${values.mode} does not accept --${name}.`);
    }
  };
  if (values.mode === 'global') {
    forbid(['project', 'source', 'repo', 'harness', 'revision', 'confirm-home']);
  } else if (values.mode === 'bootstrap') {
    forbid(['project', 'source', 'revision', 'confirm-home']);
    if (has('harness') && !HARNESS_IDS.includes(values.harness)) {
      fail(`Invalid --harness: ${values.harness}. Choose ${HARNESS_IDS.join(', ')}.`);
    }
  } else if (values.mode === 'legacy-bootstrap') {
    forbid(['project', 'source', 'harness', 'revision', 'confirm-home']);
  } else if (values.mode === 'resolve-project') {
    forbid(['source', 'repo', 'harness', 'revision', 'confirm-home']);
    if (!has('project')) fail('--mode resolve-project requires --project <dir>.');
  } else if (values.mode === 'cache-check' || values.mode === 'cache-install') {
    forbid(['source', 'repo', 'harness', 'revision']);
    if (!has('project')) fail(`--mode ${values.mode} requires --project <dir>.`);
  } else if (values.mode === 'cache-refresh') {
    forbid(['source', 'repo', 'harness']);
    if (!has('project')) fail('--mode cache-refresh requires --project <dir>.');
    if (!has('revision')) fail('--mode cache-refresh requires --revision <approved git revision>.');
    if (!GIT_REVISION_PATTERN.test(values.revision)) {
      fail('--revision must be a 40- or 64-character lowercase hexadecimal Git revision.');
    }
  } else {
    if (values.source && !['bundled', 'online', 'cache'].includes(values.source)) fail('--source must be bundled, online, or cache.');
    if (values.source === 'cache' && values.repo) fail('--repo cannot be used with --source cache.');
    if (values.source === 'bundled' && values.repo) fail('--repo cannot be used with --source bundled.');
  }
  return { ...values };
}

function validatePathName(name, label = 'path component') {
  if (!name || name === '.' || name === '..' || /[<>:"|?*\x00-\x1f]/u.test(name)
      || name.includes('\\') || /[. ]$/u.test(name)
      || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/iu.test(name)) {
    fail(`Unsafe ${label}: ${JSON.stringify(name)}`);
  }
}

async function assertNoSymlinkComponents(target, { allowMissing = true } = {}) {
  const absolute = path.resolve(target);
  const parsed = path.parse(absolute);
  let current = parsed.root;
  for (const component of absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, component);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) fail(`Refusing symlink at owned/source path: ${current}`);
      if (!info.isDirectory() && current !== absolute) fail(`Non-directory path component: ${current}`);
    } catch (error) {
      if (error.code === 'ENOENT' && allowMissing) return;
      throw error;
    }
  }
}

async function ensureDir(target) {
  await assertNoSymlinkComponents(target);
  await mkdir(target, { recursive: true });
  await assertNoSymlinkComponents(target, { allowMissing: false });
}

async function readRegularFile(filename, optional = false) {
  try {
    const info = await lstat(filename);
    if (info.isSymbolicLink() || !info.isFile()) fail(`Expected a regular file: ${filename}`);
    return await readFile(filename);
  } catch (error) {
    if (optional && error.code === 'ENOENT') return null;
    throw error;
  }
}

async function collectTree(root) {
  const items = [];
  async function visit(dir, relative = '') {
    const portableNames = new Set();
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (IGNORED_NAMES.has(entry.name)) continue;
      validatePathName(entry.name);
      const folded = entry.name.normalize('NFC').toLocaleLowerCase('en-US');
      if (portableNames.has(folded)) fail(`Case-colliding paths are not portable: ${path.join(dir, entry.name)}`);
      portableNames.add(folded);
      const rel = relative ? `${relative}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      const info = await lstat(full);
      if (info.isSymbolicLink()) fail(`Symlink is not allowed in pack/install tree: ${full}`);
      if (info.isDirectory()) await visit(full, rel);
      else if (info.isFile()) {
        if (rel === '.hyperframes-install.json') continue;
        items.push({ rel, file: full });
      } else fail(`Only regular files and directories are allowed: ${full}`);
    }
  }
  await visit(root);
  return items.sort((a, b) => a.rel.localeCompare(b.rel, 'en'));
}

async function digestEntries(entries) {
  const ordered = [...entries].sort((a, b) => a.rel.localeCompare(b.rel, 'en'));
  const hash = createHash('sha256');
  for (const entry of ordered) {
    const content = entry.content ?? await readFile(entry.file);
    // Unambiguous framing: relative path, byte length, then the file's own digest.
    const fileDigest = createHash('sha256').update(content).digest('hex');
    hash.update(entry.rel, 'utf8').update('\0');
    hash.update(String(content.length), 'utf8').update('\0');
    hash.update(fileDigest, 'utf8').update('\0');
  }
  return hash.digest('hex');
}

async function treeDigest(root) {
  return digestEntries(await collectTree(root));
}

async function receiptDigest(dir) {
  const bytes = await readRegularFile(path.join(dir, '.hyperframes-install.json'), true);
  if (!bytes) return null;
  try {
    const receipt = JSON.parse(bytes.toString('utf8'));
    return receipt.version === VERSION && typeof receipt.digest === 'string' ? receipt.digest : null;
  } catch {
    return null;
  }
}

async function writeReceipt(root, digest) {
  await writeFile(path.join(root, '.hyperframes-install.json'),
    `${JSON.stringify({ version: VERSION, digest }, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
}

// Returns the verified full-tree digest of an owned, unmodified directory,
// or null when the directory is missing; callers reuse the digest instead of
// hashing the same tree again. Unowned, edited, invalid, or wrong-typed stock
// still throws with the same messages.
async function assertOwnedAndUnmodified(dir) {
  await assertNoSymlinkComponents(dir);
  let info;
  try { info = await lstat(dir); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (!info.isDirectory()) fail(`Refusing to overwrite non-directory install target: ${dir}`);
  const receiptBytes = await readRegularFile(path.join(dir, '.hyperframes-install.json'), true);
  if (!receiptBytes) fail(`Refusing to overwrite unowned directory (missing receipt): ${dir}`);
  let receipt;
  try { receipt = JSON.parse(receiptBytes.toString('utf8')); } catch {
    fail(`Refusing to overwrite directory with invalid receipt: ${dir}`);
  }
  if (receipt.version !== VERSION || !/^[a-f0-9]{64}$/u.test(receipt.digest || '')) {
    fail(`Refusing to overwrite directory with invalid receipt: ${dir}`);
  }
  const actual = await treeDigest(dir);
  if (actual !== receipt.digest) fail(`Refusing to overwrite manually modified install: ${dir}`);
  return actual;
}

async function assertNoPortableNameCollision(parent, name) {
  let names;
  try { names = await readdir(parent); } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  const seen = new Map();
  for (const existing of names) {
    const folded = existing.normalize('NFC').toLocaleLowerCase('en-US');
    const prior = seen.get(folded);
    if (prior && prior !== existing) fail(`Case-colliding destination paths: ${path.join(parent, prior)} and ${path.join(parent, existing)}.`);
    seen.set(folded, existing);
    if (existing !== name && folded === name.normalize('NFC').toLocaleLowerCase('en-US')) {
      fail(`Portable path collision: ${path.join(parent, existing)} conflicts with ${name}.`);
    }
  }
}

// A top-level SKILL.md must carry YAML frontmatter whose name matches its
// directory id and whose description is short and nonempty. This is the
// adoption-time contract common to the supported harnesses; a pack that
// violates it must be refused before any copy.
const SKILL_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

// Unquotes a frontmatter scalar without a YAML dependency. Plain scalars are
// returned trimmed; a matching pair of quotes is stripped; a folded (`>`) or
// literal (`|`) block scalar collects its indented continuation lines. The
// shipped frontmatter uses plain and double-quoted single-line values, but
// multiline forms are supported so a valid pack is never refused.
function frontmatterScalar(lines, index, inline) {
  const value = inline.replace(/[ \t]+$/u, '');
  if (/^[|>][+-]?[0-9]?[ \t]*$/u.test(value)) {
    const collected = [];
    for (let j = index + 1; j < lines.length; j += 1) {
      if (lines[j].trim() === '') { collected.push(''); continue; }
      if (!/^[ \t]/u.test(lines[j])) break;
      collected.push(lines[j].replace(/^[ \t]+/u, ''));
    }
    return (value.startsWith('>') ? collected.join(' ') : collected.join('\n')).trim();
  }
  if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value[value.length - 1] === value[0]) {
    return value.slice(1, -1);
  }
  return value.trim();
}

function validateSkillFrontmatter(text, id, file) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(text);
  if (!match) fail(`SKILL.md frontmatter is missing for ${id}: ${file}`);
  if (!SKILL_ID_PATTERN.test(id) || id.length > 64) {
    fail(`SKILL.md directory name must be a lowercase hyphenated ID of 1-64 characters (${id}): ${file}`);
  }
  const lines = match[1].split(/\r?\n/u);
  let name = null;
  let description = null;
  for (let index = 0; index < lines.length; index += 1) {
    const nameMatch = /^name:[ \t]*(.*)$/u.exec(lines[index]);
    if (nameMatch) { name = frontmatterScalar(lines, index, nameMatch[1]); continue; }
    const descriptionMatch = /^description:[ \t]*(.*)$/u.exec(lines[index]);
    if (descriptionMatch) description = frontmatterScalar(lines, index, descriptionMatch[1]);
  }
  if (name !== id) fail(`SKILL.md name must match its directory (${id}): ${file}`);
  if (description === null || description === '') fail(`SKILL.md needs a nonempty description (${id}): ${file}`);
  if (description.length > 1024) fail(`SKILL.md description exceeds 1024 characters (${id}): ${file}`);
}

async function validatePack(packRoot) {
  const packInfo = await lstat(packRoot);
  if (packInfo.isSymbolicLink() || !packInfo.isDirectory()) fail(`Pack must be a regular directory: ${packRoot}`);
  const agentsFile = path.join(packRoot, 'AGENTS.md');
  const sourceGuide = (await readRegularFile(agentsFile)).toString('utf8');
  const starts = [...sourceGuide.matchAll(/<!-- hyperframes-workflow:start -->/gu)].length;
  const ends = [...sourceGuide.matchAll(/<!-- hyperframes-workflow:end -->/gu)].length;
  if (starts !== 1 || ends !== 1 || sourceGuide.indexOf(BEGIN) > sourceGuide.indexOf(END)) {
    fail(`pack/AGENTS.md must contain exactly one correctly ordered managed block (${BEGIN} ... ${END}).`);
  }
  const skillsRoot = path.join(packRoot, 'skills');
  const skillInfo = await lstat(skillsRoot).catch(() => null);
  if (!skillInfo || skillInfo.isSymbolicLink() || !skillInfo.isDirectory()) fail('pack/skills must be a regular directory.');
  const ids = (await readdir(skillsRoot)).filter((id) => !IGNORED_NAMES.has(id)).sort();
  const skills = [];
  for (const id of ids) {
    validatePathName(id, 'skill ID');
    if (!ALLOWED_IDS.has(id)) fail(`Unsupported skill ID in pack: ${id}`);
    const dir = path.join(skillsRoot, id);
    const info = await lstat(dir);
    if (info.isSymbolicLink() || !info.isDirectory()) fail(`Skill must be a regular directory: ${dir}`);
    const skillMd = await lstat(path.join(dir, 'SKILL.md')).catch(() => null);
    if (!skillMd || skillMd.isSymbolicLink() || !skillMd.isFile()) fail(`Missing regular SKILL.md for ${id}.`);
    validateSkillFrontmatter((await readRegularFile(path.join(dir, 'SKILL.md'))).toString('utf8'), id, path.join(dir, 'SKILL.md'));
    await treeDigest(dir); // validates the complete tree before any writes
    skills.push({ id, dir });
  }
  // A complete bundle is required: every accepted ID must be present. A broken
  // distribution that silently ships a subset would otherwise install a pack
  // missing its required partners (DA-004).
  const missing = [...ALLOWED_IDS].filter((id) => !skills.some((skill) => skill.id === id));
  if (missing.length) {
    fail(`Pack is incomplete; missing required skill(s): ${missing.sort().join(', ')}. Refusing to write a partial bundle.`);
  }
  // Validate all nested paths, including files outside skills (e.g. references in pack).
  await treeDigest(packRoot);
  return { sourceGuide, skills };
}

function managedGuide(original, section, label = 'Root AGENTS.md') {
  const starts = [...original.matchAll(/<!-- hyperframes-workflow:start -->/gu)];
  const ends = [...original.matchAll(/<!-- hyperframes-workflow:end -->/gu)];
  if (starts.length !== ends.length || starts.length > 1
      || (starts.length === 1 && starts[0].index > ends[0].index)) {
    fail(`${label} has malformed or duplicated ${BEGIN}/${END} markers.`);
  }
  // Neither rewrite the existing file's line endings nor mix ours into them.
  const eol = /\r\n/u.test(original) ? '\r\n' : '\n';
  const managed = eol === '\r\n' ? section.replace(/\r?\n/gu, '\r\n') : section;
  if (!starts.length) {
    const separator = original.length === 0 || original.endsWith('\n') ? '' : eol;
    return `${original}${separator}${managed}`;
  }
  const start = starts[0].index;
  const endMarkerIndex = ends[0].index;
  const end = endMarkerIndex + END.length;
  return `${original.slice(0, start)}${managed}${original.slice(end)}`;
}

// Shared guard for the live cache pack: missing, symlinked and non-directory
// states keep their existing messages, and the missing case never creates any
// home directory.
async function assertCachedPackDirectory(cachePack) {
  try {
    await assertNoSymlinkComponents(cachePack, { allowMissing: false });
    const info = await lstat(cachePack);
    if (info.isSymbolicLink() || !info.isDirectory()) fail('Cached pack is not a regular directory.');
  } catch (error) {
    if (error.code === 'ENOENT') {
      fail(`Local bootstrap cache is missing at ${cachePack}. Rerun the installer with --mode legacy-bootstrap to populate it.`);
    }
    throw error;
  }
}

async function bundledPackRoot() {
  const root = path.join(path.dirname(SELF), 'pack');
  const info = await lstat(root).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (!info || info.isSymbolicLink() || !info.isDirectory()) return null;
  return root;
}

// Default source for an install with no explicit --source: an explicit --repo
// means fetch that source; otherwise read the pack bundled beside this
// installer (an npm package or the checkout), falling back to an online clone.
// This keeps the common npm/npx case offline and Git-free.
async function selectSource(source, repo) {
  if (source) return source;
  if (repo) return 'online';
  return (await bundledPackRoot()) ? 'bundled' : 'online';
}

async function prepareSource({ source, repo, hardDeadline = false }) {
  if (source === 'bundled') {
    const root = await bundledPackRoot();
    if (!root) fail('Bundled pack/ was not found beside this installer; use --source online.');
    return { packRoot: root, cleanup: async () => {}, revision: null, upstream: null };
  }
  if (source === 'cache') {
    const root = await bootstrapRoot();
    const cachePack = path.join(root, '.cache', 'pack');
    const opencode = path.dirname(path.dirname(root));
    const journalPath = path.join(opencode, JOURNAL_NAME);
    const pendingRecovery = () => `A pending interrupted-install recovery exists at ${journalPath}; `
      + 'rerun the installer mode that was interrupted to roll it back before using this cache.';
    // Missing-cache guard first: reports without creating any home
    // directories. A cache that is only missing because an interrupted
    // transaction still has to be rolled back reports that pending state
    // instead of pointing at a fresh bootstrap.
    try {
      await assertNoSymlinkComponents(cachePack, { allowMissing: false });
      const info = await lstat(cachePack);
      if (info.isSymbolicLink() || !info.isDirectory()) fail('Cached pack is not a regular directory.');
    } catch (error) {
      if (error.code === 'ENOENT') {
        if (await activePlanExists(opencode)) fail(pendingRecovery());
        fail(`Local bootstrap cache is missing at ${cachePack}. Rerun installer --mode legacy-bootstrap to populate it.`);
      }
      throw error;
    }
    // The same exclusive lock installBootstrap takes for the bootstrap tree
    // (two levels above the skill root), so a concurrent refresh cannot swap
    // the cache between the guards, the copy, and the verification. Holding
    // it also freezes the mode and empty-directory metadata that the
    // version-1 receipt does not hash.
    const release = await writeExclusiveLock(opencode);
    let snapshotTemp;
    try {
      // Refuse an active transaction of either kind before any snapshot:
      // never stage from a possibly half-written cache, an uncommitted
      // bootstrap tree, or anything a pending recovery still has to restore.
      if (await activePlanExists(opencode)) fail(pendingRecovery());
      // Recheck the symlink and regular-directory guards under the lock,
      // immediately before copying, so nothing can change between check and
      // copy. The original cache is never read again after the release.
      await assertCachedPackDirectory(cachePack);
      // Private snapshot of the complete bootstrap directory — receipt and
      // all — copied with the same copyTree staging uses, preserving its
      // ignored-name and mode semantics. Verification, preflight, guide and
      // skill bytes all come from this one generation from here on.
      snapshotTemp = await realpath(await mkdtemp(path.join(os.tmpdir(), 'hyperframes-cache-')));
      const snapshot = path.join(snapshotTemp, 'bootstrap');
      try {
        // Structural copy errors join the cache-specific verification message
        // (underlying error preserved in Details); the outer catch still
        // appends the retained snapshot path.
        await copyTree(root, snapshot);
        await assertOwnedAndUnmodified(snapshot);
        const snapshotPack = path.join(snapshot, '.cache', 'pack');
        await assertNoSymlinkComponents(snapshotPack, { allowMissing: false });
        const packInfo = await lstat(snapshotPack);
        if (packInfo.isSymbolicLink() || !packInfo.isDirectory()) fail('Cached pack is not a regular directory.');
        console.log(`Cache snapshot retained for this run at ${snapshotTemp}`);
        return { packRoot: snapshotPack, cleanup: async () => {}, revision: null, upstream: null };
      } catch (error) {
        fail(`Local bootstrap cache failed verification at ${root}. Rerun installer --mode legacy-bootstrap to refresh it.\nDetails: ${error.message}`);
      }
    } catch (error) {
      if (snapshotTemp) fail(`${error.message}\nCache snapshot retained for safety at: ${snapshotTemp}`);
      throw error;
    } finally {
      // Released on every path — success, snapshot/copy failure, or
      // verification failure — before any project lock is acquired.
      await release();
    }
  }
  const sourceArg = repo || DEFAULT_REPO;
  const online = /^https:\/\/[^/]+(?:\/|$)/iu.test(sourceArg);
  if (!online && /^[a-z][a-z0-9+.-]*:/iu.test(sourceArg) && !/^[a-z]:[\\/]/iu.test(sourceArg)) {
    fail('Only HTTPS URLs or local filesystem paths are accepted for --repo.');
  }
  if (online) {
    let remote;
    try { remote = new URL(sourceArg); } catch { fail('Invalid HTTPS --repo URL.'); }
    if (remote.username || remote.password || remote.search || remote.hash) {
      fail('HTTPS --repo cannot contain embedded credentials, query parameters, or fragments.');
    }
    if (!remote.pathname || remote.pathname === '/') fail('Online --repo must identify a repository path.');
  }
  if (!online) {
    const localRoot = path.resolve(sourceArg);
    const info = await lstat(localRoot).catch(() => null);
    if (!info || info.isSymbolicLink() || !info.isDirectory()) fail(`Local --repo must be an existing regular directory: ${localRoot}`);
  }
  // Validated before any temporary clone root exists or Git starts, and only
  // on this online/clone path: bundled and cache installs never read it.
  const gitTimeoutMs = getGitTimeoutMs();
  const cloneSource = online ? sourceArg : path.resolve(sourceArg);
  const fs = await import('node:fs/promises');
  const tempRoot = await realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hyperframes-install-')));
  const cloneDest = path.join(tempRoot, 'repo');
  try {
    await runGit(['clone', '--quiet', '--depth', '1', '--', cloneSource, cloneDest], { timeoutMs: gitTimeoutMs, hardDeadline });
    await assertNoSymlinkComponents(cloneDest, { allowMissing: false });
    const head = (await runGit(['-C', cloneDest, 'rev-parse', 'HEAD'], {
      timeoutMs: gitTimeoutMs, label: 'Git revision lookup', capture: true, hardDeadline,
    })).trim();
    if (!GIT_REVISION_PATTERN.test(head)) {
      fail(`Could not determine the Git revision of the cloned source at ${cloneDest}.`);
    }
    console.log(`Source clone retained for this run at ${tempRoot}`);
    return {
      packRoot: path.join(cloneDest, 'pack'), cleanup: async () => {}, revision: head, upstream: cloneSource,
    };
  } catch (error) {
    fail(`${error.message}\nTemporary clone retained for safety at: ${tempRoot}`);
  }
}

// Pure parser for the optional Git deadline override. Unset means the default.
// Only a nonempty ASCII decimal digit string denoting an integer in
// [1, MAX_GIT_TIMEOUT_MS] is accepted; anything else is refused with the
// variable name and valid range.
function parseGitTimeout(raw, defaultMs) {
  if (raw === undefined) return defaultMs;
  const value = /^[0-9]+$/u.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(value) || value < 1 || value > MAX_GIT_TIMEOUT_MS) {
    fail(`HYPERFRAMES_GIT_TIMEOUT_MS must be an integer from 1 to ${MAX_GIT_TIMEOUT_MS} (milliseconds); got ${JSON.stringify(raw)}.`);
  }
  return value;
}

function getGitTimeoutMs(env = process.env) {
  return parseGitTimeout(env.HYPERFRAMES_GIT_TIMEOUT_MS, DEFAULT_GIT_TIMEOUT_MS);
}

function getUpdateCheckTimeoutMs(env = process.env) {
  // Hard cap: the read-only check must never wait longer than the short
  // deadline, even when the clone timeout variable is set much larger.
  return Math.min(parseGitTimeout(env.HYPERFRAMES_GIT_TIMEOUT_MS, DEFAULT_UPDATE_CHECK_TIMEOUT_MS), DEFAULT_UPDATE_CHECK_TIMEOUT_MS);
}

function runGit(args, {
  timeoutMs = DEFAULT_GIT_TIMEOUT_MS, label = 'Git clone', capture = false, hardDeadline = false,
} = {}) {
  const limit = timeoutMs;
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GCM_INTERACTIVE: 'Never',
        GIT_ASKPASS: '',
        SSH_ASKPASS: '',
        SSH_ASKPASS_REQUIRE: 'never',
      },
    });
    let output = '';
    let stdout = '';
    let timedOut = false;
    let settled = false;
    const append = (chunk) => {
      output = (output + chunk.toString()).slice(-MAX_OUTPUT);
    };
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timeoutError = () => new Error(
      `${label} timed out after ${limit} ms and was stopped. Check network access and repository access (the repository may be private), or use a cache install. ${output.trim()}`,
    );
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
      // Helpers can keep the Git pipes open even after the parent dies.
      // Other callers report the result when their streams close.
      if (hardDeadline) {
        child.stdout.destroy();
        child.stderr.destroy();
        child.unref();
        settle(reject, timeoutError());
      }
    }, limit);
    child.stdout.on('data', (chunk) => {
      stdout = (stdout + chunk.toString()).slice(-MAX_OUTPUT);
      append(chunk);
    });
    child.stderr.on('data', append);
    child.on('error', (error) => {
      settle(reject, new Error(`Could not start Git. Install Git and retry. ${error.message}`));
    });
    child.on('close', (code, signal) => {
      if (settled) return;
      if (code === 0) settle(resolve, capture ? stdout : undefined);
      else if (timedOut) settle(reject, timeoutError());
      else {
        settle(reject, new Error(`${label} failed (exit ${code}${signal ? `, signal ${signal}` : ''}). Check Git installation, repository URL/path, and access to the repository (it may be private). ${output.trim()}`));
      }
    });
  });
}

async function checkClaudeConflict(project, agentsPath) {
  const claude = path.join(project, 'CLAUDE.md');
  const claudeInfo = await lstat(claude).catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error));
  const agentsInfo = await lstat(agentsPath).catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error));
  if (claudeInfo && !agentsInfo) {
    fail(`Found CLAUDE.md but no root AGENTS.md at ${project}. Create AGENTS.md first; OpenCode AGENTS.md takes precedence and this installer will not suppress CLAUDE.md.`);
  }
}

async function canonicalizeExistingPrefix(target) {
  const absolute = path.resolve(target);
  const missing = [];
  let current = absolute;
  while (true) {
    try {
      const base = await realpath(current);
      return path.join(base, ...missing);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = path.dirname(current);
      if (parent === current) return absolute;
      missing.unshift(path.basename(current));
      current = parent;
    }
  }
}

async function bootstrapRoot(home = os.homedir()) {
  const canonicalHome = await canonicalizeExistingPrefix(requireHomeDirectory(home));
  return path.join(canonicalHome, 'Desktop', 'Hyperframes Video', 'Global-dir-test',
    '.opencode', 'skills', 'install-hyperframes-skills');
}

// --- Recoverable atomic owner-directory lock ---------------------------------
// The lock at `.hyperframes-install.lock` is a non-empty directory carrying an
// `owner` record. Acquisition stages a unique candidate beside the archives in
// `.hyperframes-install-recovery` and publishes it with one atomic rename, so
// a lock is never observed empty, an existing non-empty lock or a legacy file
// can never be replaced (old installers still hit EEXIST on the directory),
// and a verified-dead owner is archived to a deterministic path that a second
// stale breaker cannot overwrite.

const LOCK_NAME = '.hyperframes-install.lock';
const RECOVERY_NAME = '.hyperframes-install-recovery';
// Bounded retries for read races: the lock can vanish or change between the
// lstat, the owner read, and the rename.
const LOCK_ACQUIRE_ATTEMPTS = 4;
// Owner records are exactly what this installer publishes: a positive safe
// integer PID, a hyphen, a randomUUID() v4 value, and a trailing newline.
const LOCK_OWNER_PATTERN =
  /^([1-9][0-9]*)-([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\n$/u;

function parseLockOwner(text) {
  const match = LOCK_OWNER_PATTERN.exec(text);
  if (!match) return null;
  const pid = Number(match[1]);
  if (!Number.isSafeInteger(pid)) return null;
  return { pid, token: `${match[1]}-${match[2]}` };
}

// Reads the owner record through regular-file and symlink guards. Returns
// { retry: true } when the lock vanished or changed under us (read race),
// { owner } when parsed, and fails with an actionable message for a
// non-regular or malformed record.
async function readLockOwner(lock, recovery) {
  let bytes;
  try {
    bytes = await readRegularFile(path.join(lock, 'owner'));
  } catch (error) {
    // ENOENT: lock archived mid-read; ENOTDIR: lock path is no longer a
    // directory. Both are races for the caller to retry, not lock content.
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return { retry: true };
    fail(`The lock at ${lock} has a non-regular owner record and will not be followed; after confirming its owner is stopped, archive it under ${recovery} to recover.`);
  }
  const owner = parseLockOwner(bytes.toString('utf8'));
  if (!owner) {
    fail(`The lock at ${lock} has a malformed owner record; after confirming its owner is stopped, archive the directory under ${recovery} to recover.`);
  }
  return { owner };
}

// Only ESRCH proves the owner is gone. EPERM means the process exists but is
// not ours to signal, and any unknown error (including PID-range errors)
// counts as busy too: permission problems are never treated as dead, and a
// reused PID conservatively blocks.
function lockOwnerState(pid) {
  try {
    process.kill(pid, 0);
    return 'live';
  } catch (error) {
    return error.code === 'ESRCH' ? 'dead' : 'busy';
  }
}

// Archives a verified-dead lock to the deterministic recovery path. The
// archive is non-empty, so a second stale breaker can never overwrite an
// archive that a new holder already produced from it. Returns normally when
// the caller should retry acquisition (a legitimate race); fails with both
// paths when the state cannot be explained.
async function archiveDeadLock(lock, recovery, expectedToken) {
  // Recheck the owner token immediately before renaming: the lock may have
  // been replaced by a new holder since it was inspected.
  const current = await readLockOwner(lock, recovery);
  if (current.retry || current.owner.token !== expectedToken) return;
  const archive = path.join(recovery, `lock-${current.owner.token}.archive`);
  try {
    await rename(lock, archive);
    return;
  } catch {
    // rename error codes vary by platform: inspect the actual paths instead
    // of assuming EEXIST/ENOTEMPTY.
    const lockExists = await lstat(lock).then(() => true, () => false);
    if (!lockExists) return; // moved by another breaker or release: retry
    const archiveExists = await lstat(archive).then(() => true, () => false);
    if (archiveExists) return; // another breaker archived this token: retry
    fail(`Could not archive the stale lock at ${lock} to ${archive}; archive it manually to recover.`);
  }
}

// Releases only a lock that still carries this owner's exact token, reusing
// the same deterministic archive path the stale breaker would pick; a lock we
// no longer own is never touched, and nothing is deleted.
function makeLockRelease(lock, recovery, token) {
  return async () => {
    const current = await readLockOwner(lock, recovery).catch(() => ({ retry: true }));
    if (current.retry || current.owner?.token !== token) return;
    await ensureDir(recovery);
    await rename(lock, path.join(recovery, `lock-${token}.archive`));
  };
}

async function writeExclusiveLock(opencodeDir) {
  const lock = path.join(opencodeDir, LOCK_NAME);
  const recovery = path.join(opencodeDir, RECOVERY_NAME);
  const token = `${process.pid}-${randomUUID()}`;
  // The recovery root doubles as candidate staging; ensureDir validates it.
  await ensureDir(recovery);
  // The candidate carries its owner record before publication: the rename
  // below publishes a non-empty lock directory atomically. A refused
  // acquisition leaves only this unique candidate in recovery staging.
  const candidate = path.join(recovery, `lock-candidate-${randomUUID()}`);
  await mkdir(candidate, { mode: 0o700 });
  await writeFile(path.join(candidate, 'owner'), `${token}\n`, { flag: 'wx', mode: 0o600 });
  for (let attempt = 0; attempt < LOCK_ACQUIRE_ATTEMPTS; attempt++) {
    try {
      await rename(candidate, lock);
      return makeLockRelease(lock, recovery, token);
    } catch {
      // rename error codes differ across platforms: inspect the lock itself.
      let info;
      try {
        info = await lstat(lock);
      } catch (error) {
        if (error.code === 'ENOENT') continue; // vanished: retry the rename
        throw error;
      }
      if (info.isSymbolicLink()) {
        fail(`The lock at ${lock} is a symlink and will not be followed; after confirming any owner is stopped, archive it under ${recovery} to recover.`);
      }
      if (info.isFile()) {
        // Legacy file lock from an older installer: never replaced and never
        // auto-recovered; it can be archived only after confirming that its
        // owner is stopped.
        const legacy = await readRegularFile(lock).then(
          (bytes) => parseLockOwner(bytes.toString('utf8')),
          () => null,
        );
        fail(`A legacy file lock at ${lock}${legacy ? ` (owner ${legacy.token})` : ''} cannot be replaced or recovered automatically; after confirming its owner is stopped, archive the file under ${recovery} to recover.`);
      }
      if (!info.isDirectory()) {
        fail(`The lock at ${lock} is neither a lock directory nor a legacy file; archive it under ${recovery} to recover.`);
      }
      const read = await readLockOwner(lock, recovery);
      if (read.retry) continue;
      if (lockOwnerState(read.owner.pid) !== 'dead') {
        // Live (or EPERM/unknown) owner: keep the established busy prefix
        // that the overlap test matches, but point at rerunning after the
        // owner stops — new-style locks recover on their own, so manual
        // archival is not the path for them.
        fail(`Another install may be running: ${lock}. Rerun this installer after the lock owner stops.`);
      }
      await archiveDeadLock(lock, recovery, read.owner.token);
    }
  }
  fail(`The lock at ${lock} kept changing while acquiring; retry once no other installer is active. Candidate staged at ${candidate}.`);
}

async function copyTree(source, dest) {
  await ensureDir(dest);
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (IGNORED_NAMES.has(entry.name)) continue;
    validatePathName(entry.name);
    const from = path.join(source, entry.name);
    const to = path.join(dest, entry.name);
    const info = await lstat(from);
    if (info.isSymbolicLink()) fail(`Refusing symlink in source tree: ${from}`);
    if (info.isDirectory()) await copyTree(from, to);
    else if (info.isFile()) {
      await ensureDir(path.dirname(to));
      await copyFile(from, to, fsConstants.COPYFILE_EXCL);
      if (process.platform !== 'win32') await chmod(to, info.mode & 0o777);
      await lstat(to);
    } else fail(`Only regular files/directories can be copied: ${from}`);
  }
}

// --- Persistent install transaction (DA-002) --------------------------------
// A write install publishes an active journal,
// `.hyperframes-install-transaction.json`, in its target .opencode before the
// first live rename. The journal stores only basenames and content
// fingerprints; every path is derived from the current .opencode and the
// validated kind. The next invocation for the same destination rolls an
// interrupted transaction back under the exclusive lock before it fetches or
// validity-checks any requested source, then continues.

const JOURNAL_NAME = '.hyperframes-install-transaction.json';
// Parked-guide naming: this build parks only inside a fresh mkdtemp
// guide-park-<suffix> directory under the transaction's own backup. The
// legacy fixed/UUID parked names are recognized read-only for compatibility
// and are never written, renamed onto, or deleted. No journal version bump.
const GUIDE_PARK_PREFIX = 'guide-park-';
const LEGACY_PARK_PATTERN = /^failed-AGENTS\.md(?:-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})?$/u;
const PLAN_VERSION = 1;
const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const PLAN_PREFIX = {
  project: { scratch: '.hyperframes-stage-', backup: '.hyperframes-backup-' },
  bootstrap: { scratch: '.hyperframes-bootstrap-stage-', backup: '.hyperframes-bootstrap-backup-' },
  global: { scratch: '.hyperframes-global-stage-', backup: '.hyperframes-global-backup-' },
};
const BOOTSTRAP_ENTRY_ID = 'install-hyperframes-skills';

// The internal guide entry id is the fixed sentinel 'AGENTS.md' for every kind;
// the real on-disk basename for a global plan is the narrowly validated
// guideName. The supported basenames come from the registry module, but a
// conservative baseline mirrors the shipped registry (harnesses.mjs) so
// recovering a pending global journal is never blocked before that module is
// imported, and the two sets cannot silently drift.
const GLOBAL_GUIDE_FALLBACK_NAMES = new Set(['AGENTS.md', 'AGENTS.override.md', 'CLAUDE.md', 'AGENTS.MD', 'CLAUDE.MD']);
let globalGuideNames = null;
function setGlobalGuideNames(names) {
  globalGuideNames = new Set([...(names ?? []), ...GLOBAL_GUIDE_FALLBACK_NAMES]);
}
function supportedGlobalGuideNames() {
  return globalGuideNames ?? GLOBAL_GUIDE_FALLBACK_NAMES;
}

function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

// Journal validation: basenames only (never absolute paths), the strict
// scratch/backup prefix plus a canonical UUID for the kind, allowed unique
// IDs, digest shapes, and old !== next. Anything malformed is rejected with
// the journal path so a human can inspect it and restore consistency.
function validatePlan(raw, journalPath) {
  const reject = (why) => fail(`Interrupted-install journal at ${journalPath} is invalid (${why}). `
    + 'Inspect it, restore the recorded bytes and directories, then rerun the installer; the journal is kept.');
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) reject('not an object');
  if (raw.version !== PLAN_VERSION) reject(`unsupported version ${JSON.stringify(raw.version)}`);
  const kind = raw.kind;
  if (kind !== 'project' && kind !== 'bootstrap' && kind !== 'global') reject(`unknown kind ${JSON.stringify(raw.kind)}`);
  const prefixes = PLAN_PREFIX[kind];
  const checkBasename = (value, prefix, label) => {
    if (typeof value !== 'string' || value !== path.basename(value)) reject(`${label} must be a basename`);
    if (!value.startsWith(prefix) || !UUID_PATTERN.test(value.slice(prefix.length))) {
      reject(`${label} must use the ${prefix}<uuid> format`);
    }
  };
  checkBasename(raw.scratch, prefixes.scratch, 'scratch');
  checkBasename(raw.backup, prefixes.backup, 'backup');
  if (!Array.isArray(raw.entries) || raw.entries.length === 0) reject('entries must be a nonempty array');
  if (kind === 'bootstrap' && raw.entries.length !== 1) reject('a bootstrap plan has exactly one entry');
  const seen = new Set();
  const entries = raw.entries.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) reject(`entry ${index} is not an object`);
    const { id, old, next, dev, ino } = entry;
    if (typeof id !== 'string') reject(`entry ${index} has no id`);
    if (kind === 'bootstrap') {
      if (id !== BOOTSTRAP_ENTRY_ID && id !== NEW_LAUNCHER_ID) {
        reject(`entry ${index} must be ${BOOTSTRAP_ENTRY_ID} or ${NEW_LAUNCHER_ID}`);
      }
    } else if (id !== 'AGENTS.md' && !ALLOWED_IDS.has(id)) {
      reject(`entry ${index} has unsupported id ${JSON.stringify(id)}`);
    }
    if (seen.has(id)) reject(`duplicate id ${JSON.stringify(id)}`);
    seen.add(id);
    if (old !== null && (typeof old !== 'string' || !SHA256_PATTERN.test(old))) {
      reject(`entry ${index} has an invalid old fingerprint`);
    }
    if (typeof next !== 'string' || !SHA256_PATTERN.test(next)) {
      reject(`entry ${index} has an invalid next fingerprint`);
    }
    if (old === next) reject(`entry ${index} has identical old and next fingerprints`);
    // The guide entry alone carries the staged file's identity, recorded as
    // decimal digit strings from lstat({bigint:true}); it is validated
    // strictly and no other entry type may carry it.
    if (id === 'AGENTS.md') {
      if (typeof dev !== 'string' || !/^[0-9]+$/u.test(dev)) reject(`entry ${index} has an invalid stage dev identity`);
      if (typeof ino !== 'string' || !/^[0-9]+$/u.test(ino)) reject(`entry ${index} has an invalid stage ino identity`);
    } else if (dev !== undefined || ino !== undefined) {
      reject(`entry ${index} must not carry a stage identity`);
    }
    return { id, old, next, dev, ino };
  });
  const hasGuideEntry = entries.some((entry) => entry.id === 'AGENTS.md');
  if (kind === 'global') {
    if (hasGuideEntry) {
      const names = supportedGlobalGuideNames();
      if (typeof raw.guideName !== 'string' || raw.guideName !== path.basename(raw.guideName)
          || !names.has(raw.guideName)) {
        reject(`guideName must be one of the supported global guide basenames (${[...names].join(', ')})`);
      }
    } else if (raw.guideName !== undefined) {
      reject('a global plan without a guide entry must not carry a guideName');
    }
  } else if (raw.guideName !== undefined) {
    reject(`a ${kind} plan must not carry a guideName`);
  }
  const plan = { version: PLAN_VERSION, kind, scratch: raw.scratch, backup: raw.backup, entries };
  if (kind === 'global' && hasGuideEntry) plan.guideName = raw.guideName;
  return plan;
}

// Directory fingerprints require a valid owned receipt with a matching full
// digest; guide fingerprints are the SHA-256 of the exact regular-file bytes.
// A missing target fingerprints as null; unowned, edited, symlinked, or
// wrong-typed stock throws instead of yielding a digest, so a stored digest
// alone is never trusted.
async function planFingerprint(target, directory) {
  if (directory) return assertOwnedAndUnmodified(target);
  const bytes = await readRegularFile(target, true);
  return bytes ? sha256Hex(bytes) : null;
}

// Live and backup locations derive from the current anchor and the validated
// kind; the journal itself never carries an absolute path. Project installs
// keep the root AGENTS.md beside .opencode; a global install keeps the guide
// beside the harness anchor under its narrowly validated guide basename.
function planTargets(plan, anchor, id) {
  let live;
  if (id === 'AGENTS.md') {
    live = plan.kind === 'global'
      ? path.join(anchor, plan.guideName)
      : path.join(path.dirname(anchor), 'AGENTS.md');
  } else {
    live = path.join(anchor, 'skills', id);
  }
  return { live, backup: path.join(anchor, plan.backup, id), directory: id !== 'AGENTS.md' };
}

async function activePlanExists(opencode) {
  const info = await lstat(path.join(opencode, JOURNAL_NAME)).catch(
    (error) => (error.code === 'ENOENT' ? null : Promise.reject(error)),
  );
  return info !== null;
}

// rename onto a destination that must not exist yet: an existing record is
// never replaced, and the failure names both paths.
async function renameToAbsent(source, destination, label) {
  const existing = await lstat(destination).catch(
    (error) => (error.code === 'ENOENT' ? null : Promise.reject(error)),
  );
  if (existing) {
    fail(`${label} already exists at ${destination}; refusing to replace it. `
      + 'Inspect it, restore a consistent state, then rerun the installer; the active journal is kept.');
  }
  await rename(source, destination);
}

// Publishes the active journal atomically: an exclusive temp file inside the
// staging scratch, then a rename onto the known-absent journal path while the
// caller holds the exclusive lock. The plan is validated before publication.
async function savePlan(opencode, scratch, plan) {
  const journalPath = path.join(opencode, JOURNAL_NAME);
  validatePlan(plan, journalPath);
  const existing = await lstat(journalPath).catch(
    (error) => (error.code === 'ENOENT' ? null : Promise.reject(error)),
  );
  if (existing) {
    fail(`An interrupted-install journal already exists at ${journalPath}; refusing to publish a second plan over it. `
      + 'Inspect it, restore consistent state, then rerun the installer.');
  }
  const temp = path.join(scratch, `.hyperframes-plan-${randomUUID()}.json`);
  await writeFile(temp, `${JSON.stringify(plan, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  await renameToAbsent(temp, journalPath, 'Active install journal');
}

// Rolls the active transaction back to its preserved fingerprints and archives
// the journal as rolled-back-transaction.json. Assumes the caller holds the
// exclusive lock. Three phases: every directory entry is fingerprinted with
// the exact ownership/backup checks first, then the guide gets its own
// decision rules (its live name is never overwritten), and only then do the
// mutations run — directories in reverse promotion order, the guide last.
// The scratch is schema-validated but need not exist, because rollback never
// reads staged content; the required backup directory is verified. Per-entry
// mutations recheck their live and backup state again, so an interruption
// between moves stays restartable.
// Maps a pending journal to the exact install command that rolls it back, so a
// cross-kind refusal is actionable. Bootstrap plans record the launcher id, so
// the legacy launcher and the new installer skill are told apart where possible.
function rerunCommandHint(plan) {
  if (plan.kind === 'project') return 'the project install: node install.mjs --mode local [--project <dir>]';
  if (plan.kind === 'global') return 'the global install: node install.mjs --mode global';
  const ids = new Set(plan.entries.map((entry) => entry.id));
  if (ids.has(BOOTSTRAP_ENTRY_ID)) return 'the legacy installer bootstrap: node install.mjs --mode legacy-bootstrap';
  if (ids.has(NEW_LAUNCHER_ID)) return 'the SuperReels installer skill bootstrap: node install.mjs --mode bootstrap';
  return 'the bootstrap install: node install.mjs --mode bootstrap or --mode legacy-bootstrap';
}

async function recoverPending(opencode, expectedKind) {
  const journalPath = path.join(opencode, JOURNAL_NAME);
  const bytes = await readRegularFile(journalPath, true);
  if (!bytes) return false; // already recovered by a concurrent lock holder
  let raw;
  try {
    raw = JSON.parse(bytes.toString('utf8'));
  } catch {
    fail(`Interrupted-install journal at ${journalPath} is not valid JSON. `
      + 'Inspect it, restore the recorded state, then rerun the installer; the journal is kept.');
  }
  const plan = validatePlan(raw, journalPath);
  // The interrupted transaction must be rolled back by the same kind of
  // install that started it, never applied across kinds in a shared .opencode.
  // Name the exact command that will roll it back, in addition to the retained
  // journal path, so the operator does not have to infer it.
  if (plan.kind !== expectedKind) {
    fail(`Interrupted-install journal at ${journalPath} was started by a ${plan.kind} install, not ${expectedKind}. `
      + `Rerun ${rerunCommandHint(plan)} to roll it back; the journal is kept.`);
  }
  const scratch = path.join(opencode, plan.scratch);
  const backup = path.join(opencode, plan.backup);
  let backupInfo;
  try {
    backupInfo = await lstat(backup);
  } catch (error) {
    if (error.code === 'ENOENT') {
      fail(`Interrupted-install backup is missing at ${backup}. `
        + `Restore the directory, then rerun the installer; the journal is kept at ${journalPath}.`);
    }
    throw error;
  }
  if (backupInfo.isSymbolicLink() || !backupInfo.isDirectory()) {
    fail(`Interrupted-install backup at ${backup} is not a regular directory. `
      + `Fix or restore the expected directory, then rerun the installer; the journal is kept at ${journalPath}.`);
  }
  await assertNoSymlinkComponents(backup, { allowMissing: false });
  const conflict = (error, target) => fail(
    `Interrupted-install recovery refused at ${target}: ${error.message} `
      + `Restore the expected bytes (stage ${scratch}, backup ${backup}), then rerun the installer; the journal remains at ${journalPath}.`,
  );
  // Phase 1 — directory entries: exact ownership and backup checks, all
  // prefighted before any mutation.
  const dirEntries = plan.entries.filter((entry) => entry.id !== 'AGENTS.md');
  const dirDecisions = [];
  for (const entry of dirEntries) {
    const { live, backup: backupPath, directory } = planTargets(plan, opencode, entry.id);
    let liveFp;
    try {
      liveFp = await planFingerprint(live, directory);
    } catch (error) {
      conflict(error, live);
    }
    let decision;
    if (liveFp === entry.old) {
      decision = 'none'; // already preserved (old null + missing included)
    } else if (liveFp === null && entry.old !== null) {
      decision = 'restore';
    } else if (liveFp === entry.next) {
      decision = 'replace';
    } else {
      fail(`Interrupted-install recovery found an unexpected state at ${live}; refusing to modify it. `
        + `Restore the expected bytes (stage ${scratch}, backup ${backup}), then rerun the installer; the journal remains at ${journalPath}.`);
    }
    if (decision !== 'none' && entry.old !== null) {
      let backupFp;
      try {
        backupFp = await planFingerprint(backupPath, directory);
      } catch (error) {
        conflict(error, backupPath);
      }
      if (backupFp !== entry.old) {
        fail(`Interrupted-install recovery needs the preserved state of ${entry.id} at ${backupPath}, but it is missing or differs; refusing to modify ${live}. `
          + `Restore the expected bytes (stage ${scratch}, backup ${backup}), then rerun the installer; the journal remains at ${journalPath}.`);
      }
    }
    dirDecisions.push({ entry, live, backup: backupPath, directory, decision });
  }
  const allSkillsOld = dirDecisions.every((item) => item.decision === 'none');
  // Phase 2 — the guide, when the plan has one, with its own rules.
  const guideEntry = plan.entries.find((entry) => entry.id === 'AGENTS.md');
  const notes = [];
  // Parked-guide observations collected by preflight/mutation, verified
  // immediately before the journal is archived.
  const parkChecks = [];
  let guideDecision = null;
  if (guideEntry) {
    guideDecision = await preflightGuide(plan, opencode, guideEntry, {
      allSkillsOld, scratch, backup, journalPath, notes, parkChecks,
    });
  }
  // Phase 3 — mutations: directories first (reverse of promotion), then the
  // guide last.
  for (const { entry, live, backup: backupPath, directory, decision } of [...dirDecisions].reverse()) {
    let liveFp;
    try {
      liveFp = await planFingerprint(live, directory);
    } catch (error) {
      conflict(error, live);
    }
    const expected = decision === 'none' ? entry.old : decision === 'restore' ? null : entry.next;
    if (liveFp !== expected) {
      fail(`Interrupted-install recovery found ${live} changed again; nothing further was modified. `
        + `Restore consistent state, then rerun the installer to continue; the journal remains at ${journalPath}.`);
    }
    if (decision !== 'none' && entry.old !== null) {
      let backupFp;
      try {
        backupFp = await planFingerprint(backupPath, directory);
      } catch (error) {
        conflict(error, backupPath);
      }
      if (backupFp !== entry.old) {
        fail(`Interrupted-install recovery found the preserved state of ${entry.id} at ${backupPath} changed; nothing further was modified. `
          + `Restore consistent state, then rerun the installer to continue; the journal remains at ${journalPath}.`);
      }
    }
    if (decision === 'replace') {
      await rename(live, path.join(backup, `failed-${entry.id}-${randomUUID()}`));
      if (entry.old !== null) await rename(backupPath, live);
    } else if (decision === 'restore') {
      await rename(backupPath, live);
    }
  }
  if (guideDecision) await mutateGuide(guideDecision, { scratch, backup, journalPath, parkChecks });
  // Final parked-object verification, after every guide link and immediately
  // before the journal is archived: a write through a parked inode after
  // preflight fails closed here with both paths named. A writer holding an
  // open descriptor could still change parked bytes after this check; such
  // late changes remain visible in the retained artifacts — recovery never
  // overwrites the live guide to resolve them.
  for (const check of parkChecks) {
    let unchanged = false;
    try {
      const fp = await planFingerprint(check.park, false);
      const info = await lstat(check.park, { bigint: true });
      unchanged = fp === check.fp && info.isFile() && !info.isSymbolicLink()
        && String(info.dev) === check.dev && String(info.ino) === check.ino;
    } catch {
      unchanged = false;
    }
    if (!unchanged) {
      fail(`Interrupted-install recovery stopped before closing: the parked guide at ${check.park} changed after it was verified `
        + `(live guide path ${check.live}); both paths are preserved; restore consistent bytes, then rerun the installer; `
        + `the journal remains at ${journalPath}.`);
    }
  }
  await renameToAbsent(journalPath, path.join(backup, 'rolled-back-transaction.json'), 'Rolled-back transaction record');
  for (const note of notes) console.log(note);
  console.log(`Rolled back an interrupted install; preserved state restored. Recovery artifacts retained under ${backup}.`);
  return true;
}

// Finds at most one populated parked-guide candidate under the validated
// transaction backup: fresh guide-park-<suffix> directories this build
// creates (empty attempts — interrupted before the rename — are ignored)
// plus the legacy fixed/UUID parked files older builds wrote. Multiple
// populated candidates or malformed candidate types are an ambiguity: the
// caller fails with the paths and keeps the journal rather than choosing.
async function discoverGuideParks(backup, journalPath) {
  const populated = [];
  const bad = [];
  const mark = (target, why) => bad.push(`${target} (${why})`);
  for (const name of await readdir(backup)) {
    const full = path.join(backup, name);
    if (name.startsWith(GUIDE_PARK_PREFIX)) {
      const info = await lstat(full);
      if (info.isSymbolicLink() || !info.isDirectory()) {
        mark(full, 'not a directory');
        continue;
      }
      const guide = path.join(full, 'AGENTS.md');
      let guideInfo = null;
      try {
        guideInfo = await lstat(guide);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      if (guideInfo === null) continue; // empty attempt: interrupted before the rename
      if (guideInfo.isSymbolicLink() || !guideInfo.isFile()) {
        mark(guide, 'not a regular file');
        continue;
      }
      populated.push(guide);
    } else if (LEGACY_PARK_PATTERN.test(name)) {
      const info = await lstat(full);
      if (info.isSymbolicLink() || !info.isFile()) {
        mark(full, 'not a regular legacy parked file');
        continue;
      }
      populated.push(full);
    }
  }
  if (bad.length) {
    fail(`Interrupted-install recovery found a malformed parked-guide candidate under ${backup}: ${bad.join('; ')}. `
      + 'Nothing was modified; restore consistent state, then rerun the installer; '
      + `the journal remains at ${journalPath}.`);
  }
  if (populated.length > 1) {
    fail(`Interrupted-install recovery found ${populated.length} populated parked-guide candidates under ${backup}: ${populated.join(', ')}. `
      + 'Refusing to choose between them; nothing was modified; restore consistent state, then rerun the installer; '
      + `the journal remains at ${journalPath}.`);
  }
  return populated[0] ?? null;
}

// Guide preflight: decides without mutating how the guide returns to its
// preserved state. The recorded stage identity {dev, ino} is the same-inode
// proof of our own hard-linked publication, valid even if the staged name is
// gone; a live file with matching bytes on another inode is a concurrent
// creation and is never treated as ours. Never overwrites the live name.
async function preflightGuide(plan, opencode, entry, context) {
  const { allSkillsOld, scratch, backup, journalPath, notes, parkChecks } = context;
  const { live, backup: captured } = planTargets(plan, opencode, entry.id);
  const refuse = (why) => fail(
    `Interrupted-install recovery cannot restore the guide at ${live}: ${why}. `
      + `The concurrent state is preserved (live ${live}, captured ${captured}; stage ${scratch}, backup ${backup}); `
      + `restore consistent bytes, then rerun the installer; the journal remains at ${journalPath}.`,
  );
  const liveFp = await planFingerprint(live, false);
  const capturedFp = await planFingerprint(captured, false);
  // Always inspect any populated parked guide — even when the live name is
  // occupied — and remember its exact observed bytes and identity for the
  // final verification before the journal is archived.
  const parkedGuide = await discoverGuideParks(backup, journalPath);
  if (parkedGuide !== null) {
    let parkedFp;
    let parkedInfo;
    try {
      parkedFp = await planFingerprint(parkedGuide, false);
      parkedInfo = await lstat(parkedGuide, { bigint: true });
    } catch {
      fail(`Interrupted-install recovery found the parked guide at ${parkedGuide} unreadable; nothing was modified; `
        + `restore consistent state, then rerun the installer; the journal remains at ${journalPath}.`);
    }
    parkChecks.push({
      park: parkedGuide, live, fp: parkedFp,
      dev: String(parkedInfo.dev), ino: String(parkedInfo.ino),
    });
    const parkedIsOurs = parkedFp === entry.next
      && String(parkedInfo.dev) === entry.dev && String(parkedInfo.ino) === entry.ino;
    if (liveFp !== null) {
      // Live is present together with a populated park.
      const liveInfo = await lstat(live, { bigint: true });
      const sameRestoredInode = String(liveInfo.dev) === String(parkedInfo.dev)
        && String(liveInfo.ino) === String(parkedInfo.ino);
      if (sameRestoredInode) {
        // The restore already linked this exact object into place; keep both
        // names and let the final verification close the transaction.
        return { entry, live, captured, action: 'close-keep' };
      }
      if (liveFp === entry.old && parkedIsOurs) {
        // A completed park-restore that stopped before the journal archived:
        // the preserved guide is live and our parked artifact is retained.
        return { entry, live, captured, action: 'none' };
      }
      // An edited or foreign parked object alongside a different live guide
      // must never be closed silently; keep both and report the paths.
      fail(`Interrupted-install recovery cannot close with the parked guide at ${parkedGuide} and a different live guide at ${live}; `
        + `both are preserved; restore consistent bytes, then rerun the installer; the journal remains at ${journalPath}.`);
    }
    // Live is missing: restore the actual parked editor bytes, or resume the
    // captured-old restore below when the parked object is our own.
    if (!parkedIsOurs) {
      // The parked object is the actual concurrent edit: restore that real
      // file itself, retain the backup, and report the concurrent edit.
      notes.push(`The concurrent guide edit parked at ${parkedGuide} was restored to ${live}; only the interrupted install's own work was rolled back.`);
      return { entry, live, captured, action: 'restore-link', source: parkedGuide, required: parkedFp };
    }
    if (entry.old === null) return { entry, live, captured, action: 'none' };
    // Our own parked guide with a prior guide: the captured-old restore
    // below applies unchanged.
  }
  if (liveFp === null) {
    if (entry.old === null) return { entry, live, captured, action: 'none' };
    if (capturedFp === null) {
      refuse(`the prior guide was moved to ${captured} but that file is missing`);
    }
    if (capturedFp === entry.old) {
      return { entry, live, captured, action: 'restore-link', source: captured, required: entry.old };
    }
    if (allSkillsOld) {
      // A concurrent save just before the capture: this actual file is what
      // was live, so restoration puts it back unchanged.
      notes.push(`The concurrent guide change captured at ${captured} was preserved and restored; only the interrupted install's own work was rolled back.`);
      return { entry, live, captured, action: 'restore-link', source: captured, required: capturedFp };
    }
    refuse(`the captured guide at ${captured} does not match the preserved bytes and some skills are not at their preserved state`);
  }
  if (liveFp === entry.old) return { entry, live, captured, action: 'none' };
  const liveInfo = await lstat(live, { bigint: true });
  const ours = String(liveInfo.dev) === entry.dev && String(liveInfo.ino) === entry.ino;
  if (liveFp === entry.next && ours) {
    if (entry.old !== null) {
      if (capturedFp !== entry.old) {
        refuse(`the published guide must be parked, but the captured guide at ${captured} does not match the preserved bytes`);
      }
      return { entry, live, captured, action: 'park-restore', required: entry.old };
    }
    return { entry, live, captured, action: 'park-restore', required: null };
  }
  // An unexpected regular live guide — editor bytes, or our bytes on another
  // inode — is never ours to move: keep it untouched and roll back only the
  // independently verified skills, whatever their generation state. Nothing
  // writes to the guide here, and missing or edited required directory
  // backups already failed closed in the directory preflight above.
  notes.push(`The concurrent guide at ${live} was preserved untouched; only the interrupted install's own work was rolled back.`);
  return { entry, live, captured, action: 'close-keep' };
}

// Guide mutation, run after every directory mutation. Every live write is an
// atomic no-replace hard link or an atomic move of our own verified object;
// an unexpected state stops with the journal retained and both copies
// preserved.
async function mutateGuide(decision, context) {
  const { entry, live, captured, action, required, source } = decision;
  const { scratch, backup, journalPath, parkChecks } = context;
  const stop = (why) => fail(
    `Interrupted-install recovery stopped at the guide: ${why}. `
      + `Both copies are preserved (live ${live}, captured ${captured}; stage ${scratch}, backup ${backup}); `
      + `restore consistent bytes, then rerun the installer; the journal remains at ${journalPath}.`,
  );
  if (action === 'none' || action === 'close-keep') return;
  if (action === 'restore-link') {
    // The chosen source is either the captured prior guide or the actual
    // parked editor object; its exact fingerprint was required at preflight.
    if ((await planFingerprint(live, false)) !== null) stop(`a new guide appeared at ${live} while restoring`);
    if ((await planFingerprint(source, false)) !== required) stop(`the restore source at ${source} changed`);
    try {
      await link(source, live);
    } catch (error) {
      if (error.code === 'EEXIST') stop(`an existing guide at ${live} cannot be overwritten`);
      throw error;
    }
    return;
  }
  // park-restore: move our own verified publication aside, confirm the parked
  // object is still the one we checked, then restore the preserved bytes by
  // a no-replace link when there are any.
  const liveFp = await planFingerprint(live, false);
  const liveInfo = liveFp === null ? null : await lstat(live, { bigint: true });
  const ours = liveInfo !== null
    && String(liveInfo.dev) === entry.dev && String(liveInfo.ino) === entry.ino;
  if (liveFp !== entry.next || !ours) stop(`the published guide at ${live} changed`);
  if (required !== null && (await planFingerprint(captured, false)) !== required) {
    stop(`the captured guide at ${captured} changed`);
  }
  // Park into a fresh, unique private directory inside this transaction's own
  // backup: mkdtemp's never-used namespace (mode 0700 by facility) makes the
  // rename atomic with no destination to clobber. The legacy fixed/UUID
  // parked names are never written, renamed onto, or deleted.
  const parkDir = await mkdtemp(path.join(backup, GUIDE_PARK_PREFIX));
  const parked = path.join(parkDir, 'AGENTS.md');
  await rename(live, parked);
  const parkedInfo = await lstat(parked, { bigint: true });
  const parkedFp = await planFingerprint(parked, false);
  const intact = parkedFp === entry.next
    && String(parkedInfo.dev) === entry.dev && String(parkedInfo.ino) === entry.ino;
  if (!intact) {
    // The parked object changed after the check: keep it; put the actual
    // object back no-replace when live is absent, otherwise keep both.
    if ((await planFingerprint(live, false)) === null) {
      try {
        await link(parked, live);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    stop(`the parked guide at ${parked} changed after it was checked`);
  }
  // Remember the exact verified parked object for the final check before the
  // journal is archived.
  parkChecks.push({
    park: parked, live, fp: parkedFp,
    dev: String(parkedInfo.dev), ino: String(parkedInfo.ino),
  });
  if (required !== null) {
    try {
      await link(captured, live);
    } catch (error) {
      if (error.code === 'EEXIST') stop(`an existing guide at ${live} cannot be overwritten`);
      throw error;
    }
  }
}

// Early entry point: when — and only when — an active plan exists, take the
// exclusive lock and roll it back before the caller fetches or inspects any
// source. Without a plan nothing is created: no home, project, or lock dirs.
async function recoverAbandonedTransaction(opencode, expectedKind) {
  if (!(await activePlanExists(opencode))) return false;
  const release = await writeExclusiveLock(opencode);
  try {
    if (await activePlanExists(opencode)) await recoverPending(opencode, expectedKind);
    return true;
  } finally {
    await release();
  }
}

// The same recovery for a caller that already holds the exclusive lock.
async function recoverUnderLock(opencode, expectedKind) {
  if (await activePlanExists(opencode)) await recoverPending(opencode, expectedKind);
}

// Runs the standard rollback after a failed promotion and shapes the error:
// rollback success is reported with its artifact path, rollback failure names
// the action needed and keeps both causes. Rollback errors are never
// swallowed.
async function rollbackAfterFailure(opencode, backup, error, expectedKind) {
  try {
    await recoverPending(opencode, expectedKind);
    return new Error(`Install failed; rollback succeeded. Recovery files retained under ${backup}. ${error.message}`);
  } catch (rollbackError) {
    return new Error(`Install failed and rollback could not complete; manual action needed: ${rollbackError.message} Original failure: ${error.message}`);
  }
}

// Promotion primitives shared by the project and global installs so the
// capture-and-publish mechanics are identical. Each validates the staged bytes
// and identity and the live destination immediately before touching the live
// name, and never overwrites an unexpected state; any throw is rolled back by
// the caller's transaction.
async function promoteStagedGuide({ entry, live, captured, stage, originalBytes, label = 'Root AGENTS.md' }) {
  // Validate the staged guide's exact bytes and its recorded identity before
  // touching the live name.
  const stagedGuide = await readRegularFile(stage);
  if (sha256Hex(stagedGuide) !== entry.next) {
    throw new Error(`Staged guide changed before publication: ${stage}`);
  }
  const stageInfo = await lstat(stage, { bigint: true });
  if (String(stageInfo.dev) !== entry.dev || String(stageInfo.ino) !== entry.ino) {
    throw new Error(`Staged guide identity changed before publication: ${stage}`);
  }
  // Initial live recheck against the exact original bytes.
  const beforeReplace = await readRegularFile(live, true);
  const stable = originalBytes === null
    ? beforeReplace === null
    : beforeReplace !== null && beforeReplace.equals(originalBytes);
  if (!stable) throw new Error(`${label} changed before replacement: ${live}`);
  if (entry.old !== null) {
    // Capture the actual current live guide with one atomic move (no copy, no
    // replace), then require it to be the preserved object before publishing.
    await renameToAbsent(live, captured, 'Captured guide');
    const capturedInfo = await lstat(captured);
    if (!capturedInfo.isFile() || capturedInfo.isSymbolicLink()) {
      throw new Error(`Captured guide is not a regular file: ${captured}`);
    }
    if (sha256Hex(await readFile(captured)) !== entry.old) {
      throw new Error(`Captured guide at ${captured} does not match the preserved bytes; the concurrent change is preserved there`);
    }
  }
  // Atomic no-replace publication: hard link fails if any live name exists,
  // and there is no copying fallback that could overwrite.
  try {
    await link(stage, live);
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new Error(`${label} appeared before publication; nothing was replaced at ${live}`);
    }
    throw new Error(`Could not publish the staged guide by hard link at ${live}: ${error.message}`);
  }
}

async function promoteStagedSkill({ entry, live, staged, backupDir }) {
  // Observed live must match the recorded old fingerprint (or be missing), and
  // the staged copy must match next, before promotion.
  const liveFp = await planFingerprint(live, true);
  if (liveFp !== entry.old) throw new Error(`Install target changed during preflight: ${live}`);
  const stagedFp = await planFingerprint(staged, true);
  if (stagedFp !== entry.next) throw new Error(`Staged content changed for ${entry.id}: ${staged}`);
  if (entry.old !== null) await renameToAbsent(live, path.join(backupDir, entry.id), `Saved copy of ${entry.id}`);
  await rename(staged, live);
}

async function installProject({ projectPath, source, repo, packRoot }) {
  const project = await realpath(path.resolve(projectPath || process.cwd()));
  if (project === path.parse(project).root) fail('Refusing to treat the filesystem root as the project directory.');
  await assertNoSymlinkComponents(project, { allowMissing: false });
  if (!(await stat(project)).isDirectory()) fail(`Project path is not a directory: ${project}`);
  const opencode = path.join(project, '.opencode');
  const skillsDest = path.join(opencode, 'skills');
  const agentsPath = path.join(project, 'AGENTS.md');
  // Roll back any interrupted transaction before the CLAUDE check, the source
  // fetch, or the no-op decision; without a plan this creates nothing.
  await recoverAbandonedTransaction(opencode, 'project');
  await checkClaudeConflict(project, agentsPath);
  // A prepared pack root (the verified cache snapshot) bypasses source
  // selection entirely; everything below runs the existing project protections.
  const resolvedSource = packRoot ? null : await selectSource(source, repo);
  const prepared = packRoot ? { packRoot, cleanup: async () => {} } : await prepareSource({ source: resolvedSource, repo });
  let lockRelease;
  try {
    let bundle;
    try {
      bundle = await validatePack(prepared.packRoot);
    } catch (error) {
      if (resolvedSource === 'cache') {
        throw new Error(`${error.message} The saved cache may predate this bundle; rerun installer --mode legacy-bootstrap to refresh it.`);
      }
      throw error;
    }
    const agentsBytes = await readRegularFile(agentsPath, true);
    const section = bundle.sourceGuide.slice(bundle.sourceGuide.indexOf(BEGIN), bundle.sourceGuide.indexOf(END) + END.length);
    // Decode strictly: writing back a lossy decode would silently replace a
    // recipient's non-UTF-8 bytes (DA-007). Refuse instead of corrupting.
    let existingGuide = '';
    if (agentsBytes) {
      try {
        // ignoreBOM keeps a leading U+FEFF in the decoded string so it
        // round-trips; the default strips it and would silently drop the BOM.
        existingGuide = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(agentsBytes);
      } catch {
        fail(`Root AGENTS.md is not valid UTF-8: ${agentsPath}. Convert it to UTF-8 and rerun; nothing was changed.`);
      }
    }
    const desiredGuide = managedGuide(existingGuide, section);
    await assertNoSymlinkComponents(opencode);
    await assertNoSymlinkComponents(skillsDest);
    const oldFingerprints = new Map();
    const changed = [];
    for (const { id, dir } of bundle.skills) {
      await assertNoPortableNameCollision(skillsDest, id);
      const dest = path.join(skillsDest, id);
      const old = await assertOwnedAndUnmodified(dest);
      oldFingerprints.set(id, old);
      if (old === null || old !== await treeDigest(dir)) changed.push({ id, dir });
    }
    const guideChanged = !agentsBytes || !agentsBytes.equals(Buffer.from(desiredGuide));
    if (changed.length === 0 && !guideChanged) {
      // Nothing to write, so no lock or staging churn: report and exit.
      console.log(`Up to date: ${bundle.skills.length} skill(s) in ${skillsDest}; ${agentsPath} unchanged.`);
      return;
    }
    await ensureDir(opencode);
    lockRelease = await writeExclusiveLock(opencode);
    // A concurrent writer may have left an active plan since the early check.
    await recoverUnderLock(opencode, 'project');
    await ensureDir(skillsDest);
    // Recheck guards under the exclusive lock before any live write.
    await checkClaudeConflict(project, agentsPath);
    for (const { id, dir } of bundle.skills) {
      const dest = path.join(skillsDest, id);
      const observed = await assertOwnedAndUnmodified(dest);
      if ((observed !== null) !== (oldFingerprints.get(id) !== null)) fail(`Install target changed during preflight: ${dest}`);
      await assertNoPortableNameCollision(skillsDest, id);
      if (changed.some((item) => item.id === id)) {
        // Exact old-fingerprint recheck under the lock, not just existence.
        if (observed !== oldFingerprints.get(id)) fail(`Install target changed during preflight: ${dest}`);
      } else if (observed !== null && await treeDigest(dir) !== observed) {
        fail(`Install target changed during preflight: ${dest}`);
      }
    }
    const currentAgents = await readRegularFile(agentsPath, true);
    const sameAgents = agentsBytes === null
      ? currentAgents === null
      : currentAgents !== null && currentAgents.equals(agentsBytes);
    if (!sameAgents) fail(`Root AGENTS.md changed during preflight: ${agentsPath}`);
    const scratch = path.join(opencode, `.hyperframes-stage-${randomUUID()}`);
    await ensureDir(scratch);
    const stageSkills = path.join(scratch, 'skills');
    if (changed.length) await ensureDir(stageSkills);
    const stagedDigests = new Map();
    for (const { id, dir } of changed) {
      const staged = path.join(stageSkills, id);
      await copyTree(dir, staged);
      // One verified staged digest feeds both the receipt and the plan.
      const stagedDigest = await treeDigest(staged);
      await writeReceipt(staged, stagedDigest);
      stagedDigests.set(id, stagedDigest);
    }
    const agentsStage = guideChanged ? path.join(scratch, 'AGENTS.md') : null;
    const agentsInfo = await lstat(agentsPath).catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error));
    if (agentsStage) {
      await writeFile(agentsStage, desiredGuide, { flag: 'wx', mode: agentsInfo ? agentsInfo.mode & 0o777 : 0o644 });
      // The published hard link inherits the stage's permissions: keep the
      // old guide's exact mode (writeFile's mode is umask-masked); a brand
      // new guide keeps the baseline writeFile mode.
      if (agentsInfo && process.platform !== 'win32') await chmod(agentsStage, agentsInfo.mode & 0o777);
    }
    const backup = path.join(opencode, `.hyperframes-backup-${randomUUID()}`);
    await ensureDir(backup);
    // The guide entry leads the plan and is promoted first, before any skill
    // is touched. It records the staged file's identity as decimal digit
    // strings so recovery can prove our own publication by the same inode
    // even after the staged name is gone. The live guide itself is captured
    // by an atomic move at promotion time, never pre-copied from a possibly
    // re-edited buffer.
    const entries = [];
    if (agentsStage) {
      const stageInfo = await lstat(agentsStage, { bigint: true });
      if (!stageInfo.isFile()) fail(`Staged guide is not a regular file: ${agentsStage}`);
      entries.push({
        id: 'AGENTS.md',
        old: agentsBytes ? sha256Hex(agentsBytes) : null,
        next: sha256Hex(Buffer.from(desiredGuide)),
        dev: String(stageInfo.dev),
        ino: String(stageInfo.ino),
      });
    }
    for (const { id } of changed) {
      entries.push({ id, old: oldFingerprints.get(id), next: stagedDigests.get(id) });
    }
    await savePlan(opencode, scratch, {
      version: PLAN_VERSION,
      kind: 'project',
      scratch: path.basename(scratch),
      backup: path.basename(backup),
      entries,
    });
    try {
      for (const entry of entries) {
        if (entry.id === 'AGENTS.md') {
          await promoteStagedGuide({
            entry, live: agentsPath, captured: path.join(backup, 'AGENTS.md'), stage: agentsStage, originalBytes: agentsBytes,
          });
          continue;
        }
        const dest = path.join(skillsDest, entry.id);
        const staged = path.join(stageSkills, entry.id);
        await promoteStagedSkill({ entry, live: dest, staged, backupDir: backup });
      }
      await renameToAbsent(
        path.join(opencode, JOURNAL_NAME), path.join(backup, 'committed-transaction.json'),
        'Committed transaction record',
      );
    } catch (error) {
      throw await rollbackAfterFailure(opencode, backup, error, 'project');
    }
    console.log(`Installed or refreshed ${changed.length} skill(s) into ${skillsDest}`);
    console.log(`${guideChanged ? 'Updated' : 'Unchanged'} ${agentsPath}`);
    console.log(`Recoverable staging/backup retained at ${scratch} and ${backup}`);
  } finally {
    if (lockRelease) await lockRelease();
    await prepared.cleanup();
  }
}

// A template that still uses the legacy {{INSTALLER_PATH}} token embeds the
// raw path in a shell command line, so it only represents a conservative
// character set. POSIX checks the path as-is; Windows checks with backslashes
// read as slashes, and the substitution keeps the original literal path. A
// rejected path must fail here instead of becoming a broken command line.
const LEGACY_SAFE_PATH = /^[A-Za-z0-9 _./:-]+$/u;

function legacyInstallerPath(launcherPath) {
  const checked = process.platform === 'win32' ? launcherPath.replaceAll('\\', '/') : launcherPath;
  if (!LEGACY_SAFE_PATH.test(checked)) {
    fail(`Legacy bootstrap template cannot safely represent this launcher path: ${JSON.stringify(launcherPath)}. It embeds the path raw in a shell command, which these characters would break. Use the bundled installer or a newer source whose bootstrap template passes the path as JSON or base64 data.`);
  }
  return launcherPath;
}

async function installBootstrap({ repo }) {
  const dest = await bootstrapRoot(await homeDirectory());
  const opencode = path.dirname(path.dirname(dest));
  // Roll back any interrupted transaction before the source fetch and before
  // checking destination ownership; without a plan this creates nothing.
  await recoverAbandonedTransaction(opencode, 'bootstrap');
  const prepared = await prepareSource({ source: repo ? 'online' : await selectSource(), repo });
  try {
    const bundle = await validatePack(prepared.packRoot);
    const bootstrapDir = path.join(path.dirname(prepared.packRoot), 'bootstrap');
    let template;
    try {
      await assertNoSymlinkComponents(bootstrapDir, { allowMissing: false });
      template = await readRegularFile(path.join(bootstrapDir, 'SKILL.md'));
    } catch (error) {
      if (error.code === 'ENOENT') fail('Missing bootstrap/SKILL.md beside pack.');
      throw error;
    }
    if (!template) fail('Missing bootstrap/SKILL.md beside pack.');
    const skillsRoot = path.dirname(dest);
    await assertNoSymlinkComponents(opencode);
    await assertNoPortableNameCollision(skillsRoot, path.basename(dest));
    const oldFingerprint = await assertOwnedAndUnmodified(dest);
    const existedBefore = oldFingerprint !== null;
    const launcherPath = path.join(dest, 'install.mjs');
    // One replacer pass: substituted data is never rescanned and never
    // interpreted as a replacement pattern. The base64 token is the stock
    // shell route's data (it contains no shell-significant characters); the
    // JSON token is for tools that pass an executable and argv separately;
    // the legacy token stays a literal path only for safe destinations.
    const tokens = new Map([
      ['{{INSTALLER_PATH_BASE64}}', () => Buffer.from(launcherPath, 'utf8').toString('base64')],
      ['{{INSTALLER_PATH_JSON}}', () => JSON.stringify(launcherPath)],
      ['{{INSTALLER_PATH}}', () => legacyInstallerPath(launcherPath)],
    ]);
    const skillText = template.toString('utf8')
      .replace(/\{\{INSTALLER_PATH(?:_BASE64|_JSON)?\}\}/gu, (token) => tokens.get(token)());
    const launcherBytes = await readFile(SELF);
    const packEntries = await collectTree(prepared.packRoot);
    const desired = await digestEntries([
      { rel: 'SKILL.md', content: Buffer.from(skillText) },
      { rel: 'install.mjs', content: launcherBytes },
      ...packEntries.map(({ rel, file }) => ({ rel: `.cache/pack/${rel}`, file })),
    ]);
    if (existedBefore && await receiptDigest(dest) === desired) {
      console.log(`Up to date: global bootstrap at ${dest}`);
      return;
    }
    await ensureDir(opencode);
    const release = await writeExclusiveLock(opencode);
    try {
      // A concurrent writer may have left an active plan since the early check.
      await recoverUnderLock(opencode, 'bootstrap');
      await ensureDir(skillsRoot);
      const observed = await planFingerprint(dest, true);
      if (observed !== oldFingerprint) fail(`Bootstrap target changed during preflight: ${dest}`);
      const scratch = path.join(opencode, `.hyperframes-bootstrap-stage-${randomUUID()}`);
      await ensureDir(scratch);
      const stage = path.join(scratch, BOOTSTRAP_ENTRY_ID);
      await ensureDir(stage);
      await writeFile(path.join(stage, 'SKILL.md'), skillText, { flag: 'wx' });
      await copyFile(SELF, path.join(stage, 'install.mjs'), fsConstants.COPYFILE_EXCL);
      const cache = path.join(stage, '.cache', 'pack');
      await copyTree(prepared.packRoot, cache);
      const stagedDigest = await treeDigest(stage);
      if (stagedDigest !== desired) fail('Bootstrap staging content did not match the validated bundle.');
      await writeReceipt(stage, stagedDigest);
      const backup = path.join(opencode, `.hyperframes-bootstrap-backup-${randomUUID()}`);
      await ensureDir(backup);
      const entries = [{ id: BOOTSTRAP_ENTRY_ID, old: oldFingerprint, next: stagedDigest }];
      await savePlan(opencode, scratch, {
        version: PLAN_VERSION,
        kind: 'bootstrap',
        scratch: path.basename(scratch),
        backup: path.basename(backup),
        entries,
      });
      try {
        const entry = entries[0];
        // Observed live must match the recorded old fingerprint (or be
        // missing), and the staged copy must match next, before promotion.
        const liveFp = await planFingerprint(dest, true);
        if (liveFp !== entry.old) throw new Error(`Bootstrap target changed during preflight: ${dest}`);
        const stagedFp = await planFingerprint(stage, true);
        if (stagedFp !== entry.next) throw new Error(`Staged bootstrap content changed: ${stage}`);
        if (entry.old !== null) {
          await renameToAbsent(dest, path.join(backup, BOOTSTRAP_ENTRY_ID), 'Saved previous bootstrap');
        }
        await rename(stage, dest);
        await renameToAbsent(
          path.join(opencode, JOURNAL_NAME), path.join(backup, 'committed-transaction.json'),
          'Committed transaction record',
        );
      } catch (error) {
        throw await rollbackAfterFailure(opencode, backup, error, 'bootstrap');
      }
      console.log(`Installed global bootstrap at ${dest}`);
      console.log(`Cached installer inputs at ${path.join(dest, '.cache', 'pack')}`);
      console.log(`Recoverable staging/backup retained at ${scratch}${existedBefore ? ` and ${backup}` : ''}`);
    } finally {
      await release();
    }
  } finally {
    await prepared.cleanup();
  }
}

// --- Option 2: installer skill and shared offline cache ----------------------
// The install-superreels launcher lives under the selected harness's
// user-global skills directory. Its pack cache is always the fixed
// `~/.agents/SuperReels` path, independent of the harness. The cache is
// generation-staged with an atomic pointer so a failed refresh keeps the
// previous verified copy usable.

// os.homedir() returns '' when HOME is set to an empty string, and a relative
// value when HOME is relative; path.resolve would then fold the "home" to the
// current working directory and silently install into whatever directory the
// installer was launched from (for example a checkout's source/). Refuse
// instead of guessing; nothing has been written when this runs.
function requireHomeDirectory(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    fail('Cannot determine an absolute home directory: os.homedir() is empty. Set HOME to your home path and rerun; nothing was written.');
  }
  if (!path.isAbsolute(raw)) {
    fail(`Refusing a non-absolute home directory (${JSON.stringify(raw)}): set HOME to an absolute path and rerun; nothing was written.`);
  }
  return raw;
}

async function homeDirectory() {
  return canonicalizeExistingPrefix(requireHomeDirectory(os.homedir()));
}

async function sameDirectory(left, right) {
  if (left === right) return true;
  try {
    const [a, b] = await Promise.all([stat(left, { bigint: true }), stat(right, { bigint: true })]);
    return a.dev === b.dev && a.ino === b.ino;
  } catch {
    return false;
  }
}

function resolveHarness(id) {
  const harness = HARNESS_DEFINITIONS.find((entry) => entry.id === id);
  if (!harness) fail(`Invalid --harness: ${id}. Choose ${HARNESS_IDS.join(', ')}.`);
  return harness;
}

async function harnessDestination(harness, home) {
  if (harness.canonicalAgents) return path.join(home, '.agents', 'skills', NEW_LAUNCHER_ID);
  if (harness.id === 'claude-code') {
    const override = process.env.CLAUDE_CONFIG_DIR;
    if (override !== undefined && override.trim() !== '') {
      if (!path.isAbsolute(override)) fail('CLAUDE_CONFIG_DIR must be an absolute path when set.');
      return path.join(override, 'skills', NEW_LAUNCHER_ID);
    }
    return path.join(home, '.claude', 'skills', NEW_LAUNCHER_ID);
  }
  fail(`Unsupported harness: ${harness.id}`);
}

async function pickHarness(home) {
  if (!process.stdin.isTTY) {
    fail(`--mode bootstrap needs --harness ${HARNESS_IDS.join('|')} when stdin is not a TTY. `
      + 'Use --mode legacy-bootstrap to repair the older installer skill. No files were written.');
  }
  const lines = ['Choose the harness that should host the install-superreels skill:'];
  for (const [index, harness] of HARNESS_DEFINITIONS.entries()) {
    lines.push(`  ${index + 1}) ${harness.displayName} — ${await harnessDestination(harness, home)}`);
  }
  lines.push(`Choose 1, 2, or ${HARNESS_DEFINITIONS.length}: `);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await new Promise((resolve) => {
      rl.question(lines.join('\n'), resolve);
      rl.on('close', () => resolve(''));
    });
    const index = Number(answer.trim());
    if (!Number.isInteger(index) || index < 1 || index > HARNESS_DEFINITIONS.length) {
      fail('Invalid selection (or input closed); no files were written.');
    }
    return HARNESS_DEFINITIONS[index - 1];
  } finally {
    rl.close();
  }
}

async function cacheRootPath(home) {
  return path.join(home, '.agents', 'SuperReels');
}

function cacheMarkerPath(root) { return path.join(root, CACHE_MARKER_NAME); }
function cacheCurrentPath(root) { return path.join(root, CACHE_CURRENT_NAME); }
function cacheGenerationsPath(root) { return path.join(root, 'generations'); }

// Reads a shipped package version beside a pack (no execution). A missing or
// malformed manifest is not fatal and yields null.
async function readBundledRelease(packRoot) {
  try {
    const bytes = await readRegularFile(path.join(path.dirname(packRoot), 'package.json'), true);
    if (!bytes) return null;
    const parsed = JSON.parse(bytes.toString('utf8'));
    return typeof parsed.version === 'string' && parsed.version.trim() !== '' ? parsed.version.trim() : null;
  } catch {
    return null;
  }
}

function describeCacheMeta(meta) {
  const release = meta.release ? `, release ${meta.release}` : '';
  return meta.revision ? `git revision ${meta.revision}${release}` : `content ${meta.contentId}${release}`;
}

async function ensureCacheRoot(root) {
  const existing = await lstat(root).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (existing) {
    if (existing.isSymbolicLink() || !existing.isDirectory()) fail(`SuperReels cache path is not a regular directory: ${root}`);
    await assertNoSymlinkComponents(root, { allowMissing: false });
    const marker = await readRegularFile(cacheMarkerPath(root), true);
    if (!marker) fail(`Refusing to use the unmanaged cache directory at ${root} (missing ${CACHE_MARKER_NAME}); move it aside and rerun.`);
    let parsed;
    try { parsed = JSON.parse(marker.toString('utf8')); } catch {
      fail(`SuperReels cache at ${root} is damaged (invalid ${CACHE_MARKER_NAME}); move it aside and rerun.`);
    }
    if (parsed.version !== CACHE_MARKER.version || parsed.kind !== CACHE_MARKER.kind) {
      fail(`SuperReels cache at ${root} is damaged (unexpected ${CACHE_MARKER_NAME}); move it aside and rerun.`);
    }
    return;
  }
  const parent = path.dirname(root);
  await ensureDir(parent);
  await assertNoPortableNameCollision(parent, path.basename(root));
  const stage = path.join(parent, `.SuperReels-stage-${randomUUID()}`);
  await ensureDir(stage);
  await writeFile(cacheMarkerPath(stage), `${JSON.stringify(CACHE_MARKER)}\n`, { flag: 'wx', mode: 0o600 });
  try {
    await rename(stage, root);
  } catch {
    const now = await lstat(root).catch(() => null);
    if (!now) fail(`Could not create the SuperReels cache at ${root}.`);
    await ensureCacheRoot(root);
  }
}

function validateCachePointer(raw, root) {
  const bad = (why) => fail(`SuperReels cache at ${root} is damaged (${why}); move it aside and rerun.`);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) bad('invalid pointer');
  if (raw.version !== 1 || raw.kind !== 'superreels-cache') bad('unsupported pointer version');
  if (typeof raw.generation !== 'string' || !UUID_PATTERN.test(raw.generation)) bad('invalid generation id');
  if (!(raw.revision === null || (typeof raw.revision === 'string' && GIT_REVISION_PATTERN.test(raw.revision)))) bad('invalid revision');
  if (!['git-head', 'content-sha256'].includes(raw.revisionKind)) bad('invalid revision kind');
  if (raw.revisionKind === 'git-head' && raw.revision === null) bad('missing git revision');
  if (raw.revisionKind === 'content-sha256' && raw.revision !== null) bad('unexpected git revision');
  if (typeof raw.contentId !== 'string' || !CONTENT_ID_PATTERN.test(raw.contentId)) bad('invalid content id');
  if (typeof raw.upstream !== 'string' || raw.upstream.trim() === '') bad('invalid upstream');
  if (!['git', 'bundled', 'legacy'].includes(raw.source)) bad('invalid source');
  if (!(raw.release === null || (typeof raw.release === 'string' && raw.release.trim() !== ''))) bad('invalid release');
  if (typeof raw.generationDigest !== 'string' || !SHA256_PATTERN.test(raw.generationDigest)) bad('invalid generation digest');
  return raw;
}

// Verifies the marker, current pointer, generation receipt, metadata, the
// guide, and every nested regular file. Returns null when the cache root does
// not exist; every other inconsistency throws with an actionable message.
async function inspectCache(root) {
  const info = await lstat(root).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (!info) return null;
  if (info.isSymbolicLink() || !info.isDirectory()) fail(`SuperReels cache path is not a regular directory: ${root}`);
  await assertNoSymlinkComponents(root, { allowMissing: false });
  const markerBytes = await readRegularFile(cacheMarkerPath(root), true);
  if (!markerBytes) fail(`Refusing to use the unmanaged cache directory at ${root} (missing ${CACHE_MARKER_NAME}); move it aside and rerun.`);
  let marker;
  try { marker = JSON.parse(markerBytes.toString('utf8')); } catch {
    fail(`SuperReels cache at ${root} is damaged (invalid ${CACHE_MARKER_NAME}); move it aside and rerun.`);
  }
  if (marker.version !== CACHE_MARKER.version || marker.kind !== CACHE_MARKER.kind) {
    fail(`SuperReels cache at ${root} is damaged (unexpected ${CACHE_MARKER_NAME}); move it aside and rerun.`);
  }
  const currentBytes = await readRegularFile(cacheCurrentPath(root), true);
  if (!currentBytes) fail(`SuperReels cache at ${root} has no ${CACHE_CURRENT_NAME}; run --mode bootstrap to populate it.`);
  let raw;
  try { raw = JSON.parse(currentBytes.toString('utf8')); } catch {
    fail(`SuperReels cache at ${root} is damaged (invalid ${CACHE_CURRENT_NAME}); move it aside and rerun.`);
  }
  const pointer = validateCachePointer(raw, root);
  const generationDir = path.join(cacheGenerationsPath(root), pointer.generation);
  const generationInfo = await lstat(generationDir).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (!generationInfo) fail(`SuperReels cache is missing its current generation ${pointer.generation} at ${generationDir}; run --mode bootstrap.`);
  await assertNoSymlinkComponents(generationDir, { allowMissing: false });
  const generationDigest = await assertOwnedAndUnmodified(generationDir);
  if (!generationDigest) fail(`SuperReels cache generation is missing at ${generationDir}; run --mode bootstrap.`);
  if (generationDigest !== pointer.generationDigest) {
    fail(`SuperReels cache at ${root} is damaged (generation digest mismatch); move it aside and rerun.`);
  }
  const metaBytes = await readRegularFile(path.join(generationDir, 'meta.json'), true);
  if (!metaBytes) fail(`SuperReels cache generation at ${generationDir} is missing meta.json; run --mode bootstrap.`);
  let meta;
  try { meta = JSON.parse(metaBytes.toString('utf8')); } catch {
    fail(`SuperReels cache generation at ${generationDir} has invalid meta.json; move it aside and rerun.`);
  }
  for (const field of ['generation', 'revision', 'revisionKind', 'contentId', 'upstream', 'source', 'release']) {
    if ((meta[field] ?? null) !== (pointer[field] ?? null)) {
      fail(`SuperReels cache at ${root} is damaged (${field} metadata mismatch); move it aside and rerun.`);
    }
  }
  const packRoot = path.join(generationDir, 'pack');
  await validatePack(packRoot);
  return { root, generationDir, packRoot, meta: pointer };
}

async function createCacheGeneration({ root, packRoot, meta }) {
  await ensureCacheRoot(root);
  const generations = cacheGenerationsPath(root);
  await ensureDir(generations);
  const generation = randomUUID();
  const stage = path.join(generations, `.stage-${generation}`);
  await ensureDir(stage);
  const stagedPack = path.join(stage, 'pack');
  await copyTree(packRoot, stagedPack);
  // Revalidate the staged copy against the pre-copy metadata: a partial or
  // stale copy must never receive a self-consistent receipt for the wrong
  // bytes. The selected generation's content id binds the staged regular-file
  // list and contents to what the caller verified.
  await validatePack(stagedPack);
  const stagedContentId = `sha256:${await treeDigest(stagedPack)}`;
  if (stagedContentId !== meta.contentId) {
    fail(`Staged SuperReels cache pack changed during staging (expected ${meta.contentId}, got ${stagedContentId}); nothing was published.`);
  }
  const fullMeta = { generation, ...meta };
  await writeFile(path.join(stage, 'meta.json'), `${JSON.stringify(fullMeta, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  const digest = await treeDigest(stage);
  await writeReceipt(stage, digest);
  const verified = await assertOwnedAndUnmodified(stage);
  if (verified !== digest) fail(`Staged SuperReels cache generation failed verification at ${stage}.`);
  const finalDir = path.join(generations, generation);
  await renameToAbsent(stage, finalDir, 'Cache generation');
  const pointer = { version: 1, kind: 'superreels-cache', generationDigest: digest, ...fullMeta };
  const temp = path.join(root, `.current-${generation}.json`);
  await writeFile(temp, `${JSON.stringify(pointer, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  await rename(temp, cacheCurrentPath(root));
  return { root, generationDir: finalDir, packRoot: path.join(finalDir, 'pack'), meta: pointer };
}

// Distinguishes an absent cache (null), an owned cache whose first generation
// has not been published yet (a bootstrap interrupted after the marker but
// before current.json), and a fully verified cache. Any unmanaged or damaged
// state throws, so retries never overwrite user-owned content.
async function cacheState(root) {
  const info = await lstat(root).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (!info) return null;
  if (info.isSymbolicLink() || !info.isDirectory()) fail(`SuperReels cache path is not a regular directory: ${root}`);
  await assertNoSymlinkComponents(root, { allowMissing: false });
  const markerBytes = await readRegularFile(cacheMarkerPath(root), true);
  if (!markerBytes) fail(`Refusing to use the unmanaged cache directory at ${root} (missing ${CACHE_MARKER_NAME}); move it aside and rerun.`);
  let marker;
  try { marker = JSON.parse(markerBytes.toString('utf8')); } catch {
    fail(`SuperReels cache at ${root} is damaged (invalid ${CACHE_MARKER_NAME}); move it aside and rerun.`);
  }
  if (marker.version !== CACHE_MARKER.version || marker.kind !== CACHE_MARKER.kind) {
    fail(`SuperReels cache at ${root} is damaged (unexpected ${CACHE_MARKER_NAME}); move it aside and rerun.`);
  }
  const currentBytes = await readRegularFile(cacheCurrentPath(root), true);
  if (!currentBytes) return { state: 'incomplete', root };
  return { state: 'ready', cache: await inspectCache(root) };
}

// Reads the existing legacy bootstrap tree only when it is owned, unmodified,
// and carries a complete valid pack. Seeds from a private verified snapshot
// taken under the legacy lock (refusing a pending legacy journal) so a
// concurrent legacy bootstrap cannot change the bytes mid-copy. Never writes
// to the legacy tree.
async function tryLegacySnapshot(home) {
  const root = await bootstrapRoot(home);
  const info = await lstat(root).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (!info || info.isSymbolicLink() || !info.isDirectory()) return null;
  const opencode = path.dirname(path.dirname(root));
  let release;
  try {
    await assertNoSymlinkComponents(root, { allowMissing: false });
    await assertOwnedAndUnmodified(root);
    if (await activePlanExists(opencode)) return null; // pending legacy journal
    release = await writeExclusiveLock(opencode);
    if (await activePlanExists(opencode)) return null; // started since preflight
    await assertOwnedAndUnmodified(root);
    const snapshotTemp = await realpath(await mkdtemp(path.join(os.tmpdir(), 'hyperframes-legacy-')));
    const snapshot = path.join(snapshotTemp, 'bootstrap');
    await copyTree(root, snapshot);
    await assertOwnedAndUnmodified(snapshot);
    const packRoot = path.join(snapshot, '.cache', 'pack');
    await validatePack(packRoot);
    console.log(`Legacy snapshot retained for this run at ${snapshotTemp}`);
    return { root, packRoot };
  } catch {
    return null;
  } finally {
    if (release) await release();
  }
}

async function prepareNewCacheSource({ repo, home }) {
  if (repo !== undefined) {
    validateCacheRepo(repo);
    const repoArg = /^https:\/\//iu.test(repo) ? repo : path.resolve(repo);
    const prepared = await prepareSource({ source: 'online', repo: repoArg, hardDeadline: true });
    return { ...prepared, source: 'git', release: null, upstream: prepared.upstream ?? repoArg };
  }
  const bundled = await bundledPackRoot();
  if (bundled) {
    return { packRoot: bundled, cleanup: async () => {}, revision: null, upstream: null, source: 'bundled', release: await readBundledRelease(bundled) };
  }
  const legacy = await tryLegacySnapshot(home);
  if (legacy) {
    return { packRoot: legacy.packRoot, cleanup: async () => {}, revision: null, upstream: null, source: 'legacy', release: null };
  }
  const prepared = await prepareSource({ source: 'online', hardDeadline: true });
  return { ...prepared, source: 'git', release: null, upstream: prepared.upstream ?? DEFAULT_REPO };
}

async function preflightLauncher(dest) {
  const skillsRoot = path.dirname(dest);
  const opencode = path.dirname(skillsRoot);
  await recoverAbandonedTransaction(opencode, 'bootstrap');
  await assertNoSymlinkComponents(opencode);
  await assertNoPortableNameCollision(skillsRoot, path.basename(dest));
  const oldFingerprint = await assertOwnedAndUnmodified(dest);
  return { dest, skillsRoot, opencode, oldFingerprint, existedBefore: oldFingerprint !== null };
}

async function renderLauncherSkill(dest) {
  const templatePath = path.join(path.dirname(SELF), 'bootstrap', 'SUPERREELS.md');
  let template;
  try {
    template = await readRegularFile(templatePath);
  } catch (error) {
    if (error.code === 'ENOENT') {
      fail(`Missing bootstrap/SUPERREELS.md at ${templatePath}. Run --mode bootstrap from a complete SuperReels checkout or npm distribution.`);
    }
    throw error;
  }
  const launcherPath = path.join(dest, 'install.mjs');
  const tokens = new Map([
    ['{{INSTALLER_PATH_BASE64}}', () => Buffer.from(launcherPath, 'utf8').toString('base64')],
    ['{{INSTALLER_PATH_JSON}}', () => JSON.stringify(launcherPath)],
    ['{{INSTALLER_PATH}}', () => legacyInstallerPath(launcherPath)],
  ]);
  const skillText = template.toString('utf8')
    .replace(/\{\{INSTALLER_PATH(?:_BASE64|_JSON)?\}\}/gu, (token) => tokens.get(token)());
  if (/\{\{INSTALLER_PATH/u.test(skillText)) fail('bootstrap/SUPERREELS.md left an unrendered installer token.');
  return skillText;
}

async function installLauncher({ dest, harness, skillText, guideBytes, preflight }) {
  const { skillsRoot, opencode, oldFingerprint, existedBefore } = preflight;
  const launcherBytes = await readFile(SELF);
  const desired = await digestEntries([
    { rel: 'SKILL.md', content: Buffer.from(skillText) },
    { rel: 'install.mjs', content: launcherBytes },
    { rel: 'guide/AGENTS.md', content: guideBytes },
  ]);
  if (existedBefore && await receiptDigest(dest) === desired) {
    console.log(`Up to date: SuperReels installer skill for ${harness.displayName} at ${dest}`);
    return;
  }
  await ensureDir(opencode);
  const release = await writeExclusiveLock(opencode);
  try {
    await recoverUnderLock(opencode, 'bootstrap');
    await ensureDir(skillsRoot);
    const observed = await planFingerprint(dest, true);
    if (observed !== oldFingerprint) fail(`Installer skill target changed during preflight: ${dest}`);
    const scratch = path.join(opencode, `.hyperframes-bootstrap-stage-${randomUUID()}`);
    await ensureDir(scratch);
    const stage = path.join(scratch, NEW_LAUNCHER_ID);
    await ensureDir(stage);
    await writeFile(path.join(stage, 'SKILL.md'), skillText, { flag: 'wx' });
    await copyFile(SELF, path.join(stage, 'install.mjs'), fsConstants.COPYFILE_EXCL);
    await ensureDir(path.join(stage, 'guide'));
    await writeFile(path.join(stage, 'guide', 'AGENTS.md'), guideBytes, { flag: 'wx' });
    const stagedDigest = await treeDigest(stage);
    if (stagedDigest !== desired) fail('Installer skill staging content did not match the validated bundle.');
    await writeReceipt(stage, stagedDigest);
    const backup = path.join(opencode, `.hyperframes-bootstrap-backup-${randomUUID()}`);
    await ensureDir(backup);
    const entries = [{ id: NEW_LAUNCHER_ID, old: oldFingerprint, next: stagedDigest }];
    await savePlan(opencode, scratch, {
      version: PLAN_VERSION, kind: 'bootstrap', scratch: path.basename(scratch), backup: path.basename(backup), entries,
    });
    try {
      const entry = entries[0];
      const liveFp = await planFingerprint(dest, true);
      if (liveFp !== entry.old) throw new Error(`Installer skill target changed during preflight: ${dest}`);
      const stagedFp = await planFingerprint(stage, true);
      if (stagedFp !== entry.next) throw new Error(`Staged installer skill content changed: ${stage}`);
      if (entry.old !== null) await renameToAbsent(dest, path.join(backup, NEW_LAUNCHER_ID), 'Saved previous installer skill');
      await rename(stage, dest);
      await renameToAbsent(
        path.join(opencode, JOURNAL_NAME), path.join(backup, 'committed-transaction.json'),
        'Committed transaction record',
      );
    } catch (error) {
      throw await rollbackAfterFailure(opencode, backup, error, 'bootstrap');
    }
    console.log(`Installed or refreshed the SuperReels installer skill for ${harness.displayName} at ${dest}`);
    console.log(`Recoverable staging/backup retained at ${scratch}${existedBefore ? ` and ${backup}` : ''}`);
  } finally {
    await release();
  }
}

async function installBootstrapSkill({ harness: harnessId, repo }) {
  const home = await homeDirectory();
  const harness = harnessId ? resolveHarness(harnessId) : await pickHarness(home);
  const dest = await harnessDestination(harness, home);
  const skillText = await renderLauncherSkill(dest);
  // Preflight the launcher destination first: a refused launcher must not
  // create or seed the cache.
  const launcher = await preflightLauncher(dest);
  const cacheRoot = await cacheRootPath(home);
  // A ready cache is verified and reused, never overwritten by bootstrap. An
  // owned-but-incomplete cache (marker published, no current pointer yet, e.g.
  // a crash between those two writes) is retried under the cache lock;
  // unmanaged or damaged state is refused before any write.
  const initialState = await cacheState(cacheRoot);
  let packRoot;
  let cacheMeta;
  if (initialState && initialState.state === 'ready') {
    packRoot = initialState.cache.packRoot;
    cacheMeta = initialState.cache.meta;
    if (repo !== undefined) {
      console.log(`Existing verified SuperReels cache at ${cacheRoot} was reused; --repo was not used to refresh it. Run --mode cache-refresh --revision <git-revision> to refresh.`);
    }
  } else {
    const source = await prepareNewCacheSource({ repo, home });
    try {
      await validatePack(source.packRoot);
      const contentId = `sha256:${await treeDigest(source.packRoot)}`;
      const meta = {
        revision: source.revision ?? null,
        revisionKind: source.revision ? 'git-head' : 'content-sha256',
        contentId,
        upstream: source.upstream ?? DEFAULT_REPO,
        source: source.source,
        release: source.release ?? null,
        createdAt: new Date().toISOString(),
      };
      await ensureCacheRoot(cacheRoot);
      const release = await writeExclusiveLock(cacheRoot);
      let created;
      let concurrent = false;
      try {
        // Re-probe under the lock: a concurrent bootstrap may have published a
        // pointer after our preflight. Reuse it rather than overwrite it.
        const locked = await cacheState(cacheRoot);
        if (locked && locked.state === 'ready') {
          created = locked.cache;
          concurrent = true;
        } else {
          created = await createCacheGeneration({ root: cacheRoot, packRoot: source.packRoot, meta });
        }
      } finally {
        await release();
      }
      packRoot = created.packRoot;
      cacheMeta = created.meta;
      if (concurrent) {
        console.log(`A concurrent bootstrap published the SuperReels cache at ${cacheRoot}; reusing it (${describeCacheMeta(cacheMeta)}).`);
      } else {
        console.log(`SuperReels cache populated at ${cacheRoot} (${describeCacheMeta(cacheMeta)})`);
        if (source.source === 'legacy') {
          console.log('Seeded the SuperReels cache from the verified legacy snapshot; the old install-hyperframes-skills launcher and receipt were left unchanged.');
        }
      }
    } finally {
      await source.cleanup?.();
    }
  }
  const bundle = await validatePack(packRoot);
  await installLauncher({ dest, harness, skillText, guideBytes: Buffer.from(bundle.sourceGuide, 'utf8'), preflight: launcher });
  console.log(`Using verified SuperReels cache at ${cacheRoot} (${describeCacheMeta(cacheMeta)})`);
}

// --- Skill-facing cache modes ------------------------------------------------

async function assertProjectAllowed(projectPath, confirmHome) {
  const project = await realpath(path.resolve(projectPath));
  const home = await homeDirectory();
  const isHome = await sameDirectory(project, home);
  if (isHome && confirmHome !== true) {
    fail(`Refusing to target the home directory (${project}). Show the target, get explicit confirmation, then pass --confirm-home.`);
  }
  return { project, home, isHome };
}

function safeUpstream(upstream) {
  if (typeof upstream !== 'string' || upstream.trim() === '') return DEFAULT_REPO;
  // Never echo the value: persisted metadata is untrusted and may carry
  // control characters or credentials.
  if (/[\x00-\x1f\x7f]/u.test(upstream) || upstream.startsWith('-')) {
    fail('Refusing unsafe cache upstream metadata (control characters or a leading dash).');
  }
  if (/^https:\/\//iu.test(upstream)) {
    let url;
    try { url = new URL(upstream); } catch {
      fail('Refusing invalid HTTPS cache upstream metadata.');
    }
    if (url.username || url.password || url.search || url.hash) {
      fail('Refusing cache upstream metadata with embedded credentials, a query, or a fragment.');
    }
    return upstream;
  }
  if (!path.isAbsolute(upstream)) {
    fail('Cache upstream metadata must be an HTTPS URL or an absolute path.');
  }
  return upstream;
}

// Validates a cache-bootstrap --repo before any clone or staging, without
// echoing the value. Local paths (including relative ones) keep their legacy
// compatibility; only the HTTPS form gets the stricter metadata rules.
function validateCacheRepo(repo) {
  if (/[\x00-\x1f\x7f]/u.test(repo)) fail('Refusing a --repo value with control characters.');
  if (/^https:\/\//iu.test(repo)) {
    let url;
    try { url = new URL(repo); } catch { fail('Invalid HTTPS --repo URL for the SuperReels cache.'); }
    if (url.username || url.password) fail('HTTPS --repo for the SuperReels cache cannot contain embedded credentials.');
    if (url.search) fail('HTTPS --repo for the SuperReels cache cannot contain query parameters.');
    if (url.hash) fail('HTTPS --repo for the SuperReels cache cannot contain a fragment.');
  }
  return repo;
}

// Read-only upstream check: `git ls-remote <upstream> HEAD`, bounded by a short
// deadline, with no prompts, credentials, or writes to the cache or project.
async function lsRemoteHead(upstream) {
  try {
    const output = await runGit(['ls-remote', '--', upstream, 'HEAD'], {
      timeoutMs: getUpdateCheckTimeoutMs(), label: 'Git update check', capture: true, hardDeadline: true,
    });
    const line = output.split('\n').map((value) => value.trim()).find((value) => value !== '');
    if (!line) return null;
    const match = /^([0-9a-f]{40}|[0-9a-f]{64})\tHEAD$/u.exec(line);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

async function resolveProject(projectPath) {
  const project = await realpath(path.resolve(projectPath));
  const home = await homeDirectory();
  process.stdout.write(`${JSON.stringify({ project, isHome: await sameDirectory(project, home) })}\n`);
}

async function cacheCheck({ project, confirmHome }) {
  await assertProjectAllowed(project, confirmHome);
  const home = await homeDirectory();
  const root = await cacheRootPath(home);
  let cache = null;
  let cacheError = null;
  try {
    cache = await inspectCache(root);
  } catch (error) {
    cacheError = error.message;
  }
  const upstream = safeUpstream(cache ? cache.meta.upstream : DEFAULT_REPO);
  const upstreamRev = await lsRemoteHead(upstream);
  const base = { cachePath: root, upstream: upstreamRev };
  let result;
  if (cacheError) {
    result = { status: 'unavailable', cached: null, cachedKind: null, source: null, cachedRelease: null, reason: 'invalid-cache', message: cacheError, ...base };
  } else if (!cache) {
    result = { status: 'unavailable', cached: null, cachedKind: null, source: null, cachedRelease: null, reason: 'no-valid-cache', ...base };
  } else {
    const { revision, revisionKind, contentId, source, release } = cache.meta;
    const common = { cached: revision ?? contentId, cachedKind: revisionKind, source, cachedRelease: release, ...base };
    if (upstreamRev === null) {
      result = { status: 'unavailable', reason: 'upstream-unreachable', ...common };
    } else if (revision !== null && revision === upstreamRev) {
      result = { status: 'current', ...common };
    } else {
      result = { status: 'different', reason: revision === null ? 'content-id-cache' : 'revision-differs', ...common };
    }
  }
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

async function cacheRefresh({ project, revision, confirmHome }) {
  await assertProjectAllowed(project, confirmHome);
  const home = await homeDirectory();
  const root = await cacheRootPath(home);
  const info = await lstat(root).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  const existing = info ? await inspectCache(root) : null;
  if (!existing) {
    fail(`No usable SuperReels cache at ${root} to refresh. Run --mode bootstrap first.`);
  }
  const upstream = safeUpstream(existing.meta.upstream);
  const gitTimeoutMs = getGitTimeoutMs();
  const tempRoot = await realpath(await mkdtemp(path.join(os.tmpdir(), 'hyperframes-refresh-')));
  const cloneDest = path.join(tempRoot, 'repo');
  await runGit(['clone', '--quiet', '--depth', '1', '--', upstream, cloneDest], { timeoutMs: gitTimeoutMs, hardDeadline: true });
  await assertNoSymlinkComponents(cloneDest, { allowMissing: false });
  const head = (await runGit(['-C', cloneDest, 'rev-parse', 'HEAD'], {
    timeoutMs: gitTimeoutMs, label: 'Git revision lookup', capture: true, hardDeadline: true,
  })).trim();
  if (head !== revision) {
    fail(`The upstream revision changed: approved ${revision}, but the fetch resolved to ${head}. Refusing to refresh; the existing cache is unchanged.`);
  }
  const packRoot = path.join(cloneDest, 'pack');
  await validatePack(packRoot);
  const contentId = `sha256:${await treeDigest(packRoot)}`;
  const meta = {
    revision: head, revisionKind: 'git-head', contentId, upstream, source: 'git', release: null, createdAt: new Date().toISOString(),
  };
  await ensureCacheRoot(root);
  const release = await writeExclusiveLock(root);
  let created = null;
  try {
    // Re-verify the live pointer under the lock: a concurrent refresh or an
    // out-of-band edit since the preflight must not be silently overwritten by
    // this stale run.
    const current = await inspectCache(root);
    if (!current) fail(`The SuperReels cache at ${root} disappeared before the refresh could publish. Rerun --mode bootstrap.`);
    if (current.meta.generation !== existing.meta.generation || current.meta.generationDigest !== existing.meta.generationDigest) {
      if (current.meta.revision === head) {
        console.log(`SuperReels cache at ${root} is already at git revision ${head}; no refresh was needed.`);
      } else {
        fail(`SuperReels cache changed while refreshing (now ${describeCacheMeta(current.meta)}); refusing to overwrite the newer state. Rerun the update check and refresh again.`);
      }
    } else {
      created = await createCacheGeneration({ root, packRoot, meta });
    }
  } finally {
    await release();
  }
  if (created) {
    console.log(`Refreshed SuperReels cache at ${root} to git revision ${head}`);
    console.log(`Verified cache generation ${created.meta.generation} (${describeCacheMeta(created.meta)})`);
  }
  console.log(`Source clone retained for this run at ${tempRoot}`);
}

async function cacheInstall({ project, confirmHome }) {
  const { project: canonicalProject } = await assertProjectAllowed(project, confirmHome);
  const home = await homeDirectory();
  const root = await cacheRootPath(home);
  const info = await lstat(root).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (!info) fail(`No SuperReels cache at ${root}. Run --mode bootstrap first.`);
  await inspectCache(root); // read-only preflight before any lock write
  const release = await writeExclusiveLock(root);
  let released = false;
  let snapshotPack;
  try {
    const cache = await inspectCache(root);
    if (!cache) fail(`No verified SuperReels cache at ${root}. Run --mode bootstrap first.`);
    const snapshotTemp = await realpath(await mkdtemp(path.join(os.tmpdir(), 'superreels-cache-')));
    const snapshot = path.join(snapshotTemp, 'generation');
    await copyTree(cache.generationDir, snapshot);
    const verified = await assertOwnedAndUnmodified(snapshot);
    if (verified !== cache.meta.generationDigest) {
      fail(`SuperReels cache snapshot failed verification at ${snapshot} (expected generation digest ${cache.meta.generationDigest}); nothing was installed.`);
    }
    snapshotPack = path.join(snapshot, 'pack');
    await validatePack(snapshotPack);
    console.log(`Cache snapshot retained for this run at ${snapshotTemp}`);
    await release();
    released = true;
  } finally {
    if (!released) await release();
  }
  await installProject({ projectPath: canonicalProject, packRoot: snapshotPack });
}

// --- Option 3: global multi-harness skill installer --------------------------
// Option 3 and `--mode global` share one flow: choose harnesses, then install
// the bundled eight skills and their managed guide into each selected
// harness's user-global destinations. The registry and the interactive picker
// live in sibling modules imported only on this path, so the installed
// launcher keeps working standalone. The fixed SuperReels cache and the legacy
// installer tree are never read or written here: the source is always the pack
// bundled beside install.mjs.

async function loadGlobalModule(name) {
  try {
    return await import(new URL(name, import.meta.url).href);
  } catch (error) {
    fail(`A global install needs the ${name} module beside this installer (expected at ${path.join(path.dirname(SELF), name)}). `
      + `This distribution is incomplete or the module failed to load: ${error.message} `
      + 'Run SuperReels from a complete checkout or npm package.');
  }
}

// True when `child` is `parent` itself or lives anywhere inside it.
function pathInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

// Narrows one registry entry to the shapes the plan can represent: an absolute
// harness anchor whose skills live in a `skills` directory, and an absolute
// guide whose basename is a supported global guide name. Duplicate ids must
// agree; anything else is refused before any path is read or written.
function validateHarnessEntry(entry, seen) {
  if (!entry || typeof entry !== 'object') fail('The global harness registry returned an invalid entry.');
  const { id, name, skillsDir, guidePath } = entry;
  if (typeof id !== 'string' || id.trim() === '') fail('A global harness registry entry has no id.');
  if (typeof name !== 'string' || name.trim() === '') fail(`The global harness entry ${id} has no display name.`);
  if (typeof skillsDir !== 'string' || !path.isAbsolute(skillsDir)) {
    fail(`The global harness entry ${id} must resolve an absolute global skills directory.`);
  }
  if (typeof guidePath !== 'string' || !path.isAbsolute(guidePath)) {
    fail(`The global harness entry ${id} must resolve an absolute global guide path.`);
  }
  const resolvedSkills = path.resolve(skillsDir);
  const resolvedGuide = path.resolve(guidePath);
  if (path.basename(resolvedSkills) !== 'skills') {
    fail(`The global harness entry ${id} must install skills into a "skills" directory: ${resolvedSkills}.`);
  }
  const guideName = path.basename(resolvedGuide);
  if (!supportedGlobalGuideNames().has(guideName)) {
    fail(`The global harness entry ${id} uses an unsupported global guide basename ${JSON.stringify(guideName)}; `
      + `supported names: ${[...supportedGlobalGuideNames()].join(', ')}.`);
  }
  const prior = seen.get(id);
  if (prior && (prior.skillsDir !== resolvedSkills || prior.guidePath !== resolvedGuide)) {
    fail(`The global harness registry returned conflicting destinations for ${id}.`);
  }
  const record = { id, name, skillsDir: resolvedSkills, guidePath: resolvedGuide, guideName };
  seen.set(id, record);
  return record;
}

// Deduplicates destinations independently: harnesses that share a skills
// directory become one skills job, and harnesses that share a guide path
// become one guide job (which may sit at a different anchor, as Antigravity's
// skills and guide do). Jobs can share an anchor/lock and still run as separate
// transactions.
function planGlobalJobs(chosen) {
  const skillGroups = new Map();
  const guideGroups = new Map();
  for (const entry of chosen) {
    const anchor = path.dirname(entry.skillsDir);
    let group = skillGroups.get(anchor);
    if (!group) {
      group = { type: 'skills', anchor, skillsDir: entry.skillsDir, harnesses: [] };
      skillGroups.set(anchor, group);
    }
    if (!group.harnesses.includes(entry)) group.harnesses.push(entry);

    const guideAnchor = path.dirname(entry.guidePath);
    let guide = guideGroups.get(entry.guidePath);
    if (!guide) {
      guide = { type: 'guide', anchor: guideAnchor, guidePath: entry.guidePath, guideName: entry.guideName, harnesses: [] };
      guideGroups.set(entry.guidePath, guide);
    }
    if (!guide.harnesses.includes(entry)) guide.harnesses.push(entry);
  }
  const list = [...skillGroups.values(), ...guideGroups.values()];
  const anchors = [...new Set(list.map((job) => job.anchor))];
  return { list, anchors };
}

// Option 3 must leave both caches alone even when an environment override
// points a harness at them. Refuse any destination that is one of the caches
// or lies inside one; an anchor that merely has a cache as an unrelated
// sibling (e.g. ~/.agents beside ~/.agents/SuperReels) is allowed.
async function assertGlobalTargetsOutsideCaches(jobs, home) {
  const protectedRoots = [
    { path: await cacheRootPath(home), label: 'fixed SuperReels cache' },
    { path: await bootstrapRoot(home), label: 'legacy installer tree' },
  ];
  for (const job of jobs) {
    const targets = [{ path: job.anchor, what: `${job.type} anchor` }];
    if (job.type === 'skills') targets.push({ path: job.skillsDir, what: 'skills destination' });
    else targets.push({ path: job.guidePath, what: 'guide destination' });
    for (const target of targets) {
      for (const root of protectedRoots) {
        if (pathInside(target.path, root.path)) {
          fail(`Refusing to install globally: the ${target.what} ${target.path} is inside the ${root.label} at ${root.path}. `
            + 'Option 3 never reads or writes the SuperReels cache or the legacy installer tree.');
        }
      }
    }
  }
}

async function preflightGlobalSkills(job, bundle) {
  const skillsRoot = job.skillsDir;
  await assertNoSymlinkComponents(skillsRoot);
  const changedSkills = [];
  const oldFingerprints = new Map();
  for (const { id, dir } of bundle.skills) {
    await assertNoPortableNameCollision(skillsRoot, id);
    const dest = path.join(skillsRoot, id);
    const old = await assertOwnedAndUnmodified(dest);
    oldFingerprints.set(id, old);
    const sourceDigest = await treeDigest(dir);
    if (old === null || old !== sourceDigest) changedSkills.push({ id, dir, old });
  }
  return {
    ...job, bundle, skillsRoot, skillCount: bundle.skills.length, changedSkills, oldFingerprints,
    changedCount: changedSkills.length,
  };
}

async function preflightGlobalGuide(job, section) {
  const guidePath = job.guidePath;
  await assertNoSymlinkComponents(guidePath);
  const guideBytes = await readRegularFile(guidePath, true);
  // Decode strictly so writing back never replaces a recipient's non-UTF-8
  // bytes; ignoreBOM keeps a leading U+FEFF round-tripping.
  let existingGuide = '';
  if (guideBytes) {
    try {
      existingGuide = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(guideBytes);
    } catch {
      fail(`Global guide is not valid UTF-8: ${guidePath}. Convert it to UTF-8 and rerun; nothing was changed.`);
    }
  }
  const desiredGuide = managedGuide(existingGuide, section, `Global guide ${guidePath}`);
  const desiredBytes = Buffer.from(desiredGuide, 'utf8');
  const guideChanged = !guideBytes || !guideBytes.equals(desiredBytes);
  return { ...job, existingGuide, originalBytes: guideBytes, desiredGuide, desiredBytes, guideChanged, changedCount: guideChanged ? 1 : 0 };
}

async function preflightGlobalJob(job, bundle, section) {
  await assertNoSymlinkComponents(job.anchor);
  return job.type === 'skills' ? preflightGlobalSkills(job, bundle) : preflightGlobalGuide(job, section);
}

// Reports the exact read/write destinations and the harnesses each path
// serves, and marks unchanged destinations so a rerun is legible.
function reportGlobalDestinations(prepared) {
  console.log(`Global install: ${prepared.length} destination group(s) preflighted before any write.`);
  for (const job of prepared) {
    const names = job.harnesses.map((entry) => entry.name).join(', ');
    if (job.type === 'skills') {
      const status = job.changedCount === 0 ? 'unchanged' : `${job.changedCount} of ${job.skillCount} skill(s) to update`;
      console.log(`  skills ${job.skillsRoot} — ${status}; harnesses: ${names}`);
    } else {
      console.log(`  guide  ${job.guidePath} — ${job.guideChanged ? 'guide to update' : 'guide unchanged'}; harnesses: ${names}`);
    }
  }
}

async function commitGlobalSkillsJob(job) {
  const { anchor, skillsRoot } = job;
  await ensureDir(anchor);
  const release = await writeExclusiveLock(anchor);
  try {
    await recoverUnderLock(anchor, 'global');
    await ensureDir(skillsRoot);
    // Recheck every destination under the exclusive lock before any live
    // write, exactly as the project install does: a changed destination must
    // still match its preflight fingerprint, and an unchanged one must still
    // match the source, or the install stops and rolls back.
    const changedIds = new Set(job.changedSkills.map((item) => item.id));
    for (const { id, dir } of job.bundle.skills) {
      const dest = path.join(skillsRoot, id);
      await assertNoPortableNameCollision(skillsRoot, id);
      const observed = await assertOwnedAndUnmodified(dest);
      if ((observed !== null) !== (job.oldFingerprints.get(id) !== null)) {
        fail(`Global install target changed during preflight: ${dest}`);
      }
      if (changedIds.has(id)) {
        if (observed !== job.oldFingerprints.get(id)) fail(`Global install target changed during preflight: ${dest}`);
      } else if (observed !== null && await treeDigest(dir) !== observed) {
        fail(`Global install target changed during preflight: ${dest}`);
      }
    }
    const scratch = path.join(anchor, `.hyperframes-global-stage-${randomUUID()}`);
    await ensureDir(scratch);
    const stageSkills = path.join(scratch, 'skills');
    await ensureDir(stageSkills);
    const stagedDigests = new Map();
    for (const { id, dir } of job.changedSkills) {
      const staged = path.join(stageSkills, id);
      await copyTree(dir, staged);
      // One verified staged digest feeds both the receipt and the plan.
      const stagedDigest = await treeDigest(staged);
      await writeReceipt(staged, stagedDigest);
      stagedDigests.set(id, stagedDigest);
    }
    const backup = path.join(anchor, `.hyperframes-global-backup-${randomUUID()}`);
    await ensureDir(backup);
    const entries = job.changedSkills.map(({ id, old }) => ({ id, old, next: stagedDigests.get(id) }));
    await savePlan(anchor, scratch, {
      version: PLAN_VERSION, kind: 'global',
      scratch: path.basename(scratch), backup: path.basename(backup), entries,
    });
    try {
      for (const entry of entries) {
        await promoteStagedSkill({
          entry, live: path.join(skillsRoot, entry.id), staged: path.join(stageSkills, entry.id), backupDir: backup,
        });
      }
      await renameToAbsent(
        path.join(anchor, JOURNAL_NAME), path.join(backup, 'committed-transaction.json'),
        'Committed transaction record',
      );
    } catch (error) {
      throw await rollbackAfterFailure(anchor, backup, error, 'global');
    }
    console.log(`Installed or refreshed ${job.changedSkills.length} skill(s) into ${skillsRoot}`);
    console.log(`Recoverable staging/backup retained at ${scratch} and ${backup}`);
  } finally {
    await release();
  }
}

async function commitGlobalGuideJob(job) {
  const { anchor, guidePath } = job;
  await ensureDir(anchor);
  const release = await writeExclusiveLock(anchor);
  try {
    await recoverUnderLock(anchor, 'global');
    // Guide-only jobs must not create an unused skills directory: only this
    // guide's own anchor is ensured above.
    const currentBytes = await readRegularFile(guidePath, true);
    const stable = job.originalBytes === null
      ? currentBytes === null
      : currentBytes !== null && currentBytes.equals(job.originalBytes);
    if (!stable) fail(`Global guide changed during preflight: ${guidePath}`);
    const scratch = path.join(anchor, `.hyperframes-global-stage-${randomUUID()}`);
    await ensureDir(scratch);
    const stage = path.join(scratch, 'AGENTS.md');
    const liveInfo = await lstat(guidePath).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
    await writeFile(stage, job.desiredGuide, { flag: 'wx', mode: liveInfo ? liveInfo.mode & 0o777 : 0o644 });
    // The published hard link inherits the stage's permissions: keep the old
    // guide's exact mode (writeFile's mode is umask-masked); a brand new guide
    // keeps the baseline writeFile mode.
    if (liveInfo && process.platform !== 'win32') await chmod(stage, liveInfo.mode & 0o777);
    const stageInfo = await lstat(stage, { bigint: true });
    if (!stageInfo.isFile()) fail(`Staged global guide is not a regular file: ${stage}`);
    const backup = path.join(anchor, `.hyperframes-global-backup-${randomUUID()}`);
    await ensureDir(backup);
    const entry = {
      id: 'AGENTS.md',
      old: job.originalBytes ? sha256Hex(job.originalBytes) : null,
      next: sha256Hex(Buffer.from(job.desiredGuide)),
      dev: String(stageInfo.dev),
      ino: String(stageInfo.ino),
    };
    await savePlan(anchor, scratch, {
      version: PLAN_VERSION, kind: 'global', guideName: job.guideName,
      scratch: path.basename(scratch), backup: path.basename(backup), entries: [entry],
    });
    try {
      await promoteStagedGuide({
        entry, live: guidePath, captured: path.join(backup, 'AGENTS.md'), stage,
        originalBytes: job.originalBytes, label: `Global guide ${job.guideName}`,
      });
      await renameToAbsent(
        path.join(anchor, JOURNAL_NAME), path.join(backup, 'committed-transaction.json'),
        'Committed transaction record',
      );
    } catch (error) {
      throw await rollbackAfterFailure(anchor, backup, error, 'global');
    }
    console.log(`Updated the global guide at ${guidePath}`);
    console.log(`Recoverable staging/backup retained at ${scratch} and ${backup}`);
  } finally {
    await release();
  }
}

async function installGlobal() {
  // Bundled-pack only: never Git, the network, or either cache.
  const packRoot = await bundledPackRoot();
  if (!packRoot) {
    fail('A global install needs the pack bundled beside install.mjs; none was found. '
      + 'Run SuperReels from a complete checkout or npm package (npx superreels).');
  }
  const bundle = await validatePack(packRoot);
  const section = bundle.sourceGuide.slice(bundle.sourceGuide.indexOf(BEGIN), bundle.sourceGuide.indexOf(END) + END.length);

  const registry = await loadGlobalModule('harnesses.mjs');
  if (typeof registry.globalHarnesses !== 'function') {
    fail('The global harness registry (harnesses.mjs) does not export globalHarnesses().');
  }
  setGlobalGuideNames(registry.GLOBAL_GUIDE_NAMES);

  const home = await homeDirectory();
  const rawEntries = await registry.globalHarnesses(home);
  if (!Array.isArray(rawEntries) || rawEntries.length === 0) fail('No supported global harness was found; nothing was installed.');
  const seenIds = new Map();
  const supported = rawEntries.map((entry) => validateHarnessEntry(entry, seenIds));

  if (!process.stdin.isTTY) {
    fail('A global install needs an interactive terminal to choose harnesses (stdin is not a TTY). '
      + 'Rerun in a terminal; no files were written.');
  }
  const picker = await loadGlobalModule('global-picker.mjs');
  if (typeof picker.pickGlobalHarnesses !== 'function') {
    fail('The global harness picker (global-picker.mjs) does not export pickGlobalHarnesses().');
  }
  const byId = new Map(supported.map((entry) => [entry.id, entry]));
  const picked = await picker.pickGlobalHarnesses(supported, { input: process.stdin, output: process.stdout });
  const chosen = [];
  for (const item of Array.isArray(picked) ? picked : []) {
    const entry = byId.get(item && item.id);
    if (entry && !chosen.includes(entry)) chosen.push(entry);
  }
  if (chosen.length === 0) {
    console.log('Global install cancelled; no files were written.');
    return;
  }

  const jobs = planGlobalJobs(chosen);
  await assertGlobalTargetsOutsideCaches(jobs.list, home);
  // Roll back any interrupted global plan at every selected anchor before the
  // read-only preflight, so preflight sees a consistent state. Without a plan
  // this creates nothing.
  for (const anchor of jobs.anchors) await recoverAbandonedTransaction(anchor, 'global');
  // Preflight every destination (read-only) before modifying any of them.
  const prepared = [];
  for (const job of jobs.list) prepared.push(await preflightGlobalJob(job, bundle, section));
  reportGlobalDestinations(prepared);

  const changedJobs = prepared.filter((job) => job.changedCount > 0);
  if (changedJobs.length === 0) {
    console.log('All selected global destinations are already up to date; nothing was written.');
    return;
  }
  // Commit each group in turn; a later failure reports the destinations that
  // already completed.
  const completed = [];
  for (const job of changedJobs) {
    try {
      if (job.type === 'skills') await commitGlobalSkillsJob(job);
      else await commitGlobalGuideJob(job);
      completed.push(job);
    } catch (error) {
      if (completed.length) {
        const done = completed.map((item) => (item.type === 'skills' ? item.skillsRoot : item.guidePath)).join(', ');
        console.error(`Global install stopped after completing these destinations: ${done}.`);
      }
      throw error;
    }
  }
}

async function menu() {
  if (!process.stdin.isTTY) fail(`No arguments supplied and stdin is not a TTY.\n\n${usage()}`);
  const destination = path.resolve(process.cwd());
  const lines = [
    'SuperReels installer',
    `  1) Install in the current project directory: ${destination}`,
    '  2) Install the SuperReels installer skill and offline cache',
    '  3) Install skills globally (not recommended)',
    'Global installation adds the skills and their selection guidance across projects,',
    'where they may conflict with your existing skills or instructions.',
    'Choose 1, 2, or 3: ',
  ];
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await new Promise((resolve) => {
      rl.question(lines.join('\n'), resolve);
      rl.on('close', () => resolve(''));
    });
    if (!['1', '2', '3'].includes(answer.trim())) fail('Invalid selection (or input closed); choose 1, 2, or 3.');
    if (answer.trim() === '1') return installProject({ projectPath: destination });
    if (answer.trim() === '2') return installBootstrapSkill({});
    return installGlobal();
  } finally {
    rl.close();
  }
}

async function main() {
  const major = Number(process.versions.node.split('.')[0]);
  if (!Number.isFinite(major) || major < 22) fail(`Node.js 22 or newer is required (running ${process.versions.node}).`);
  const args = parse(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(usage());
    return;
  }
  if (!args.mode) return menu();
  if (args.mode === 'global') return installGlobal();
  if (args.mode === 'local') return installProject({ ...args, projectPath: args.project });
  if (args.mode === 'legacy-bootstrap') return installBootstrap(args);
  if (args.mode === 'bootstrap') return installBootstrapSkill({ harness: args.harness, repo: args.repo });
  if (args.mode === 'resolve-project') return resolveProject(args.project);
  if (args.mode === 'cache-check') return cacheCheck({ project: args.project, confirmHome: args['confirm-home'] === true });
  if (args.mode === 'cache-refresh') return cacheRefresh({ project: args.project, revision: args.revision, confirmHome: args['confirm-home'] === true });
  if (args.mode === 'cache-install') return cacheInstall({ project: args.project, confirmHome: args['confirm-home'] === true });
  fail(`Unsupported --mode: ${args.mode}`);
}

main().catch((error) => {
  console.error(`SuperReels installer: ${error.message}`);
  process.exitCode = 1;
});
