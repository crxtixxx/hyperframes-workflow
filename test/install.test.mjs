// Black-box regression tests for install.mjs (to_fix.md, section 1, item 1).
//
// Run from the repository root with:
//
//   node --test test/install.test.mjs
//
// The suite drives the real CLI as a child process. It needs no network,
// credentials, or live projects: every --repo points at a fixture repository
// committed inside a sandbox under the approved temp area. Each sandbox gives
// the installer an allowlisted environment (PATH, plus the Windows runtime
// keys on Windows), its own HOME/USERPROFILE and TMPDIR/TMP/TEMP, and Git
// settings that disable global/system configuration and allow only the local
// file protocol. Ambient NODE_OPTIONS, GIT_* and HYPERFRAMES_GIT_TIMEOUT_MS
// are never inherited, so fixture commits use local settings only and no real
// user state is read or written. Nothing is deleted permanently; disposable
// fixture roots are moved to the Trash when cleanup is available, otherwise
// they are retained and their location is printed.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { after, test } from 'node:test';

const REPO_ROOT = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const INSTALLER = path.join(REPO_ROOT, 'install.mjs');

const BEGIN = '<!-- hyperframes-workflow:start -->';
const END = '<!-- hyperframes-workflow:end -->';

// The eight skill IDs the installer accepts, in the order validatePack sees them.
const SKILL_IDS = [
  'hyperframes', 'hyperframes-cli', 'hyperframes-designer', 'hyperframes-registry',
  'media-use', 'motion-designer', 'reverse-any-video', 'style-sampling',
];

// All fixtures live under the pre-approved temp area, realpath-resolved so the
// installer's own symlink checks and clone staging stay inside it.
const TMP_BASE = path.join(realpathSync(os.tmpdir()), 'opencode');
mkdirSync(TMP_BASE, { recursive: true });
const TEMP_ROOT = realpathSync(mkdtempSync(path.join(TMP_BASE, 'hyperframes-installer-test-')));

// ---------------------------------------------------------------------------
// Diagnostic helpers
// ---------------------------------------------------------------------------

function diagnostics(res) {
  const status = res.status === null ? 'null' : String(res.status);
  const signal = res.signal ? `, signal ${res.signal}` : '';
  const error = res.error ? `, error ${res.error.message}` : '';
  return [
    `exit status: ${status}${signal}${error}`,
    `--- stdout ---\n${res.stdout ?? ''}`,
    `--- stderr ---\n${res.stderr ?? ''}`,
  ].join('\n');
}

function assertInstallerSuccess(res, label) {
  assert.ok(!res.error, `${label}: installer did not run to completion\n${diagnostics(res)}`);
  assert.equal(res.status, 0, `${label}: expected a successful exit\n${diagnostics(res)}`);
}

function assertInstallerFailure(res, outputPattern, label) {
  assert.ok(!res.error, `${label}: installer did not run to completion\n${diagnostics(res)}`);
  assert.notEqual(res.status, 0, `${label}: expected a non-zero exit\n${diagnostics(res)}`);
  const output = `${res.stdout ?? ''}${res.stderr ?? ''}`;
  assert.match(output, outputPattern, `${label}: output did not match ${outputPattern}\n${diagnostics(res)}`);
}

// script defaults to the checkout's installer; the cache test passes the copy
// the bootstrap shipped instead. timeout bounds a serial run (default 60 s);
// the overlap test passes a smaller competing deadline explicitly.
function runInstaller(args, { cwd, env, script = INSTALLER, timeout = 60_000 }) {
  // Absolute argv entries; no shell is involved, so spaces in paths are safe.
  return spawnSync(process.execPath, [script, ...args], {
    cwd, env, encoding: 'utf8', timeout,
  });
}

function runGit(args, { cwd, env }) {
  const res = spawnSync('git', args, { cwd, env, encoding: 'utf8', timeout: 60_000 });
  if (res.error) throw new Error(`git ${args.join(' ')} could not start: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed\n${diagnostics(res)}`);
  return res.stdout;
}

// ---------------------------------------------------------------------------
// Asynchronous installer runs (needed for the IPC handshake in the overlap test)
// ---------------------------------------------------------------------------

// Starts the installer without blocking the event loop. stdio includes an IPC
// channel so a --import preload can hand shake with this process. The result
// promise never rejects: spawn errors resolve into the spawnSync shape that
// diagnostics() and the assert helpers already understand.
function startInstaller(args, { cwd, env, script = INSTALLER, preload } = {}) {
  const argv = [...(preload ? ['--import', preload] : []), script, ...args];
  const child = spawn(process.execPath, argv, { cwd, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  child.getOutput = () => ({ stdout, stderr });
  child.done = new Promise((resolve) => {
    child.once('error', (error) => resolve({ status: null, signal: null, error, stdout, stderr }));
    // "close" fires after the stdio streams drain, so diagnostics see all output.
    child.once('close', (code, signal) => resolve({ status: code, signal, error: null, stdout, stderr }));
  });
  return child;
}

// Bounded wait helper: every wait in this suite is a promise with a deadline,
// never a timing sleep.
function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} exceeded ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

// Resolves with the first IPC message whose event matches; rejects with the
// child's captured output if the child exits or the deadline passes first.
function waitForMessage(child, event, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      detach();
      reject(new Error(`${label}: timed out waiting for the "${event}" message.`));
    }, 30_000);
    const onMessage = (message) => {
      if (message && message.event === event) {
        detach();
        resolve(message);
      }
    };
    const onGone = (code, signal) => {
      detach();
      const { stdout, stderr } = child.getOutput();
      reject(new Error(`${label}: exited (code ${code}, signal ${signal}) before "${event}".\n${stdout}\n${stderr}`));
    };
    const detach = () => {
      clearTimeout(timer);
      child.off('message', onMessage);
      child.off('close', onGone);
      child.off('error', onGone);
    };
    child.on('message', onMessage);
    child.on('close', onGone);
    child.on('error', onGone);
  });
}

// Guarantees no process outlives a failed test: TERM first, KILL as a bound,
// then a bounded final wait so even an unkillable child cannot hang the suite.
async function stopChild(child) {
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM');
    try {
      await withTimeout(child.done, 10_000, 'child shutdown');
    } catch {
      child.kill('SIGKILL');
      await withTimeout(child.done, 5_000, 'child SIGKILL shutdown').catch(() => {});
    }
    return;
  }
  await child.done;
}

// ---------------------------------------------------------------------------
// Sandbox and fixture helpers
// ---------------------------------------------------------------------------

