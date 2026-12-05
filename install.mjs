#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import {
  chmod, copyFile, lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, stat, writeFile,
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
  'hyperframes-registry', 'media-use', 'reverse-any-video', 'style-sampling',
]);
const BEGIN = '<!-- hyperframes-workflow:start -->';
const END = '<!-- hyperframes-workflow:end -->';
const SELF = fileURLToPath(import.meta.url);
const MAX_OUTPUT = 16 * 1024;

function usage() {
  return `Usage:
  node install.mjs --mode local [--project <dir>] [--source online|cache] [--repo <https-url-or-local-path>]
  node install.mjs --mode global
  node install.mjs --mode bootstrap [--repo <https-url-or-local-path>]
  node install.mjs --help

Bare interactive mode offers project install, global placeholder, or global bootstrap.
Local installs default to the current working directory as the target project.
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
    if (values.source && !['online', 'cache'].includes(values.source)) fail('--source must be online or cache.');
    if (values.source === 'cache' && values.repo) fail('--repo cannot be used with --source cache.');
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

async function assertOwnedAndUnmodified(dir) {
  await assertNoSymlinkComponents(dir);
  let info;
  try { info = await lstat(dir); } catch (error) {
    if (error.code === 'ENOENT') return false;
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
  return true;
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
  if (!skills.some(({ id }) => id === 'hyperframes-designer')) fail('Pack must include required skill hyperframes-designer.');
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

async function prepareSource({ source, repo }) {
  if (source === 'cache') {
    const root = await bootstrapRoot();
    const cachePack = path.join(root, '.cache', 'pack');
    // Missing-cache guard first: reports without creating any home directories.
    await assertCachedPackDirectory(cachePack);
    // The same exclusive lock installBootstrap takes for the bootstrap tree
    // (two levels above the skill root), so a concurrent refresh cannot swap
    // the cache between the guards, the copy, and the verification. Holding
    // it also freezes the mode and empty-directory metadata that the
    // version-1 receipt does not hash.
    const opencode = path.dirname(path.dirname(root));
    const release = await writeExclusiveLock(opencode);
    let snapshotTemp;
    try {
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
      await copyTree(root, snapshot);
      try {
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

async function writeExclusiveLock(opencodeDir) {
  const lock = path.join(opencodeDir, '.hyperframes-install.lock');
  const token = `${process.pid}-${randomUUID()}`;
  let handle;
  try {
    handle = await open(lock, 'wx', 0o600);
    await handle.writeFile(`${token}\n`);
    return async () => {
      await handle.close();
      // Archive only our own lock; never delete it or touch a competing lock.
      const current = await readFile(lock, 'utf8').catch(() => '');
      if (current === `${token}\n`) {
        const recovery = path.join(opencodeDir, '.hyperframes-install-recovery');
        await ensureDir(recovery);
        await rename(lock, path.join(recovery, `lock-${token}.archive`));
      }
    };
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    if (error.code === 'EEXIST') fail(`Another install may be running (or an interrupted lock exists): ${lock}. Verify no install is active, then archive the stale lock under .hyperframes-install-recovery to recover.`);
    throw error;
  }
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

async function installProject({ projectPath, source, repo }) {
  const project = await realpath(path.resolve(projectPath || process.cwd()));
  if (project === path.parse(project).root) fail('Refusing to treat the filesystem root as the project directory.');
  await assertNoSymlinkComponents(project, { allowMissing: false });
  if (!(await stat(project)).isDirectory()) fail(`Project path is not a directory: ${project}`);
  const opencode = path.join(project, '.opencode');
  const skillsDest = path.join(opencode, 'skills');
  const agentsPath = path.join(project, 'AGENTS.md');
  await checkClaudeConflict(project, agentsPath);
  const prepared = await prepareSource({ source: source || 'online', repo });
  let lockRelease;
  try {
    const bundle = await validatePack(prepared.packRoot);
    const agentsBytes = await readRegularFile(agentsPath, true);
    const section = bundle.sourceGuide.slice(bundle.sourceGuide.indexOf(BEGIN), bundle.sourceGuide.indexOf(END) + END.length);
    const desiredGuide = managedGuide((agentsBytes || Buffer.alloc(0)).toString('utf8'), section);
    await assertNoSymlinkComponents(opencode);
    await assertNoSymlinkComponents(skillsDest);
    const existed = new Map();
    const changed = [];
    for (const { id, dir } of bundle.skills) {
      await assertNoPortableNameCollision(skillsDest, id);
      const dest = path.join(skillsDest, id);
      const installed = await assertOwnedAndUnmodified(dest);
      existed.set(id, installed);
      if (!installed || await treeDigest(dir) !== await treeDigest(dest)) changed.push({ id, dir });
    }
    const guideChanged = !agentsBytes || !agentsBytes.equals(Buffer.from(desiredGuide));
    if (changed.length === 0 && !guideChanged) {
      // Nothing to write, so no lock or staging churn: report and exit.
      console.log(`Up to date: ${bundle.skills.length} skill(s) in ${skillsDest}; ${agentsPath} unchanged.`);
      return;
    }
    await ensureDir(opencode);
    lockRelease = await writeExclusiveLock(opencode);
    await ensureDir(skillsDest);
    // Recheck guards under the exclusive lock before any live write.
    await checkClaudeConflict(project, agentsPath);
    for (const { id, dir } of bundle.skills) {
      const current = await assertOwnedAndUnmodified(path.join(skillsDest, id));
      if (current !== existed.get(id)) fail(`Install target changed during preflight: ${path.join(skillsDest, id)}`);
      await assertNoPortableNameCollision(skillsDest, id);
      if (current && !changed.some((item) => item.id === id)
          && await treeDigest(dir) !== await treeDigest(path.join(skillsDest, id))) {
        fail(`Install target changed during preflight: ${path.join(skillsDest, id)}`);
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
    for (const { id, dir } of changed) {
      const staged = path.join(stageSkills, id);
      await copyTree(dir, staged);
      await writeReceipt(staged, await treeDigest(staged));
    }
    const agentsStage = guideChanged ? path.join(scratch, 'AGENTS.md') : null;
    const agentsInfo = await lstat(agentsPath).catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error));
    if (agentsStage) {
      await writeFile(agentsStage, desiredGuide, { flag: 'wx', mode: agentsInfo ? agentsInfo.mode & 0o777 : 0o644 });
    }
    const backup = path.join(opencode, `.hyperframes-backup-${randomUUID()}`);
    await ensureDir(backup);
    const movedOld = [];
    const installed = [];
    let agentsReplaced = false;
    try {
      for (const { id } of changed) {
        const dest = path.join(skillsDest, id);
        if (existed.get(id)) {
          const saved = path.join(backup, id);
          await rename(dest, saved);
          movedOld.push([saved, dest]);
        }
        await rename(path.join(stageSkills, id), dest);
        installed.push(dest);
      }
      if (agentsStage) {
        // Recheck the exact bytes immediately before replace, not only at preflight.
        const beforeReplace = await readRegularFile(agentsPath, true);
        const stable = agentsBytes === null
          ? beforeReplace === null
          : beforeReplace !== null && beforeReplace.equals(agentsBytes);
        if (!stable) throw new Error(`Root AGENTS.md changed before replacement: ${agentsPath}`);
        if (agentsInfo) await copyFile(agentsPath, path.join(backup, 'AGENTS.md'), fsConstants.COPYFILE_EXCL);
        await rename(agentsStage, agentsPath);
        agentsReplaced = true;
      }
    } catch (error) {
      for (const dest of installed.reverse()) {
        const savedNew = path.join(backup, `failed-${path.basename(dest)}-${randomUUID()}`);
        await rename(dest, savedNew).catch(() => {});
      }
      for (const [saved, dest] of movedOld.reverse()) await rename(saved, dest).catch(() => {});
      // Only restore AGENTS.md when this run actually replaced it.
      if (agentsReplaced && agentsInfo) await copyFile(path.join(backup, 'AGENTS.md'), agentsPath).catch(() => {});
      throw new Error(`Install failed; rollback attempted. Recovery files retained under ${backup}. ${error.message}`);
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
  const prepared = await prepareSource({ source: 'online', repo });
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
    const opencode = path.dirname(path.dirname(dest));
    const skillsRoot = path.dirname(dest);
    await assertNoSymlinkComponents(opencode);
    await assertNoPortableNameCollision(skillsRoot, path.basename(dest));
    const existedBefore = await assertOwnedAndUnmodified(dest);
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
      await ensureDir(skillsRoot);
      if (await assertOwnedAndUnmodified(dest) !== existedBefore) fail(`Bootstrap target changed during preflight: ${dest}`);
      const scratch = path.join(opencode, `.hyperframes-bootstrap-stage-${randomUUID()}`);
      await ensureDir(scratch);
      const stage = path.join(scratch, 'install-hyperframes-skills');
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
      if (existedBefore) await rename(dest, path.join(backup, 'install-hyperframes-skills'));
      try {
        await rename(stage, dest);
      } catch (error) {
        if (existedBefore) await rename(path.join(backup, 'install-hyperframes-skills'), dest).catch(() => {});
        throw error;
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
    if (answer.trim() === '1') return installProject({ projectPath: destination, source: 'online' });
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
