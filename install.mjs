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

function usage() {
  return `Usage:
  node install.mjs --mode local [--project <dir>] [--source bundled|online|cache] [--repo <https-url-or-local-path>]
  node install.mjs --mode global
  node install.mjs --mode bootstrap [--repo <https-url-or-local-path>]
  node install.mjs --help

Bare interactive mode offers project install, global placeholder, or global bootstrap.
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
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    fail(`${error.message}\n\n${usage()}`);
  }
  const { values, positionals } = parsed;
  if (positionals.length) fail(`Unexpected argument: ${positionals[0]}\n\n${usage()}`);
  for (const name of ['mode', 'project', 'source', 'repo']) {
    if (Object.hasOwn(values, name) && values[name].trim() === '') {
      fail(`--${name} requires a non-empty value.`);
    }
  }
  if (values.help) {
    if (Object.keys(values).some((key) => key !== 'help')) fail('--help cannot be combined with other options.');
    return { help: true };
  }
  if (!values.mode) fail(`--mode is required when using flags.\n\n${usage()}`);
  if (!['local', 'global', 'bootstrap'].includes(values.mode)) fail(`Invalid --mode: ${values.mode}`);
  if (values.mode === 'global') {
    if (values.project || values.source || values.repo) fail('--mode global accepts no other options.');
  } else if (values.mode === 'bootstrap') {
    if (values.project || values.source) fail('--mode bootstrap accepts only --repo.');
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
  const ids = (await readdir(skillsRoot)).sort();
  const skills = [];
  for (const id of ids) {
    validatePathName(id, 'skill ID');
    if (!ALLOWED_IDS.has(id)) fail(`Unsupported skill ID in pack: ${id}`);
    const dir = path.join(skillsRoot, id);
    const info = await lstat(dir);
    if (info.isSymbolicLink() || !info.isDirectory()) fail(`Skill must be a regular directory: ${dir}`);
    const skillMd = await lstat(path.join(dir, 'SKILL.md')).catch(() => null);
    if (!skillMd || skillMd.isSymbolicLink() || !skillMd.isFile()) fail(`Missing regular SKILL.md for ${id}.`);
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

function managedGuide(original, section) {
  const starts = [...original.matchAll(/<!-- hyperframes-workflow:start -->/gu)];
  const ends = [...original.matchAll(/<!-- hyperframes-workflow:end -->/gu)];
  if (starts.length !== ends.length || starts.length > 1
      || (starts.length === 1 && starts[0].index > ends[0].index)) {
    fail(`Root AGENTS.md has malformed or duplicated ${BEGIN}/${END} markers.`);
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
      fail(`Local bootstrap cache is missing at ${cachePack}. Rerun installer option 3 to populate it.`);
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

async function prepareSource({ source, repo }) {
  if (source === 'bundled') {
    const root = await bundledPackRoot();
    if (!root) fail('Bundled pack/ was not found beside this installer; use --source online.');
    return { packRoot: root, cleanup: async () => {} };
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
        fail(`Local bootstrap cache is missing at ${cachePack}. Rerun installer option 3 to populate it.`);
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
        return { packRoot: snapshotPack, cleanup: async () => {} };
      } catch (error) {
        fail(`Local bootstrap cache failed verification at ${root}. Rerun installer option 3 to refresh it.\nDetails: ${error.message}`);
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
  const fs = await import('node:fs/promises');
  const tempRoot = await realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hyperframes-install-')));
  const cloneDest = path.join(tempRoot, 'repo');
  try {
    await runGit(['clone', '--quiet', '--depth', '1', '--', online ? sourceArg : path.resolve(sourceArg), cloneDest]);
    await assertNoSymlinkComponents(cloneDest, { allowMissing: false });
    console.log(`Source clone retained for this run at ${tempRoot}`);
    return { packRoot: path.join(cloneDest, 'pack'), cleanup: async () => {} };
  } catch (error) {
    fail(`${error.message}\nTemporary clone retained for safety at: ${tempRoot}`);
  }
}

function runGit(args, { timeoutMs } = {}) {
  const limit = timeoutMs ?? (Number(process.env.HYPERFRAMES_GIT_TIMEOUT_MS) || 180000);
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
    let timedOut = false;
    const append = (chunk) => {
      output = (output + chunk.toString()).slice(-MAX_OUTPUT);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, limit);
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(new Error(`Could not start Git. Install Git and retry. ${error.message}`));
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else if (timedOut) {
        reject(new Error(`Git clone timed out after ${Math.round(limit / 1000)}s and was stopped. Check network access and repository access (the repository may be private), or use a cache install. ${output.trim()}`));
      } else {
        reject(new Error(`Git clone failed (exit ${code}${signal ? `, signal ${signal}` : ''}). Check Git installation, repository URL/path, and access to the repository (it may be private). ${output.trim()}`));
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
  const canonicalHome = await canonicalizeExistingPrefix(home);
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
};
const BOOTSTRAP_ENTRY_ID = 'install-hyperframes-skills';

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
  if (kind !== 'project' && kind !== 'bootstrap') reject(`unknown kind ${JSON.stringify(raw.kind)}`);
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
      if (id !== BOOTSTRAP_ENTRY_ID) reject(`entry ${index} must be ${BOOTSTRAP_ENTRY_ID}`);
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
  return { version: PLAN_VERSION, kind, scratch: raw.scratch, backup: raw.backup, entries };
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

// Live and backup locations derive from the current .opencode and the
// validated kind; the journal itself never carries a path.
function planTargets(plan, opencode, id) {
  const live = id === 'AGENTS.md'
    ? path.join(path.dirname(opencode), 'AGENTS.md')
    : path.join(opencode, 'skills', id);
  return { live, backup: path.join(opencode, plan.backup, id), directory: id !== 'AGENTS.md' };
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
  if (plan.kind !== expectedKind) {
    fail(`Interrupted-install journal at ${journalPath} was started by a ${plan.kind} install, not ${expectedKind}. `
      + 'Rerun the same kind of install that was interrupted to roll it back; the journal is kept.');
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

async function installProject({ projectPath, source, repo }) {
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
  const resolvedSource = await selectSource(source, repo);
  const prepared = await prepareSource({ source: resolvedSource, repo });
  let lockRelease;
  try {
    let bundle;
    try {
      bundle = await validatePack(prepared.packRoot);
    } catch (error) {
      if (resolvedSource === 'cache') {
        throw new Error(`${error.message} The saved cache may predate this bundle; rerun installer option 3 (--mode bootstrap) to refresh it.`);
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
          // Validate the staged guide's exact bytes and its recorded identity
          // before touching the live name.
          const stagedGuide = await readRegularFile(agentsStage);
          if (sha256Hex(stagedGuide) !== entry.next) {
            throw new Error(`Staged guide changed before publication: ${agentsStage}`);
          }
          const stageInfo = await lstat(agentsStage, { bigint: true });
          if (String(stageInfo.dev) !== entry.dev || String(stageInfo.ino) !== entry.ino) {
            throw new Error(`Staged guide identity changed before publication: ${agentsStage}`);
          }
          // Initial live recheck against the exact original bytes.
          const beforeReplace = await readRegularFile(agentsPath, true);
          const stable = agentsBytes === null
            ? beforeReplace === null
            : beforeReplace !== null && beforeReplace.equals(agentsBytes);
          if (!stable) throw new Error(`Root AGENTS.md changed before replacement: ${agentsPath}`);
          if (entry.old !== null) {
            // Capture the actual current live guide with one atomic move (no
            // copy, no replace), then require it to be the preserved object
            // before anything is published.
            const captured = path.join(backup, 'AGENTS.md');
            await renameToAbsent(agentsPath, captured, 'Captured guide');
            const capturedInfo = await lstat(captured);
            if (!capturedInfo.isFile() || capturedInfo.isSymbolicLink()) {
              throw new Error(`Captured guide is not a regular file: ${captured}`);
            }
            if (sha256Hex(await readFile(captured)) !== entry.old) {
              throw new Error(
                `Captured guide at ${captured} does not match the preserved bytes; the concurrent change is preserved there`,
              );
            }
          }
          // Atomic no-replace publication: hard link fails if any live name
          // exists, and there is no copying fallback that could overwrite.
          try {
            await link(agentsStage, agentsPath);
          } catch (error) {
            if (error.code === 'EEXIST') {
              throw new Error(`Root AGENTS.md appeared before publication; nothing was replaced at ${agentsPath}`);
            }
            throw new Error(`Could not publish the staged guide by hard link at ${agentsPath}: ${error.message}`);
          }
          continue;
        }
        const dest = path.join(skillsDest, entry.id);
        const staged = path.join(stageSkills, entry.id);
        // Observed live must match the recorded old fingerprint (or be
        // missing), and the staged copy must match next, before promotion.
        const liveFp = await planFingerprint(dest, true);
        if (liveFp !== entry.old) throw new Error(`Install target changed during preflight: ${dest}`);
        const stagedFp = await planFingerprint(staged, true);
        if (stagedFp !== entry.next) throw new Error(`Staged content changed for ${entry.id}: ${staged}`);
        if (entry.old !== null) await renameToAbsent(dest, path.join(backup, entry.id), `Saved copy of ${entry.id}`);
        await rename(staged, dest);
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

async function installBootstrap({ repo }) {
  const dest = await bootstrapRoot(os.homedir());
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
    const skillText = template.toString('utf8').replaceAll('{{INSTALLER_PATH}}', path.join(dest, 'install.mjs'));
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

async function menu() {
  if (!process.stdin.isTTY) fail(`No arguments supplied and stdin is not a TTY.\n\n${usage()}`);
  const destination = path.resolve(process.cwd());
  let bootstrapDir = null;
  try { bootstrapDir = await bootstrapRoot(); } catch { /* show a plain option 3 */ }
  const lines = [
    'HyperFrames skills installer',
    `  1) Install in the current project directory: ${destination}`,
    '  2) Global placeholder (writes nothing)',
    bootstrapDir
      ? `  3) Install global bootstrap at ${bootstrapDir} and populate its cache`
      : '  3) Install global bootstrap and populate its cache',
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
    if (answer.trim() === '2') {
      console.log('Global placeholder selected; no files were written.');
      return;
    }
    return installBootstrap({});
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
  if (args.mode === 'global') {
    console.log('Global placeholder selected; no files were written.');
    return;
  }
  if (args.mode === 'local') return installProject({ ...args, projectPath: args.project });
  return installBootstrap(args);
}

main().catch((error) => {
  console.error(`HyperFrames skills installer: ${error.message}`);
  process.exitCode = 1;
});