// Ambient keys children keep: PATH, plus the Windows runtime keys when
// running there. Everything else — NODE_OPTIONS, GIT_*,
// HYPERFRAMES_GIT_TIMEOUT_MS — is deliberately dropped.
const INHERITED_KEYS = process.platform === 'win32'
  ? ['PATH', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT']
  : ['PATH'];

function pickInheritedEnv() {
  const env = {};
  for (const wanted of INHERITED_KEYS) {
    // Select case-insensitively (a Windows-style "Path" still matches
    // "PATH"), then emit the canonical name deliberately.
    const ambient = Object.hasOwn(process.env, wanted)
      ? wanted
      : Object.keys(process.env).find((key) => key.toLowerCase() === wanted.toLowerCase());
    if (ambient !== undefined) env[wanted] = process.env[ambient];
  }
  return env;
}

function isolatedEnv({ home, tmp }) {
  const devNull = process.platform === 'win32' ? 'NUL' : '/dev/null';
  return {
    ...pickInheritedEnv(),
    HOME: home,
    USERPROFILE: home,
    TMPDIR: tmp,
    TMP: tmp,
    TEMP: tmp,
    // Git runs only against the fixture's local paths: configuration under
    // the already-isolated home, no global/system config, file protocol only.
    XDG_CONFIG_HOME: path.join(home, '.config'),
    GIT_ALLOW_PROTOCOL: 'file',
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_SYSTEM: devNull,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'Never',
  };
}

// One sandbox per test: its own home, temp, project, and (later) fixture repo.
function createSandbox(name) {
  const root = realpathSync(mkdtempSync(path.join(TEMP_ROOT, `${name}-`)));
  const home = path.join(root, 'home');
  const tmp = path.join(root, 'tmp');
  const project = path.join(root, 'project');
  for (const dir of [home, tmp, project]) mkdirSync(dir, { recursive: true });
  return { root, home, tmp, project, env: isolatedEnv({ home, tmp }) };
}

// Where bootstrapRoot() resolves inside a sandbox's isolated home.
function bootstrapDest(box) {
  return path.join(
    box.home, 'Desktop', 'Hyperframes Video', 'Global-dir-test',
    '.opencode', 'skills', 'install-hyperframes-skills',
  );
}

function managedBlock(revision) {
  return `${BEGIN}\nFixture managed guide, revision ${revision}.\n${END}`;
}

function packGuide(revision) {
  return `# Fixture pack guide\n\nPack text outside the managed block is never installed.\n${managedBlock(revision)}\n`;
}

function skillMarkdown(id, revision) {
  return `---\nname: ${id}\ndescription: Fixture ${id} skill.\n---\n\n# ${id}\n\nFixture revision ${revision} for ${id}.\n`;
}

const BOOTSTRAP_SKILL = [
  '---',
  'name: install-hyperframes-skills',
  'description: Fixture bootstrap launcher.',
  '---',
  '',
  'Run: node "{{INSTALLER_PATH}}" --mode local --source cache',
  '',
].join('\n');

// Loaded with --import into the reader child. Wraps fs/promises copyFile via
// the default export plus syncBuiltinESMExports (the installer imports the
// named binding) and runs two deterministic handshakes, each bounded by
// HYPERFRAMES_TEST_PAUSE_MS and each waiting for the parent's resume message:
//
//   1. copy-paused — the first copy whose SOURCE lives inside the live cache
//      skills tree: the snapshot copy the reader makes while it still holds
//      the bootstrap lock. The destination is deliberately not matched.
//   2. stage-paused — the first copy whose DESTINATION lives inside the
//      selected project's .opencode/.hyperframes-stage-* tree, checked after
//      that copy succeeds. The source is deliberately not matched, so a
//      reader that stages from a live path still handshakes and is caught by
//      the parent's byte assertions instead of hanging the harness.
//
// The second handshake is armed only after the first has been resumed, so it
// is always the second pause of this run.
const COPY_PAUSE_PRELOAD = `
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';

const liveSkills = process.env.HYPERFRAMES_TEST_LIVE_SKILLS;
const stagePrefix = process.env.HYPERFRAMES_TEST_STAGE_PREFIX;
const pauseMs = Number(process.env.HYPERFRAMES_TEST_PAUSE_MS);
if (!liveSkills) throw new Error('HYPERFRAMES_TEST_LIVE_SKILLS is required');
if (!stagePrefix) throw new Error('HYPERFRAMES_TEST_STAGE_PREFIX is required');
if (!Number.isFinite(pauseMs) || pauseMs <= 0) {
  throw new Error('HYPERFRAMES_TEST_PAUSE_MS must be a positive number of milliseconds');
}
if (typeof process.send !== 'function') throw new Error('the pause preload requires an IPC channel');

const originalCopyFile = fs.copyFile;
let copyPaused = false;
let stagePaused = false;

async function pause(event, detail) {
  process.send({ event, ...detail });
  await new Promise((resolve, reject) => {
    let timer;
    const onMessage = (message) => {
      if (message && message.event === 'resume') {
        clearTimeout(timer);
        // Remove the listener: a lingering 'message' listener refs the IPC
        // channel and would keep the finished installer process alive.
        process.off('message', onMessage);
        resolve();
      }
    };
    timer = setTimeout(() => {
      process.off('message', onMessage);
      reject(new Error(\`timed out waiting for the resume message after \${pauseMs} ms\`));
    }, pauseMs);
    process.on('message', onMessage);
  });
}

fs.copyFile = async (...args) => {
  const result = await originalCopyFile.apply(fs, args);
  const source = String(args[0]);
  const dest = String(args[1]);
  if (!copyPaused && source.startsWith(liveSkills)) {
    copyPaused = true;
    await pause('copy-paused', { source });
  }
  if (!stagePaused && copyPaused && dest.startsWith(stagePrefix)) {
    stagePaused = true;
    await pause('stage-paused', { dest });
  }
  return result;
};
syncBuiltinESMExports();
`;

// Minimal committed local Git repository: managed guide, bootstrap template,
// and all eight supported skills with versioned, distinct text.
function createFixtureRepo(dir, env, { omitIds = [] } = {}) {
  mkdirSync(path.join(dir, 'bootstrap'), { recursive: true });
  mkdirSync(path.join(dir, 'pack', 'skills'), { recursive: true });
  runGit(['init', '--quiet'], { cwd: dir, env });
  // Local settings only: global/system config is disabled by the env.
  runGit(['config', 'user.name', 'Installer Fixture'], { cwd: dir, env });
  runGit(['config', 'user.email', 'fixture@invalid.example'], { cwd: dir, env });
  runGit(['config', 'commit.gpgsign', 'false'], { cwd: dir, env });
  runGit(['config', 'core.autocrlf', 'false'], { cwd: dir, env });
  writeFileSync(path.join(dir, 'pack', 'AGENTS.md'), packGuide(1));
  writeFileSync(path.join(dir, 'bootstrap', 'SKILL.md'), BOOTSTRAP_SKILL);
  for (const id of SKILL_IDS) {
    if (omitIds.includes(id)) continue;
    const skillDir = path.join(dir, 'pack', 'skills', id);
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(path.join(skillDir, 'SKILL.md'), skillMarkdown(id, 1));
  }
  runGit(['add', '-A'], { cwd: dir, env });
  runGit(['commit', '--quiet', '-m', 'fixture revision 1'], { cwd: dir, env });
  const head = runGit(['rev-parse', 'HEAD'], { cwd: dir, env }).trim();
  assert.match(head, /^[0-9a-f]{40}$/u, `fixture repo at ${dir} must have a commit`);
  assert.equal(
    runGit(['status', '--porcelain'], { cwd: dir, env }), '',
    `fixture repo at ${dir} must be clean after the initial commit`,
  );
}

// Committed upgrade: new managed guide text plus a new data file and a
// version bump in one skill.
function upgradeFixtureRepo(dir, env) {
  writeFileSync(path.join(dir, 'pack', 'AGENTS.md'), packGuide(2));
  const mediaUse = path.join(dir, 'pack', 'skills', 'media-use');
  writeFileSync(path.join(mediaUse, 'SKILL.md'), skillMarkdown('media-use', 2));
  mkdirSync(path.join(mediaUse, 'data'), { recursive: true });
  writeFileSync(
    path.join(mediaUse, 'data', 'upgrade-note.md'),
    'New data added by the fixture upgrade commit.\n',
  );
  runGit(['add', '-A'], { cwd: dir, env });
  runGit(['commit', '--quiet', '-m', 'fixture revision 2'], { cwd: dir, env });
}

const PROJECT_GUIDE_SEED = '# Project guide\n\nExisting unmanaged project text that every install must preserve.\n';

// Seeds unrelated project content, including a skill the installer does not
// manage. The incomplete-pack test disables the .opencode tree entirely.
function seedProject(project, { withOpenCode = true } = {}) {
  writeFileSync(path.join(project, 'AGENTS.md'), PROJECT_GUIDE_SEED);
  mkdirSync(path.join(project, 'docs'), { recursive: true });
  writeFileSync(path.join(project, 'docs', 'keep.md'), 'Unrelated project doc.\n');
  mkdirSync(path.join(project, 'data'), { recursive: true });
  writeFileSync(path.join(project, 'data', 'notes.txt'), 'Unrelated project data.\n');
  if (withOpenCode) {
    const unrelated = path.join(project, '.opencode', 'skills', 'unrelated-notes', 'SKILL.md');
    mkdirSync(path.dirname(unrelated), { recursive: true });
    writeFileSync(unrelated, '---\nname: unrelated-notes\n---\n\nNot managed by this installer.\n');
  }
}

// ---------------------------------------------------------------------------
// Disk-state assertions
// ---------------------------------------------------------------------------

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

// Full recursive snapshot (files as content hashes, directories as paths),
// sorted for stable deep equality.
function snapshotTree(dir) {
  const entries = [];
  const walk = (current, rel) => {
    const items = readdirSync(current, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const item of items) {
      const childRel = rel ? `${rel}/${item.name}` : item.name;
      const full = path.join(current, item.name);
      if (item.isDirectory()) {
        entries.push(`dir ${childRel}`);
        walk(full, childRel);
      } else if (item.isFile()) {
        entries.push(`file ${childRel} sha256:${sha256(readFileSync(full))}`);
      } else {
        entries.push(`other ${childRel}`);
      }
    }
  };
  walk(dir, '');
  return entries.sort();
}

function occurrences(text, marker) {
  return text.split(marker).length - 1;
}

function managedBlockOf(text) {
  const start = text.indexOf(BEGIN);
  const end = text.indexOf(END);
  assert.notEqual(start, -1, `missing ${BEGIN} in:\n${text}`);
  assert.notEqual(end, -1, `missing ${END} in:\n${text}`);
  assert.ok(start < end, `markers out of order in:\n${text}`);
  return text.slice(start, end + END.length);
}

// Exactly one correctly ordered managed block, byte-identical to the pack.
function assertManagedGuide(projectText, expectedSection, label) {
  assert.equal(occurrences(projectText, BEGIN), 1, `${label}: expected exactly one ${BEGIN}\n${projectText}`);
  assert.equal(occurrences(projectText, END), 1, `${label}: expected exactly one ${END}\n${projectText}`);
  assert.equal(
    managedBlockOf(projectText), expectedSection,
    `${label}: installed managed block differs from the pack section`,
  );
}

function assertReceipts(skillsDest, ids) {
  for (const id of ids) {
    const receiptPath = path.join(skillsDest, id, '.hyperframes-install.json');
    assert.ok(existsSync(receiptPath), `missing install receipt for ${id}: ${receiptPath}`);
    const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
    assert.equal(receipt.version, 1, `receipt for ${id} must use version 1: ${receiptPath}`);
    assert.match(receipt.digest, /^[a-f0-9]{64}$/u, `receipt for ${id} must carry a sha256 digest: ${receiptPath}`);
  }
}

// A cache install from the shipped pack: eight skills with receipts and the
// shipped managed guide, in a fresh project directory.
function assertShippedCacheInstall(project, label) {
  const skillsDest = path.join(project, '.opencode', 'skills');
  assert.deepEqual(readdirSync(skillsDest).sort(), [...SKILL_IDS].sort(), `${label}: expected all eight skills`);
  assertReceipts(skillsDest, SKILL_IDS);
  assertManagedGuide(
    readFileSync(path.join(project, 'AGENTS.md'), 'utf8'),
    managedBlockOf(readFileSync(path.join(REPO_ROOT, 'pack', 'AGENTS.md'), 'utf8')),
    `${label} guide`,
  );
}

// The sandbox bootstrap's live cache generation, identified by the two
// artifacts revision 2 changes plus the revision-specific data file.
function assertBootstrapCacheGeneration(box, revision, label) {
  const packRoot = path.join(bootstrapDest(box), '.cache', 'pack');
  assert.equal(
    readFileSync(path.join(packRoot, 'AGENTS.md'), 'utf8'), packGuide(revision),
    `${label}: cached pack guide must be revision ${revision}`,
  );
  assert.equal(
    readFileSync(path.join(packRoot, 'skills', 'media-use', 'SKILL.md'), 'utf8'), skillMarkdown('media-use', revision),
    `${label}: cached media-use must be revision ${revision}`,
  );
  assert.equal(
    existsSync(path.join(packRoot, 'skills', 'media-use', 'data', 'upgrade-note.md')), revision === 2,
    `${label}: revision-2 data must ${revision === 2 ? '' : 'not '}exist at revision ${revision}`,
  );
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

let failedTests = 0;

function fixtureTest(name, fn) {
  test(name, { timeout: 180_000 }, async () => {
    try {
      // Awaited inside the try so future async tests keep failure tracking.
      await fn();
    } catch (error) {
      failedTests += 1;
      throw error;
    }
  });
}

fixtureTest(
  'first install writes one managed block, eight skills with receipts, and preserves unrelated files',
  () => {
    const box = createSandbox('first-install');
    const repo = path.join(box.root, 'repo');
    createFixtureRepo(repo, box.env);
    seedProject(box.project);

    const skillsDest = path.join(box.project, '.opencode', 'skills');
    const unrelatedSkill = path.join(skillsDest, 'unrelated-notes', 'SKILL.md');
    const keepPath = path.join(box.project, 'docs', 'keep.md');
    const notesPath = path.join(box.project, 'data', 'notes.txt');
    const unrelatedBefore = readFileSync(unrelatedSkill);
    const keepBefore = readFileSync(keepPath);
    const notesBefore = readFileSync(notesPath);

    const res = runInstaller(['--mode', 'local', '--repo', repo, '--project', box.project], {
      cwd: box.root, env: box.env,
    });
    assertInstallerSuccess(res, 'first install');
    assert.match(res.stdout, /Installed or refreshed 8 skill\(s\)/u, 'first install must report eight skills');

    // Guide: exact unmanaged text preserved, exactly one ordered block, and
    // the block is byte-identical to the pack's managed section.
    const agents = readFileSync(path.join(box.project, 'AGENTS.md'), 'utf8');
    assertManagedGuide(agents, managedBlockOf(packGuide(1)), 'first install guide');
    assert.equal(agents, PROJECT_GUIDE_SEED + managedBlock(1), 'first install guide must be seed plus pack section');

    // Seven skills, each with the fixture bytes and a valid receipt.
    for (const id of SKILL_IDS) {
      assert.equal(
        readFileSync(path.join(skillsDest, id, 'SKILL.md'), 'utf8'), skillMarkdown(id, 1),
        `${id} SKILL.md must match the fixture bytes`,
      );
    }
    assertReceipts(skillsDest, SKILL_IDS);

    // Unrelated project content, including an unrelated skill, survives.
    assert.deepEqual(readFileSync(unrelatedSkill), unrelatedBefore, 'unrelated skill must survive byte-for-byte');
    assert.deepEqual(readFileSync(keepPath), keepBefore, 'unrelated doc must survive');
    assert.deepEqual(readFileSync(notesPath), notesBefore, 'unrelated data must survive');

    // Isolation: a project install writes nothing to the home, and the
    // fixture repo stays clean.
    assert.deepEqual(readdirSync(box.home), [], 'first install must not write the isolated home');
    assert.equal(
      runGit(['status', '--porcelain'], { cwd: repo, env: box.env }), '',
      'fixture repo must stay clean',
    );
  },
);

fixtureTest('repeat install reports up to date and changes no project bytes', () => {
  const box = createSandbox('repeat-install');
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  seedProject(box.project);

  const first = runInstaller(['--mode', 'local', '--repo', repo, '--project', box.project], {
    cwd: box.root, env: box.env,
  });
  assertInstallerSuccess(first, 'first install');
  const afterFirst = snapshotTree(box.project);

  const second = runInstaller(['--mode', 'local', '--repo', repo, '--project', box.project], {
    cwd: box.root, env: box.env,
  });
  assertInstallerSuccess(second, 'repeat install');
  assert.match(second.stdout, /Up to date: 8 skill\(s\)/u, 'repeat install must report up to date');
  assert.deepEqual(
    snapshotTree(box.project), afterFirst,
    'repeat install must not change any project byte or create staging/backup dirs',
  );
});

fixtureTest(
  'committed upgrade updates the changed skill and guide, preserving unmanaged text and unrelated data',
  () => {
    const box = createSandbox('upgrade');
    const repo = path.join(box.root, 'repo');
    createFixtureRepo(repo, box.env);
    seedProject(box.project);

    const first = runInstaller(['--mode', 'local', '--repo', repo, '--project', box.project], {
      cwd: box.root, env: box.env,
    });
    assertInstallerSuccess(first, 'pre-upgrade install');

    const skillsDest = path.join(box.project, '.opencode', 'skills');
    // Direct subtree snapshots per skill: each installed skill directory,
    // plus the unrelated skill, compared before and after the upgrade.
    const trackedIds = [...SKILL_IDS, 'unrelated-notes'];
    const subtree = () => new Map(
      trackedIds.map((id) => [id, snapshotTree(path.join(skillsDest, id))]),
    );
    const before = subtree();
    const keepPath = path.join(box.project, 'docs', 'keep.md');
    const notesPath = path.join(box.project, 'data', 'notes.txt');
    const keepBefore = readFileSync(keepPath);
    const notesBefore = readFileSync(notesPath);

    upgradeFixtureRepo(repo, box.env);
    const upgraded = runInstaller(['--mode', 'local', '--repo', repo, '--project', box.project], {
      cwd: box.root, env: box.env,
    });
    assertInstallerSuccess(upgraded, 'upgrade install');
    assert.match(
      upgraded.stdout, /Installed or refreshed 1 skill\(s\)/u,
      'upgrade must refresh exactly the changed skill',
    );

    // Guide: unmanaged project text preserved, block replaced with the new
    // pack section.
    const agents = readFileSync(path.join(box.project, 'AGENTS.md'), 'utf8');
    assert.ok(agents.startsWith(PROJECT_GUIDE_SEED), 'unmanaged guide text must be preserved');
    assertManagedGuide(agents, managedBlockOf(packGuide(2)), 'upgraded guide');
    assert.equal(agents, PROJECT_GUIDE_SEED + managedBlock(2), 'upgraded guide must be seed plus new pack section');

    // The changed skill carries the new version and the new data file.
    assert.equal(
      readFileSync(path.join(skillsDest, 'media-use', 'SKILL.md'), 'utf8'), skillMarkdown('media-use', 2),
      'media-use SKILL.md must carry the upgraded revision',
    );
    assert.equal(
      readFileSync(path.join(skillsDest, 'media-use', 'data', 'upgrade-note.md'), 'utf8'),
      'New data added by the fixture upgrade commit.\n',
      'media-use must receive the new data file',
    );

    // Every other installed skill, the unrelated skill, and unrelated project
    // data are untouched.
    const after = subtree();
    for (const id of trackedIds) {
      if (id === 'media-use') continue;
      assert.deepEqual(after.get(id), before.get(id), `${id} must be untouched by the upgrade`);
    }
    assert.notDeepEqual(after.get('media-use'), before.get('media-use'), 'media-use must change across the upgrade');
    assert.deepEqual(readFileSync(keepPath), keepBefore, 'unrelated doc must survive the upgrade');
    assert.deepEqual(readFileSync(notesPath), notesBefore, 'unrelated data must survive the upgrade');
  },
);

fixtureTest('a manually edited installed skill is refused with no partial install', () => {
  const box = createSandbox('edited-skill');
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  seedProject(box.project);

  const first = runInstaller(['--mode', 'local', '--repo', repo, '--project', box.project], {
    cwd: box.root, env: box.env,
  });
  assertInstallerSuccess(first, 'pre-edit install');

  const edited = path.join(box.project, '.opencode', 'skills', 'style-sampling', 'SKILL.md');
  writeFileSync(edited, `${readFileSync(edited, 'utf8')}\nManual local edit.\n`);

  // Commit pending upgrades (media-use v2 and the guide) while the local edit
  // stays, so the refusal happens with genuinely pending changes.
  upgradeFixtureRepo(repo, box.env);
  const afterEdit = snapshotTree(box.project);

  const refused = runInstaller(['--mode', 'local', '--repo', repo, '--project', box.project], {
    cwd: box.root, env: box.env,
  });
  assertInstallerFailure(
    refused, /Refusing to overwrite manually modified install/u, 'edited skill refusal',
  );
  // Every live byte (all skills, receipts, guide, unrelated files) and every
  // directory is exactly as it was after the edit: no partial install.
  assert.deepEqual(
    snapshotTree(box.project), afterEdit,
    'a refused install must leave the project byte-identical (no partial install)',
  );
});

fixtureTest(
  'a pack missing hyperframes-designer fails before touching a project without .opencode',
  () => {
    const box = createSandbox('incomplete-pack');
    const repo = path.join(box.root, 'repo');
    // The other seven skills are present; only hyperframes-designer is omitted.
    createFixtureRepo(repo, box.env, { omitIds: ['hyperframes-designer'] });
    seedProject(box.project, { withOpenCode: false });
    const before = snapshotTree(box.project);

    const res = runInstaller(['--mode', 'local', '--repo', repo, '--project', box.project], {
      cwd: box.root, env: box.env,
    });
    // Deliberately loose wording: only the missing skill ID must be named, so
    // a future more general missing-skill diagnostic still satisfies this.
    assertInstallerFailure(res, /hyperframes-designer/u, 'incomplete pack refusal');
    assert.deepEqual(
      snapshotTree(box.project), before,
      'an incomplete pack must produce no project changes at all',
    );
    assert.ok(
      !existsSync(path.join(box.project, '.opencode')),
      'no .opencode directory may be created by a refused install',
    );
  },
);

fixtureTest('bundled source installs the pack beside the installer without --repo or Git', () => {
  const box = createSandbox('bundled-source');
  // A package layout: install.mjs with its pack/ beside it (what npm ships).
  const pkg = path.join(box.root, 'pkg');
  mkdirSync(path.join(pkg, 'pack', 'skills'), { recursive: true });
  writeFileSync(path.join(pkg, 'install.mjs'), readFileSync(INSTALLER));
  writeFileSync(path.join(pkg, 'pack', 'AGENTS.md'), packGuide(1));
  for (const id of SKILL_IDS) {
    const dir = path.join(pkg, 'pack', 'skills', id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'SKILL.md'), skillMarkdown(id, 1));
  }

  const res = runInstaller(['--mode', 'local', '--project', box.project], {
    cwd: box.root, env: box.env, script: path.join(pkg, 'install.mjs'),
  });
  assertInstallerSuccess(res, 'bundled install');
  assert.match(res.stdout, /Installed or refreshed 8 skill\(s\)/u, 'bundled install must report eight skills');
  assertReceipts(path.join(box.project, '.opencode', 'skills'), SKILL_IDS);
  assertManagedGuide(
    readFileSync(path.join(box.project, 'AGENTS.md'), 'utf8'), managedBlock(1), 'bundled install',
  );
  const again = runInstaller(['--mode', 'local', '--project', box.project], {
    cwd: box.root, env: box.env, script: path.join(pkg, 'install.mjs'),
  });
  assertInstallerSuccess(again, 'bundled repeat');
  assert.match(again.stdout, /Up to date: 8 skill\(s\)/u, 'bundled repeat must be a no-op');
});

fixtureTest('a non-UTF-8 AGENTS.md is refused and left byte-for-byte unchanged', () => {
  const box = createSandbox('non-utf8-guide');
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  // A lone 0xE9 is invalid UTF-8: a lossy rewrite would replace these bytes.
  const original = Buffer.concat([Buffer.from('# Project guide\n\n'), Buffer.from([0xe9]), Buffer.from(' latin-1 byte\n')]);
  writeFileSync(path.join(box.project, 'AGENTS.md'), original);

  const res = runInstaller(['--mode', 'local', '--repo', repo, '--project', box.project], {
    cwd: box.root, env: box.env,
  });
  assertInstallerFailure(res, /not valid UTF-8/u, 'non-UTF-8 guide refusal');
  assert.ok(
    readFileSync(path.join(box.project, 'AGENTS.md')).equals(original),
    'a refused guide must keep its exact bytes',
  );
  assert.ok(
    !existsSync(path.join(box.project, '.opencode')),
    'no .opencode directory may be created by a refused install',
  );
});

fixtureTest('a UTF-8 BOM in AGENTS.md is preserved across a rewrite', () => {
  const box = createSandbox('bom-guide');
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  const bom = Buffer.from([0xef, 0xbb, 0xbf]);
  const original = Buffer.concat([bom, Buffer.from('# Project guide\n\nUnmanaged text.\n')]);
  writeFileSync(path.join(box.project, 'AGENTS.md'), original);

  const res = runInstaller(['--mode', 'local', '--repo', repo, '--project', box.project], {
    cwd: box.root, env: box.env,
  });
  assertInstallerSuccess(res, 'BOM guide install');
  const after = readFileSync(path.join(box.project, 'AGENTS.md'));
  assert.ok(after.subarray(0, 3).equals(bom), 'a leading UTF-8 BOM must survive the rewrite');
  assertManagedGuide(after.toString('utf8'), managedBlock(1), 'BOM guide install');
});

fixtureTest('CRLF line endings in AGENTS.md are preserved', () => {
  const box = createSandbox('crlf-guide');
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  const original = Buffer.from('# Project guide\r\n\r\nUnmanaged text.\r\n');
  writeFileSync(path.join(box.project, 'AGENTS.md'), original);

  const res = runInstaller(['--mode', 'local', '--repo', repo, '--project', box.project], {
    cwd: box.root, env: box.env,
  });
  assertInstallerSuccess(res, 'CRLF guide install');
  const text = readFileSync(path.join(box.project, 'AGENTS.md'), 'utf8');
  assert.ok(text.startsWith('# Project guide\r\n'), 'original CRLF text must be preserved');
  assert.ok(!/(^|[^\r])\n/u.test(text), 'no bare LF may be introduced into a CRLF guide');
  assertManagedGuide(text, managedBlock(1).replace(/\n/gu, '\r\n'), 'CRLF guide install');
});

fixtureTest('bootstrap fills an isolated home cache and a cache-source install succeeds', () => {
  const box = createSandbox('bootstrap-cache');
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  // The sandbox project starts empty: the cache install must create everything.

  const bootstrap = runInstaller(['--mode', 'legacy-bootstrap', '--repo', repo], {
    cwd: box.root, env: box.env,
  });
  assertInstallerSuccess(bootstrap, 'bootstrap');

  const dest = bootstrapDest(box);
  assert.ok(
    bootstrap.stdout.includes(`Installed global bootstrap at ${dest}`),
    'bootstrap must install under the isolated home',
  );
  const skillText = readFileSync(path.join(dest, 'SKILL.md'), 'utf8');
  const launcherPath = path.join(dest, 'install.mjs');
  assert.ok(
    skillText.includes(launcherPath),
    'bootstrap SKILL.md must render the installer placeholder with the isolated path',
  );
  assert.ok(
    skillText.split('\n').includes(`Run: node "${launcherPath}" --mode local --source cache`),
    'a legacy template with a compatible destination must keep its exact raw command line',
  );
  assert.ok(existsSync(launcherPath), 'bootstrap must ship the installer launcher');
  const receipt = JSON.parse(readFileSync(path.join(dest, '.hyperframes-install.json'), 'utf8'));
  assert.equal(receipt.version, 1, 'bootstrap receipt must use version 1');
  assert.match(receipt.digest, /^[a-f0-9]{64}$/u, 'bootstrap receipt must carry a sha256 digest');
  const cachedSkills = readdirSync(path.join(dest, '.cache', 'pack', 'skills')).sort();
  assert.deepEqual(cachedSkills, [...SKILL_IDS].sort(), 'bootstrap cache must hold all eight skills');

  // Run the installer copy the bootstrap shipped, not the checkout's copy. The
  // cache route never reads the Git deadline, so an invalid value is ignored.
  const cacheInstall = runInstaller(['--mode', 'local', '--source', 'cache'], {
    cwd: box.project, env: { ...box.env, HYPERFRAMES_GIT_TIMEOUT_MS: 'not-a-timeout' }, script: launcherPath,
  });
  assertInstallerSuccess(cacheInstall, 'cache-source install');
  assert.match(
    cacheInstall.stdout, /Installed or refreshed 8 skill\(s\)/u,
    'cache install must report eight skills',
  );
  const agentsPath = path.join(box.project, 'AGENTS.md');
  assert.ok(existsSync(agentsPath), 'cache install must create the project guide');
  const agents = readFileSync(agentsPath, 'utf8');
  assert.equal(agents, managedBlock(1), 'created guide must be exactly the pack managed section');
  assertManagedGuide(agents, managedBlockOf(packGuide(1)), 'cache install guide');
  assertReceipts(path.join(box.project, '.opencode', 'skills'), SKILL_IDS);
});

// The shipped template, populated through the bundled source (no Git, no
// network), must give the stock shell a fixed command that carries both paths
// as data, and keep the JSON path for argv-style tools. Project and home paths
// hold spaces, an apostrophe, `$&`, and a literal `$HOME`/backtick (all legal
// POSIX and Windows filename characters), so any shell-syntax or replacement-
// pattern leakage would show up as a wrong path or a failed install.
fixtureTest('the shipped bootstrap template renders a safe shell command and a JSON path that both install from cache', () => {
  const box = createSandbox("bootstrap shell $& quote's `$HOME`");

  const bootstrap = runInstaller(['--mode', 'legacy-bootstrap'], { cwd: box.root, env: box.env });
  assertInstallerSuccess(bootstrap, 'bundled bootstrap');

  const dest = bootstrapDest(box);
  const launcherPath = path.join(dest, 'install.mjs');
  assert.ok(existsSync(launcherPath), 'bundled bootstrap must ship the launcher');
  // Normalize CRLF (e.g. a Windows checkout) before inspecting the Markdown.
  const skillText = readFileSync(path.join(dest, 'SKILL.md'), 'utf8').replace(/\r\n/gu, '\n');
  assert.ok(!skillText.includes('{{INSTALLER'), 'rendered bootstrap must not leave template tokens');

  // Primary route: exactly one fenced sh block holding the fixed command.
  const shBlocks = [...skillText.matchAll(/```sh\n([\s\S]*?)\n```/gu)];
  assert.equal(shBlocks.length, 1, 'rendered bootstrap must contain exactly one fenced sh block');
  const command = shBlocks[0][1];
  const base64Path = Buffer.from(launcherPath, 'utf8').toString('base64');
  const expectedCommand = `node -e "const launcher=Buffer.from(process.argv[1],'base64').toString('utf8'); process.argv.push('--project',process.cwd()); import(require('node:url').pathToFileURL(launcher).href)" -- ${base64Path} --mode local --source cache`;
  assert.equal(command, expectedCommand, 'the sh block must hold the exact generated command');
  assert.equal(command.split('\n').length, 1, 'the generated shell command must be a single line');
  assert.ok(!command.includes(launcherPath), 'the launcher path must not be embedded literally in the command');
  assert.ok(!command.includes(box.root), 'no sandbox or project path may be embedded in the command');
  assert.equal(base64Path.replace(/[A-Za-z0-9+/=]/gu, ''), '', 'base64 data must contain only shell-neutral characters');
  assert.match(skillText, /argument to `online`/u, 'template must keep the online opt-in instruction');
  assert.match(skillText, /--mode bootstrap/u, 'template must keep the recovery instructions');

  // Secondary route: one fenced json block holding exactly the absolute path.
  const jsonBlocks = [...skillText.matchAll(/```json\n([\s\S]*?)\n```/gu)];
  assert.equal(jsonBlocks.length, 1, 'rendered bootstrap must contain exactly one fenced json block');
  const decoded = JSON.parse(jsonBlocks[0][1]);
  assert.equal(typeof decoded, 'string', 'the json block must hold one JSON string');
  assert.equal(decoded, launcherPath, 'the JSON string must be the exact absolute launcher path');
  assert.ok(path.isAbsolute(decoded), 'the launcher path must be absolute');

  // Shell route: run the exact generated command with the shell's working
  // directory set to a fresh project directory (the `workdir` step). The cache
  // route never reads the Git deadline, so an invalid setting is included.
  const shellEnv = {
    ...box.env,
    HYPERFRAMES_GIT_TIMEOUT_MS: 'not-a-timeout',
    PATH: `${path.dirname(process.execPath)}${path.delimiter}${box.env.PATH ?? ''}`,
  };
  const isWindows = process.platform === 'win32';
  const shells = isWindows
    ? [[process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${command}"`], { windowsVerbatimArguments: true }]]
    : [
      ['/bin/sh', ['-c', command]],
      ...(existsSync('/bin/bash') ? [['/bin/bash', ['-c', command]]] : []),
      ...(existsSync('/bin/zsh') ? [['/bin/zsh', ['-c', command]]] : []),
    ];
  assert.ok(shells.length > 0, 'at least one shell must be available to run the generated command');
  for (const [shell, shellArgs, spawnOptions = {}] of shells) {
    const shellName = path.basename(shell).replace(/\.exe$/iu, '');
    const project = path.join(box.root, `project-${shellName}`);
    mkdirSync(project);
    const res = spawnSync(shell, shellArgs, {
      cwd: project, env: shellEnv, encoding: 'utf8', timeout: 60_000, ...spawnOptions,
    });
    assertInstallerSuccess(res, `generated shell command under ${shellName}`);
    assert.match(res.stdout, /Installed or refreshed 8 skill\(s\)/u, `${shellName}: generated command must report eight skills`);
    assertShippedCacheInstall(project, `generated shell command under ${shellName}`);
  }

  // Argv route: decode the JSON string and pass executable and argv directly.
  const argvProject = path.join(box.root, 'project-argv');
  mkdirSync(argvProject);
  const argvInstall = spawnSync(
    process.execPath,
    [decoded, '--mode', 'local', '--source', 'cache', '--project', argvProject],
    { cwd: box.root, env: shellEnv, encoding: 'utf8', timeout: 60_000 },
  );
  assertInstallerSuccess(argvInstall, 'argv cache install via rendered JSON path');
  assert.match(argvInstall.stdout, /Installed or refreshed 8 skill\(s\)/u, 'argv cache install must report eight skills');
  assertShippedCacheInstall(argvProject, 'argv cache install via rendered JSON path');
});

// A legacy fixture template (raw {{INSTALLER_PATH}}) renders exactly for a
// compatible destination, but must refuse a path it cannot safely embed in a
// shell command instead of publishing a broken command line.
fixtureTest('a legacy bootstrap template under a path it cannot safely embed is refused without publishing a launcher', () => {
  const box = createSandbox("legacy-refuse $& quote's");
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  const dest = bootstrapDest(box);

  const res = runInstaller(['--mode', 'legacy-bootstrap', '--repo', repo], { cwd: box.root, env: box.env });
  assertInstallerFailure(res, /Legacy bootstrap template cannot safely represent this launcher path/u, 'legacy exotic-path refusal');
  assert.match(res.stderr ?? '', /Use the bundled installer or a newer source/u, 'refusal must say what to use instead');
  assert.ok(!existsSync(dest), 'a refused legacy render must not publish the launcher skill');
  assert.ok(
    !existsSync(path.join(box.home, 'Desktop', 'Hyperframes Video', 'Global-dir-test', '.opencode')),
    'a refused legacy render must not create bootstrap directories',
  );
});

// HYPERFRAMES_GIT_TIMEOUT_MS applies only to the Git clone on the online or
// --repo source path. Unset means the 180000 ms default; the accepted range is
// the ASCII decimal integer range [1, 2147483647].
fixtureTest('the Git timeout accepts the default and the maximum against a local fixture clone', () => {
  const defaultBox = createSandbox('git-timeout-default');
  const defaultRepo = path.join(defaultBox.root, 'repo');
  createFixtureRepo(defaultRepo, defaultBox.env);
  const unset = runInstaller(['--mode', 'local', '--repo', defaultRepo, '--project', defaultBox.project], {
    cwd: defaultBox.root, env: defaultBox.env,
  });
  assertInstallerSuccess(unset, 'default Git timeout (unset)');
  assert.match(unset.stdout, /Installed or refreshed 8 skill\(s\)/u, 'default timeout install must report eight skills');

  const maxBox = createSandbox('git-timeout-max');
  const maxRepo = path.join(maxBox.root, 'repo');
  createFixtureRepo(maxRepo, maxBox.env);
  const max = runInstaller(['--mode', 'local', '--repo', maxRepo, '--project', maxBox.project], {
    cwd: maxBox.root, env: { ...maxBox.env, HYPERFRAMES_GIT_TIMEOUT_MS: '2147483647' },
  });
  assertInstallerSuccess(max, 'maximum Git timeout');
  assert.match(max.stdout, /Installed or refreshed 8 skill\(s\)/u, 'maximum timeout install must report eight skills');
});

const INVALID_GIT_TIMEOUTS = [
  '', ' ', ' 180000', '180000 ', '\t180000', '-1', '+1', '0', '000', 'NaN',
  '1.5', '1e3', '0x10', '1,000', '2147483648', '99999999999999999999', 'Infinity',
];

fixtureTest('invalid HYPERFRAMES_GIT_TIMEOUT_MS values are refused before any clone or staging', () => {
  const box = createSandbox('git-timeout-invalid');
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  seedProject(box.project);
  const before = snapshotTree(box.project);
  const rangeMessage = /HYPERFRAMES_GIT_TIMEOUT_MS must be an integer from 1 to 2147483647 \(milliseconds\); got /u;

  for (const value of INVALID_GIT_TIMEOUTS) {
    const res = runInstaller(['--mode', 'local', '--repo', repo, '--project', box.project], {
      cwd: box.root, env: { ...box.env, HYPERFRAMES_GIT_TIMEOUT_MS: value },
    });
    assertInstallerFailure(res, rangeMessage, `invalid Git timeout ${JSON.stringify(value)}`);
    assert.deepEqual(
      readdirSync(box.tmp).filter((name) => name.startsWith('hyperframes-install-')), [],
      `invalid Git timeout ${JSON.stringify(value)} must not create a temporary clone root`,
    );
    assert.deepEqual(
      snapshotTree(box.project), before,
      `invalid Git timeout ${JSON.stringify(value)} must leave the project untouched`,
    );
  }
});

// `1` is accepted. A clone of an existing non-Git directory cannot succeed, so
// the run must end in an ordinary Git clone failure or timeout — never in the
// validation error — without depending on a real clone winning a 1 ms race.
fixtureTest('a one-millisecond Git timeout passes validation and reaches the Git stage', () => {
  const box = createSandbox('git-timeout-one');
  const notARepo = path.join(box.root, 'not-a-repo');
  mkdirSync(notARepo);
  const res = runInstaller(['--mode', 'local', '--repo', notARepo, '--project', box.project], {
    cwd: box.root, env: { ...box.env, HYPERFRAMES_GIT_TIMEOUT_MS: '1' },
  });
  assert.ok(!res.error, `one-millisecond Git timeout: installer did not run to completion\n${diagnostics(res)}`);
  assert.notEqual(res.status, 0, `a non-Git --repo cannot clone, so the run must fail downstream\n${diagnostics(res)}`);
  const output = `${res.stdout ?? ''}${res.stderr ?? ''}`;
  assert.doesNotMatch(output, /HYPERFRAMES_GIT_TIMEOUT_MS must be/u, 'a valid 1 ms value must not be refused by validation');
  assert.match(output, /Git clone failed|Git clone timed out/u, 'the run must continue to the Git clone stage');
  assert.ok(!existsSync(path.join(box.project, '.opencode')), 'a failed clone must stage nothing in the project');
});

fixtureTest('bundled installs ignore an invalid Git timeout environment value', () => {
  const box = createSandbox('git-timeout-bundled');
  const pkg = path.join(box.root, 'pkg');
  mkdirSync(path.join(pkg, 'pack', 'skills'), { recursive: true });
  writeFileSync(path.join(pkg, 'install.mjs'), readFileSync(INSTALLER));
  writeFileSync(path.join(pkg, 'pack', 'AGENTS.md'), packGuide(1));
  for (const id of SKILL_IDS) {
    const dir = path.join(pkg, 'pack', 'skills', id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'SKILL.md'), skillMarkdown(id, 1));
  }
  const res = runInstaller(['--mode', 'local', '--project', box.project], {
    cwd: box.root, env: { ...box.env, HYPERFRAMES_GIT_TIMEOUT_MS: 'not-a-timeout' }, script: path.join(pkg, 'install.mjs'),
  });
  assertInstallerSuccess(res, 'bundled install with an invalid Git timeout');
  assert.match(res.stdout, /Installed or refreshed 8 skill\(s\)/u, 'bundled install must report eight skills');
  assertReceipts(path.join(box.project, '.opencode', 'skills'), SKILL_IDS);
  assertManagedGuide(readFileSync(path.join(box.project, 'AGENTS.md'), 'utf8'), managedBlock(1), 'bundled install with an invalid Git timeout');
});

// Deadline hierarchy for the overlap handshake. Every value is an explicit
// fixture constant, never inherited from the ambient environment: the
// reader's bounded pause outlasts the competing installer's hard run
// deadline, which outlasts the Git deadline that fixture sets for the
// competing clone. No ambient HYPERFRAMES_GIT_TIMEOUT_MS is picked up
// anywhere else (isolatedEnv drops it).
const OVERLAP_PAUSE_BOUND_MS = 60_000;
const OVERLAP_COMPETING_DEADLINE_MS = 20_000;
const OVERLAP_GIT_DEADLINE_MS = 8_000;

fixtureTest('an overlapping cache install and bootstrap refresh use one coherent cache generation', async () => {
  const box = createSandbox('cache-overlap');
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  seedProject(box.project);
  const competingEnv = { ...box.env, HYPERFRAMES_GIT_TIMEOUT_MS: String(OVERLAP_GIT_DEADLINE_MS) };

  // Revision 1 is the only generation in the live cache to start with.
  const boot1 = runInstaller(['--mode', 'legacy-bootstrap', '--repo', repo], { cwd: box.root, env: competingEnv });
  assertInstallerSuccess(boot1, 'revision-1 bootstrap');
  assertBootstrapCacheGeneration(box, 1, 'revision-1 bootstrap');

  // Revision 2 is committed but not yet published: the refresh below races
  // the reader against the still-live revision-1 cache.
  upgradeFixtureRepo(repo, box.env);

  const dest = bootstrapDest(box);
  const liveSkills = path.join(dest, '.cache', 'pack', 'skills');
  const stagePrefix = path.join(box.project, '.opencode', '.hyperframes-stage-');
  const preloadPath = path.join(box.root, 'pause-copy-on-live-cache.mjs');
  writeFileSync(preloadPath, COPY_PAUSE_PRELOAD);

  // The reader installs from the cache with the bootstrap-shipped launcher,
  // the same entry point a project actually uses. It pauses twice: on the
  // first copy from the live cache skills tree (while it still holds the
  // bootstrap lock) and, after that resume, on the first copy into the
  // selected project's stage directory.
  const child = startInstaller(['--mode', 'local', '--source', 'cache', '--project', box.project], {
    cwd: box.project,
    env: {
      ...box.env,
      HYPERFRAMES_TEST_LIVE_SKILLS: liveSkills,
      HYPERFRAMES_TEST_STAGE_PREFIX: stagePrefix,
      HYPERFRAMES_TEST_PAUSE_MS: String(OVERLAP_PAUSE_BOUND_MS),
    },
    script: path.join(dest, 'install.mjs'),
    preload: pathToFileURL(preloadPath).href,
  });

  // Serial competing runs use the synchronous runner: while the parent
  // waits on one of them the reader is paused and sends nothing, so only
  // the reader itself needs the async IPC handshake.
  let reader;
  try {
    const paused = await waitForMessage(child, 'copy-paused', 'cache reader');
    assert.ok(
      String(paused.source).startsWith(liveSkills),
      `reader must pause on a copy from inside the live cache skills tree\npaused at: ${paused.source}`,
    );

    // 1) The competing revision-2 bootstrap runs while the reader holds the
    // bootstrap lock mid-copy inside the cache and must be refused. In a
    // failing run this message also carries both sides' output: a refresh
    // that succeeded concurrently (race observed) and whatever mixed bytes
    // the reader produced.
    const refresh = runInstaller(['--mode', 'legacy-bootstrap', '--repo', repo], {
      cwd: box.root, env: competingEnv, timeout: OVERLAP_COMPETING_DEADLINE_MS,
    });
    assert.notEqual(
      refresh.status, 0,
      `competing refresh must fail on the busy bootstrap lock while the reader holds it.\n`
        + `--- competing refresh ---\n${diagnostics(refresh)}\n`
        + `--- reader ---\n${diagnostics({ status: null, ...child.getOutput() })}`,
    );
    assert.match(
      `${refresh.stdout}${refresh.stderr}`, /Another install may be running/u,
      `competing refresh must report the busy lock\n${diagnostics(refresh)}`,
    );
    assertBootstrapCacheGeneration(box, 1, 'failed competing refresh must leave the cache at revision 1');

    // The stage-paused listener is registered before the first resume is
    // sent, so the second handshake can never race an unlistened IPC message.
    const stagedPromise = waitForMessage(child, 'stage-paused', 'cache reader project stage');
    try { child.send({ event: 'resume' }); } catch { /* channel already closed */ }
    const staged = await stagedPromise;
    assert.ok(
      String(staged.dest).startsWith(stagePrefix),
      `reader must pause on the first copy into the project stage directory\npaused at: ${staged.dest}`,
    );

    // 2) Revision 2 publishes successfully while the reader is paused inside
    // the project stage: the reader released the bootstrap lock when it
    // finished the snapshot, and the project lock it now holds is a
    // different directory.
    const publish = runInstaller(['--mode', 'legacy-bootstrap', '--repo', repo], {
      cwd: box.root, env: competingEnv, timeout: OVERLAP_COMPETING_DEADLINE_MS,
    });
    assertInstallerSuccess(publish, 'revision-2 publish while the reader is stage-paused');
    assertBootstrapCacheGeneration(box, 2, 'publish while the reader is stage-paused');

    try { child.send({ event: 'resume' }); } catch { /* channel already closed */ }
    reader = await withTimeout(child.done, 60_000, 'cache reader install');
  } finally {
    // Every path waits for the reader (or bounds the wait) and guarantees no
    // process outlives this test: TERM first, bounded KILL after that.
    await stopChild(child);
  }

  // 3) The reader receives exactly one coherent generation: revision 1,
  // even though revision 2 was published while it was stage-paused.
  assert.ok(!reader.error, `cache reader must run to completion\n${diagnostics(reader)}`);
  assert.equal(reader.status, 0, `cache reader must succeed\n${diagnostics(reader)}`);
  assert.match(
    reader.stdout, /Cache snapshot retained for this run at/u,
    'cache reader must print the retained snapshot path',
  );
  const agents = readFileSync(path.join(box.project, 'AGENTS.md'), 'utf8');
  assert.equal(agents, PROJECT_GUIDE_SEED + managedBlock(1), 'reader guide must be coherent revision 1');
  assertManagedGuide(agents, managedBlockOf(packGuide(1)), 'reader guide');
  const skillsDest = path.join(box.project, '.opencode', 'skills');
  assert.equal(
    readFileSync(path.join(skillsDest, 'media-use', 'SKILL.md'), 'utf8'), skillMarkdown('media-use', 1),
    'reader media-use must be revision 1, never mixed with revision 2',
  );
  for (const id of SKILL_IDS) {
    if (id === 'media-use') continue;
    assert.equal(
      readFileSync(path.join(skillsDest, id, 'SKILL.md'), 'utf8'), skillMarkdown(id, 1),
      `${id} must carry fixture bytes`,
    );
  }
  assertReceipts(skillsDest, SKILL_IDS);

  // 4) A second, isolated project cache install receives coherent revision 2.
  const project2 = path.join(box.root, 'project2');
  mkdirSync(project2, { recursive: true });
  seedProject(project2);
  const second = runInstaller(['--mode', 'local', '--source', 'cache', '--project', project2], {
    cwd: box.root, env: box.env,
  });
  assertInstallerSuccess(second, 'second cache install');
  const agents2 = readFileSync(path.join(project2, 'AGENTS.md'), 'utf8');
  assert.equal(agents2, PROJECT_GUIDE_SEED + managedBlock(2), 'second project guide must be coherent revision 2');
  const skillsDest2 = path.join(project2, '.opencode', 'skills');
  assert.equal(
    readFileSync(path.join(skillsDest2, 'media-use', 'SKILL.md'), 'utf8'), skillMarkdown('media-use', 2),
    'second project media-use must be revision 2',
  );
  assert.equal(
    readFileSync(path.join(skillsDest2, 'media-use', 'data', 'upgrade-note.md'), 'utf8'),
    'New data added by the fixture upgrade commit.\n',
    'second project must receive the revision-2 data file',
  );
  for (const id of SKILL_IDS) {
    if (id === 'media-use') continue;
    assert.equal(
      readFileSync(path.join(skillsDest2, id, 'SKILL.md'), 'utf8'), skillMarkdown(id, 1),
      `${id} must carry fixture bytes`,
    );
  }
  assertReceipts(skillsDest2, SKILL_IDS);
});

fixtureTest('a corrupt cache is refused without touching the project', () => {
  const box = createSandbox('cache-corrupt');
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  seedProject(box.project);

  const bootstrap = runInstaller(['--mode', 'legacy-bootstrap', '--repo', repo], { cwd: box.root, env: box.env });
  assertInstallerSuccess(bootstrap, 'bootstrap for corrupt-cache test');

  // Corrupt the sandbox's own cached pack; no real cache is involved.
  const cachedSkill = path.join(bootstrapDest(box), '.cache', 'pack', 'skills', 'media-use', 'SKILL.md');
  writeFileSync(cachedSkill, `${readFileSync(cachedSkill, 'utf8')}\nCorrupt cache edit.\n`);
  const before = snapshotTree(box.project);

  const res = runInstaller(['--mode', 'local', '--source', 'cache', '--project', box.project], {
    cwd: box.root, env: box.env,
  });
  assertInstallerFailure(res, /failed verification/u, 'corrupt cache refusal');
  assert.deepEqual(
    snapshotTree(box.project), before,
    'a corrupt cache must produce no project changes',
  );
});

after(() => {
  console.error(`[install.test] fixture root: ${TEMP_ROOT}`);
  if (failedTests > 0) {
    console.error('[install.test] tests failed; fixture root retained for inspection.');
    return;
  }
  if (process.platform === 'darwin' && existsSync('/usr/bin/trash')) {
    const res = spawnSync('/usr/bin/trash', [TEMP_ROOT], { encoding: 'utf8' });
    if (res.status === 0) {
      console.error('[install.test] fixture root moved to the Trash.');
      return;
    }
    console.error(`[install.test] trash cleanup unavailable (${res.error?.message ?? `exit ${res.status}`}); fixture root retained.`);
    return;
  }
  console.error('[install.test] fixture root retained (trash cleanup unavailable on this platform).');
});
