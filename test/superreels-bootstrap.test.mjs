// Option 2 acceptance tests: the SuperReels installer skill and its offline
// cache (to_fix.md section 2, items 28-34). Drives the real CLI as a child
// process in disposable sandboxes (isolated HOME/TMPDIR) against a committed
// local Git fixture. No network, credentials, live home, or live project.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync,
  renameSync, symlinkSync, writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

const REPO_ROOT = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const INSTALLER = path.join(REPO_ROOT, 'install.mjs');
const BEGIN = '<!-- hyperframes-workflow:start -->';
const END = '<!-- hyperframes-workflow:end -->';
const SKILL_IDS = [
  'hyperframes', 'hyperframes-cli', 'hyperframes-designer', 'hyperframes-registry',
  'media-use', 'motion-designer', 'reverse-any-video', 'style-sampling',
];
// The fixture upgrade commit changes only these skills; the rest stay at v1.
const UPGRADED_SKILL_IDS = new Set(['media-use', 'reverse-any-video']);
const LAUNCHER_ID = 'install-superreels';
const LEGACY_LAUNCHER_ID = 'install-hyperframes-skills';
const EXPECT = '/usr/bin/expect';
// Installer-owned lock/recovery names, excluded only where a locked operation
// legitimately archives them.
const TRANSIENT_NAMES = ['.hyperframes-install-recovery', '.hyperframes-install.lock'];

const TMP_BASE = path.join(realpathSync(os.tmpdir()), 'opencode');
mkdirSync(TMP_BASE, { recursive: true });
const TEMP_ROOT = realpathSync(mkdtempSync(path.join(TMP_BASE, 'superreels-bootstrap-test-')));

const NEW_LAUNCHER_TEMPLATE = readFileSync(path.join(REPO_ROOT, 'bootstrap', 'SUPERREELS.md'), 'utf8');
const PROJECT_GUIDE_SEED = '# Project guide\n\nExisting unmanaged project text that every install must preserve.\n';
const UNRELATED_SKILL_TEXT = '---\nname: unrelated-notes\n---\n\nNot managed by this installer.\n';
const UNRELATED_DOC = 'Unrelated project doc.\n';
const UNRELATED_DATA = 'Unrelated project data.\n';
const UPGRADE_NOTE = 'New data added by the fixture upgrade commit.\n';

// --- Runner and diagnostics -------------------------------------------------

function diagnostics(res) {
  const status = res.status === null ? 'null' : String(res.status);
  const extra = `${res.signal ? `, signal ${res.signal}` : ''}${res.error ? `, error ${res.error.message}` : ''}`;
  return `exit status: ${status}${extra}\n--- stdout ---\n${res.stdout ?? ''}\n--- stderr ---\n${res.stderr ?? ''}`;
}

function runInstaller(args, { cwd, env, timeout = 90_000 } = {}) {
  return spawnSync(process.execPath, [INSTALLER, ...args], { cwd, env, encoding: 'utf8', timeout });
}

function ok(res, label) {
  assert.ok(!res.error, `${label}: installer did not run to completion\n${diagnostics(res)}`);
  assert.equal(res.status, 0, `${label}: expected a successful exit\n${diagnostics(res)}`);
}

function failure(res, pattern, label) {
  assert.ok(!res.error, `${label}: installer did not run to completion\n${diagnostics(res)}`);
  assert.notEqual(res.status, 0, `${label}: expected a non-zero exit\n${diagnostics(res)}`);
  assert.match(`${res.stdout ?? ''}${res.stderr ?? ''}`, pattern, `${label}: output did not match ${pattern}\n${diagnostics(res)}`);
}

function runGit(args, { cwd, env }) {
  const res = spawnSync('git', args, { cwd, env, encoding: 'utf8', timeout: 60_000 });
  if (res.error) throw new Error(`git ${args.join(' ')} could not start: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed\n${diagnostics(res)}`);
  return res.stdout;
}

// Machine modes promise exactly one JSON object on stdout.
function jsonOf(res, label) {
  assert.ok(!res.error, `${label}: installer did not run to completion\n${diagnostics(res)}`);
  try {
    return JSON.parse((res.stdout ?? '').trim());
  } catch {
    assert.fail(`${label}: expected exactly one JSON object on stdout\n${diagnostics(res)}`);
  }
}

// --- Sandbox ----------------------------------------------------------------

const INHERITED_KEYS = process.platform === 'win32'
  ? ['PATH', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT']
  : ['PATH'];

function isolatedEnv({ home, tmp }) {
  const env = {};
  for (const wanted of INHERITED_KEYS) {
    const key = Object.hasOwn(process.env, wanted)
      ? wanted
      : Object.keys(process.env).find((candidate) => candidate.toLowerCase() === wanted.toLowerCase());
    if (key !== undefined) env[wanted] = process.env[key];
  }
  const devNull = process.platform === 'win32' ? 'NUL' : '/dev/null';
  return {
    ...env,
    HOME: home, USERPROFILE: home, TMPDIR: tmp, TMP: tmp, TEMP: tmp,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    GIT_ALLOW_PROTOCOL: 'file',
    GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_SYSTEM: devNull, GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never',
  };
}

function createSandbox(name) {
  const root = realpathSync(mkdtempSync(path.join(TEMP_ROOT, `${name}-`)));
  const home = path.join(root, 'home');
  const tmp = path.join(root, 'tmp');
  const project = path.join(root, 'project');
  for (const dir of [home, tmp, project]) mkdirSync(dir, { recursive: true });
  return { root, home, tmp, project, env: isolatedEnv({ home, tmp }) };
}

// --- Fixed first-party paths ------------------------------------------------

const cacheRoot = (box) => path.join(box.home, '.agents', 'SuperReels');
const sharedLauncherDir = (box) => path.join(box.home, '.agents', 'skills', LAUNCHER_ID);
const claudeLauncherDir = (box, env) => path.join(
  env.CLAUDE_CONFIG_DIR || path.join(box.home, '.claude'), 'skills', LAUNCHER_ID,
);
const legacyDest = (box) => path.join(
  box.home, 'Desktop', 'Hyperframes Video', 'Global-dir-test', '.opencode', 'skills', LEGACY_LAUNCHER_ID,
);

function canonical(target) {
  try { return realpathSync(target); } catch { return path.resolve(target); }
}

// --- Fixture pack and repository --------------------------------------------

const managedBlock = (revision) => `${BEGIN}\nFixture managed guide, revision ${revision}.\n${END}`;
const packGuide = (revision) => `# Fixture pack guide\n\nPack text outside the managed block is never installed.\n${managedBlock(revision)}\n`;
const skillMarkdown = (id, revision) => `---\nname: ${id}\ndescription: Fixture ${id} skill.\n---\n\n# ${id}\n\nFixture revision ${revision} for ${id}.\n`;
const LEGACY_TEMPLATE = '---\nname: install-hyperframes-skills\ndescription: Fixture legacy launcher.\n---\n\nRun: node "{{INSTALLER_PATH}}" --mode local --source cache\n';

function commitFixture(dir, env, message) {
  runGit(['add', '-A'], { cwd: dir, env });
  runGit(['commit', '--quiet', '-m', message], { cwd: dir, env });
  const head = runGit(['rev-parse', 'HEAD'], { cwd: dir, env }).trim();
  assert.match(head, /^[0-9a-f]{40}$/u, `fixture repo at ${dir} must have a commit`);
  assert.equal(runGit(['status', '--porcelain'], { cwd: dir, env }), '', `fixture repo at ${dir} must be clean`);
  return head;
}

// Complete revision 1: eight synthetic skills, the fixture guide, and both the
// new and legacy launcher templates.
function createFixtureRepo(dir, env) {
  mkdirSync(path.join(dir, 'bootstrap'), { recursive: true });
  mkdirSync(path.join(dir, 'pack', 'skills'), { recursive: true });
  runGit(['init', '--quiet'], { cwd: dir, env });
  for (const [key, value] of [
    ['user.name', 'Installer Fixture'], ['user.email', 'fixture@invalid.example'],
    ['commit.gpgsign', 'false'], ['core.autocrlf', 'false'],
  ]) runGit(['config', key, value], { cwd: dir, env });
  writeFileSync(path.join(dir, 'pack', 'AGENTS.md'), packGuide(1));
  writeFileSync(path.join(dir, 'bootstrap', 'SKILL.md'), LEGACY_TEMPLATE);
  writeFileSync(path.join(dir, 'bootstrap', 'SUPERREELS.md'), NEW_LAUNCHER_TEMPLATE);
  for (const id of SKILL_IDS) {
    const skillDir = path.join(dir, 'pack', 'skills', id);
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(path.join(skillDir, 'SKILL.md'), skillMarkdown(id, 1));
  }
  return commitFixture(dir, env, 'fixture revision 1');
}

// Complete revision 2: new guide, two changed skills, one new data file.
function upgradeFixtureRepo(dir, env) {
  writeFileSync(path.join(dir, 'pack', 'AGENTS.md'), packGuide(2));
  const mediaUse = path.join(dir, 'pack', 'skills', 'media-use');
  writeFileSync(path.join(mediaUse, 'SKILL.md'), skillMarkdown('media-use', 2));
  mkdirSync(path.join(mediaUse, 'data'), { recursive: true });
  writeFileSync(path.join(mediaUse, 'data', 'upgrade-note.md'), UPGRADE_NOTE);
  writeFileSync(path.join(dir, 'pack', 'skills', 'reverse-any-video', 'SKILL.md'), skillMarkdown('reverse-any-video', 2));
  return commitFixture(dir, env, 'fixture revision 2');
}

// Revision 2 whose media-use skill has no SKILL.md, so validatePack must
// refuse it and the last usable revision 1 cache must survive.
function upgradeFixtureRepoInvalid(dir, env) {
  writeFileSync(path.join(dir, 'pack', 'AGENTS.md'), packGuide(2));
  const skillFile = path.join(dir, 'pack', 'skills', 'media-use', 'SKILL.md');
  renameSync(skillFile, `${skillFile}.bak`);
  return commitFixture(dir, env, 'fixture revision 2 invalid');
}

function seedProject(project) {
  writeFileSync(path.join(project, 'AGENTS.md'), PROJECT_GUIDE_SEED);
  mkdirSync(path.join(project, 'docs'), { recursive: true });
  writeFileSync(path.join(project, 'docs', 'keep.md'), UNRELATED_DOC);
  mkdirSync(path.join(project, 'data'), { recursive: true });
  writeFileSync(path.join(project, 'data', 'notes.txt'), UNRELATED_DATA);
  const unrelated = path.join(project, '.opencode', 'skills', 'unrelated-notes', 'SKILL.md');
  mkdirSync(path.dirname(unrelated), { recursive: true });
  writeFileSync(unrelated, UNRELATED_SKILL_TEXT);
}

// --- CLI helpers ------------------------------------------------------------

function bootstrap(box, { harness, repo, env = box.env } = {}) {
  const args = ['--mode', 'bootstrap'];
  if (harness !== undefined) args.push('--harness', harness);
  if (repo !== undefined) args.push('--repo', repo);
  const res = runInstaller(args, { cwd: box.root, env });
  ok(res, `bootstrap${harness ? ` (${harness})` : ''}`);
  return res;
}

function resolveProject(box, project) {
  const res = runInstaller(['--mode', 'resolve-project', '--project', project], { cwd: box.root, env: box.env });
  ok(res, 'resolve-project');
  return jsonOf(res, 'resolve-project');
}

function cacheCheck(box, project, extraArgs = []) {
  const res = runInstaller(['--mode', 'cache-check', '--project', project, ...extraArgs], { cwd: box.root, env: box.env });
  return jsonOf(res, 'cache-check');
}

function cacheRefresh(box, project, revision) {
  return runInstaller(
    ['--mode', 'cache-refresh', '--project', project, '--revision', revision],
    { cwd: box.root, env: box.env },
  );
}

function cacheInstall(box, project, extraArgs = []) {
  return runInstaller(['--mode', 'cache-install', '--project', project, ...extraArgs], { cwd: box.root, env: box.env });
}

// --- Disk and JSON helpers --------------------------------------------------

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

function walkFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) return walkFiles(full);
    return item.isFile() ? [full] : [];
  });
}

// Recursive snapshot; installer-owned lock/recovery bookkeeping is excluded
// only when a locked operation legitimately archives it there.
function snapshotTree(dir, { ignoreLocks = false } = {}) {
  if (!existsSync(dir)) return null;
  const skip = (rel) => ignoreLocks && rel.split('/')
    .some((segment) => TRANSIENT_NAMES.some((name) => segment.startsWith(name)));
  const entries = [];
  const walk = (current, rel) => {
    for (const item of readdirSync(current, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const childRel = rel ? `${rel}/${item.name}` : item.name;
      if (skip(childRel)) continue;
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

// Strict: a read-only operation must not create lock/recovery files at all.
const snapshotCache = (box) => snapshotTree(cacheRoot(box));
const snapshotCacheIgnoringLocks = (box) => snapshotTree(cacheRoot(box), { ignoreLocks: true });
const snapshotLegacy = (box) => snapshotTree(legacyDest(box), { ignoreLocks: true });

function managedBlockOf(text) {
  const start = text.indexOf(BEGIN);
  const end = text.indexOf(END);
  assert.notEqual(start, -1, `missing ${BEGIN} in:\n${text}`);
  assert.notEqual(end, -1, `missing ${END} in:\n${text}`);
  assert.ok(start < end, `markers out of order in:\n${text}`);
  return text.slice(start, end + END.length);
}

function assertManagedGuide(projectText, expectedSection, label) {
  assert.equal(projectText.split(BEGIN).length - 1, 1, `${label}: expected one ${BEGIN}\n${projectText}`);
  assert.equal(projectText.split(END).length - 1, 1, `${label}: expected one ${END}\n${projectText}`);
  assert.equal(managedBlockOf(projectText), expectedSection, `${label}: managed block differs`);
}

function assertReceipt(skillsDest, id) {
  const receiptPath = path.join(skillsDest, id, '.hyperframes-install.json');
  assert.ok(existsSync(receiptPath), `missing install receipt for ${id}: ${receiptPath}`);
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  assert.equal(receipt.version, 1, `receipt for ${id} must use version 1`);
  assert.match(receipt.digest, /^[a-f0-9]{64}$/u, `receipt for ${id} must carry a sha256 digest`);
}

function assertNoManagedWrites(target) {
  for (const rel of ['.opencode', 'AGENTS.md']) {
    assert.ok(!existsSync(path.join(target, rel)), `unexpected ${path.join(target, rel)}`);
  }
}

function assertNoHomeArtifacts(box) {
  for (const target of [path.join(box.home, '.agents'), path.join(box.home, '.claude'), legacyDest(box)]) {
    assert.ok(!existsSync(target), `unexpected home artifact: ${target}`);
  }
}

// The fixed cache carries all eight skills, found by SKILL.md parent name.
function assertCacheComplete(box, label) {
  const root = cacheRoot(box);
  assert.ok(existsSync(root), `${label}: missing fixed cache ${root}`);
  const found = new Set(walkFiles(root)
    .filter((file) => path.basename(file).toLowerCase() === 'skill.md')
    .map((file) => path.basename(path.dirname(file))));
  for (const id of SKILL_IDS) {
    assert.ok(found.has(id), `${label}: cache missing ${id}; found ${[...found].sort().join(', ')}`);
  }
}

// The guide template must live with the launcher/cache for offline installs.
function assertGuideTemplate(box, launcherDir, expectedBlock, label) {
  for (const root of [cacheRoot(box), launcherDir]) {
    for (const file of walkFiles(root)) {
      if (!file.toLowerCase().endsWith('.md')) continue;
      const text = readFileSync(file, 'utf8');
      if (text.includes(BEGIN) && text.includes(END) && managedBlockOf(text) === expectedBlock) return;
    }
  }
  assert.fail(`${label}: no guide template with the expected managed block under ${cacheRoot(box)} or ${launcherDir}`);
}

function assertProjectInstall(project, { label, revision = null, bundled = false, seeded = false } = {}) {
  const skillsDest = path.join(project, '.opencode', 'skills');
  assert.ok(existsSync(skillsDest), `${label}: missing ${skillsDest}`);
  const dirs = readdirSync(skillsDest, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  assert.deepEqual(dirs, (seeded ? [...SKILL_IDS, 'unrelated-notes'] : [...SKILL_IDS]).sort(), `${label}: unexpected skill directories`);

  for (const id of SKILL_IDS) {
    const text = readFileSync(path.join(skillsDest, id, 'SKILL.md'), 'utf8');
    if (revision !== null) {
      const idRevision = revision === 2 && !UPGRADED_SKILL_IDS.has(id) ? 1 : revision;
      assert.equal(text, skillMarkdown(id, idRevision), `${label}: ${id} must be revision ${idRevision}`);
    } else {
      assert.ok(bundled, `${label}: a non-fixture install must be marked bundled`);
      assert.match(text, new RegExp(`^---\\nname: ${id}\\n`, 'u'), `${label}: ${id} frontmatter`);
    }
    assertReceipt(skillsDest, id);
  }

  if (revision !== null) {
    assert.equal(
      existsSync(path.join(skillsDest, 'media-use', 'data', 'upgrade-note.md')), revision === 2,
      `${label}: revision-2 data must ${revision === 2 ? '' : 'not '}exist`,
    );
  }

  const agents = readFileSync(path.join(project, 'AGENTS.md'), 'utf8');
  const expectedGuide = revision !== null
    ? managedBlock(revision)
    : managedBlockOf(readFileSync(path.join(REPO_ROOT, 'pack', 'AGENTS.md'), 'utf8'));
  assertManagedGuide(agents, expectedGuide, `${label} guide`);

  if (seeded) {
    assert.ok(agents.includes(PROJECT_GUIDE_SEED), `${label}: unmanaged guide text was lost`);
    assert.equal(readFileSync(path.join(project, 'docs', 'keep.md'), 'utf8'), UNRELATED_DOC);
    assert.equal(readFileSync(path.join(project, 'data', 'notes.txt'), 'utf8'), UNRELATED_DATA);
    assert.equal(readFileSync(path.join(skillsDest, 'unrelated-notes', 'SKILL.md'), 'utf8'), UNRELATED_SKILL_TEXT, `${label}: unmanaged skill text was lost`);
  }
}

// Rendered launcher document split into its fenced command blocks.
function launcherInfo(box) {
  const skillFile = path.join(sharedLauncherDir(box), 'SKILL.md');
  assert.ok(existsSync(skillFile), `missing launcher SKILL.md at ${skillFile}`);
  const text = readFileSync(skillFile, 'utf8').replace(/\r\n/gu, '\n');
  assert.ok(!text.includes('{{INSTALLER'), 'rendered launcher must not leave template tokens');
  const jsonBlocks = [...text.matchAll(/```json\n([\s\S]*?)\n```/gu)].map((match) => JSON.parse(match[1]));
  return {
    skillFile, text, launcherPath: jsonBlocks[0],
    shBlocks: [...text.matchAll(/```sh\n([\s\S]*?)\n```/gu)].map((match) => match[1]),
  };
}

// --- macOS PTY helper -------------------------------------------------------

function runExpect(body, { cwd, env }) {
  return spawnSync(EXPECT, ['-c', `set timeout 30\n${body}`], {
    cwd, env: { ...env, NODE: process.execPath, INSTALLER }, encoding: 'utf8', timeout: 90_000,
  });
}

const ptySkip = () => (process.platform !== 'darwin' || !existsSync(EXPECT) ? 'PTY tests use macOS expect(1)' : false);

// --- Test runner and cleanup ------------------------------------------------

let failedTests = 0;

function featureTest(name, options, fn) {
  if (typeof options === 'function') { fn = options; options = {}; }
  test(name, { timeout: 240_000, ...options }, async () => {
    try {
      await fn();
    } catch (error) {
      failedTests += 1;
      throw error;
    }
  });
}

// --- Tests ------------------------------------------------------------------

featureTest('the Option 2 runtime surface exists: bootstrap, resolve-project, cache-check, cache-refresh, cache-install, and legacy-bootstrap', () => {
  const box = createSandbox('runtime-surface');
  const help = runInstaller(['--help'], { cwd: box.root, env: box.env });
  ok(help, '--help');
  for (const mode of ['bootstrap', 'legacy-bootstrap', 'resolve-project', 'cache-check', 'cache-refresh', 'cache-install']) {
    assert.match(help.stdout, new RegExp(`--mode ${mode}`, 'u'), `usage must document --mode ${mode}`);
  }
});

featureTest('bootstrap installs the shared OpenCode launcher and fixed cache, then a cached project install writes eight skills and the guide', () => {
  const box = createSandbox('bootstrap-opencode');
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  bootstrap(box, { harness: 'opencode', repo });

  assert.ok(existsSync(launcherInfo(box).skillFile), 'shared launcher skill must exist');
  assertCacheComplete(box, 'OpenCode bootstrap');
  assertGuideTemplate(box, sharedLauncherDir(box), managedBlock(1), 'OpenCode bootstrap');
  assert.ok(!existsSync(legacyDest(box)), 'the old bootstrap must not be created by option 2');
  assert.ok(!existsSync(path.join(box.home, '.claude')), 'Claude Code directory must stay untouched');
  assert.ok(!existsSync(path.join(box.home, '.opencode')), 'no native OpenCode skill directory is needed');

  const cacheBefore = snapshotCacheIgnoringLocks(box);
  seedProject(box.project);
  const install = cacheInstall(box, box.project);
  ok(install, 'cache install into a seeded project');
  assert.match(install.stdout, /Installed or refreshed 8 skill\(s\)/u, 'cache install must report eight skills');
  assertProjectInstall(box.project, { label: 'OpenCode cache install', revision: 1, seeded: true });
  assert.deepEqual(snapshotCacheIgnoringLocks(box), cacheBefore, 'a cache-to-project install must not change the cached pack');
});

featureTest('bootstrap maps Codex to the shared ~/.agents skills directory and a rerun for another harness does not replace the cache', () => {
  const box = createSandbox('bootstrap-shared');
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  bootstrap(box, { harness: 'opencode', repo });
  const cacheBefore = snapshotCacheIgnoringLocks(box);

  // A newer upstream must not make a second harness selection replace the cache.
  upgradeFixtureRepo(repo, box.env);
  bootstrap(box, { harness: 'codex', repo });

  assert.ok(existsSync(path.join(sharedLauncherDir(box), 'SKILL.md')), 'Codex must share ~/.agents/skills');
  assert.ok(!existsSync(path.join(box.home, '.codex', 'skills', LAUNCHER_ID)), 'Codex must not get a native launcher directory');
  assert.deepEqual(snapshotCacheIgnoringLocks(box), cacheBefore, 'another harness must not replace the fixed cache');
  assertGuideTemplate(box, sharedLauncherDir(box), managedBlock(1), 'shared cache after Codex rerun');

  seedProject(box.project);
  ok(cacheInstall(box, box.project), 'cache install after a second harness');
  assertProjectInstall(box.project, { label: 'shared cache install', revision: 1, seeded: true });
});

featureTest('bootstrap installs Claude Code in its native directory and honors an absolute CLAUDE_CONFIG_DIR override', () => {
  const native = createSandbox('bootstrap-claude');
  const nativeRepo = path.join(native.root, 'repo');
  createFixtureRepo(nativeRepo, native.env);
  bootstrap(native, { harness: 'claude-code', repo: nativeRepo });

  const nativeLauncher = path.join(claudeLauncherDir(native, native.env), 'SKILL.md');
  assert.ok(existsSync(nativeLauncher), 'Claude Code launcher must be under ~/.claude/skills');
  assert.ok(!existsSync(path.join(sharedLauncherDir(native), 'SKILL.md')), 'Claude Code must not also write the shared launcher');
  assertCacheComplete(native, 'Claude Code bootstrap');
  assertGuideTemplate(native, path.dirname(nativeLauncher), managedBlock(1), 'Claude Code bootstrap');

  const override = createSandbox('bootstrap-claude-override');
  const overrideRepo = path.join(override.root, 'repo');
  createFixtureRepo(overrideRepo, override.env);
  const configDir = path.join(override.root, 'claude-config');
  const env = { ...override.env, CLAUDE_CONFIG_DIR: configDir };
  bootstrap(override, { harness: 'claude-code', repo: overrideRepo, env });

  assert.ok(existsSync(path.join(configDir, 'skills', LAUNCHER_ID, 'SKILL.md')), 'absolute CLAUDE_CONFIG_DIR must host the launcher');
  assert.ok(!existsSync(path.join(override.home, '.claude')), 'the default Claude directory must not be used with an override');
  assertCacheComplete(override, 'Claude Code override bootstrap');
});

featureTest('bootstrap refuses an invalid harness and a noninteractive run without a harness without writing', () => {
  const box = createSandbox('bootstrap-invalid');
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);

  failure(
    runInstaller(['--mode', 'bootstrap', '--harness', 'not-a-harness', '--repo', repo], { cwd: box.root, env: box.env }),
    /harness/iu, 'invalid harness',
  );
  assertNoHomeArtifacts(box);

  failure(
    runInstaller(['--mode', 'bootstrap', '--repo', repo], { cwd: box.root, env: box.env }),
    /TTY|terminal|interactive|harness/iu, 'noninteractive missing harness',
  );
  assertNoHomeArtifacts(box);
});

featureTest('the installed launcher documents the four exact shell commands and they resolve, check, refresh, and install', () => {
  const box = createSandbox('launcher-route');
  const repo = path.join(box.root, 'repo');
  const head1 = createFixtureRepo(repo, box.env);
  bootstrap(box, { harness: 'opencode', repo });

  const launcher = launcherInfo(box);
  assert.equal(launcher.shBlocks.length, 4, 'launcher must contain exactly four fenced sh blocks');
  const modes = ['resolve-project', 'cache-check', 'cache-refresh', 'cache-install'];
  modes.forEach((mode, index) => {
    const block = launcher.shBlocks[index];
    assert.equal(block.split('\n').length, 1, `${mode} command must be a single line`);
    assert.match(block, /node -e "const launcher=Buffer\.from\(process\.argv\[1\],'base64'\)/u, `${mode} must import the launcher from base64 data`);
    assert.match(block, /process\.argv\.push\('--project',process\.cwd\(\)\)/u, `${mode} must add --project from cwd`);
    assert.ok(block.includes(`--mode ${mode}`), `${mode} block must carry --mode ${mode}`);
    assert.ok(!block.includes(launcher.launcherPath) && !block.includes(box.root), `${mode} must not embed paths literally`);
    const encoded = block.match(/-- ([A-Za-z0-9+/=]+) --mode /u);
    assert.ok(encoded, `${mode} must pass one base64 token as data`);
    assert.equal(Buffer.from(encoded[1], 'base64').toString('utf8'), launcher.launcherPath, `${mode} base64 must decode to the launcher`);
  });
  assert.match(launcher.shBlocks[2], /--revision REVISION/u, 'refresh must use the REVISION literal');
  assert.equal(typeof launcher.launcherPath, 'string', 'json block must hold the launcher path');
  assert.ok(path.isAbsolute(launcher.launcherPath) && existsSync(launcher.launcherPath), 'the json launcher path must be absolute and exist');

  seedProject(box.project);
  const shellEnv = { ...box.env, PATH: `${path.dirname(process.execPath)}${path.delimiter}${box.env.PATH ?? ''}` };
  // The real generated command runs through the platform shell: `cmd /d /s /c`
  // with the existing legacy strategy on Windows, `/bin/sh -c` elsewhere.
  const isWindows = process.platform === 'win32';
  const runFenced = (block, label) => {
    const res = isWindows
      ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${block}"`], {
        cwd: box.project, env: shellEnv, encoding: 'utf8', timeout: 90_000, windowsVerbatimArguments: true,
      })
      : spawnSync('/bin/sh', ['-c', block], { cwd: box.project, env: shellEnv, encoding: 'utf8', timeout: 90_000 });
    ok(res, label);
    return res;
  };

  assert.deepEqual(jsonOf(runFenced(launcher.shBlocks[0], 'resolve command'), 'resolve command'), {
    project: canonical(box.project), isHome: false,
  });
  const check1 = jsonOf(runFenced(launcher.shBlocks[1], 'check command'), 'check command');
  assert.equal(check1.status, 'current', 'check command current');
  assert.equal(check1.upstream, head1, 'check command upstream');

  const install1 = runFenced(launcher.shBlocks[3], 'install command');
  assert.match(install1.stdout, /Installed or refreshed 8 skill\(s\)/u, 'install command must report eight skills');
  assertProjectInstall(box.project, { label: 'install command', revision: 1, seeded: true });

  const head2 = upgradeFixtureRepo(repo, box.env);
  const check2 = jsonOf(runFenced(launcher.shBlocks[1], 'check command 2'), 'check command 2');
  assert.equal(check2.status, 'different', 'check must see the newer upstream');
  assert.equal(check2.upstream, head2, 'check upstream must be the newer revision');

  const refreshBlock = launcher.shBlocks[2].replace('REVISION', head2);
  assert.ok(refreshBlock.includes(head2), 'approved revision must replace the REVISION literal');
  runFenced(refreshBlock, 'refresh command');

  assert.equal(jsonOf(runFenced(launcher.shBlocks[1], 'check command 3'), 'check command 3').status, 'current', 'refresh must make the cache current');
  const install2 = runFenced(launcher.shBlocks[3], 'install command 2');
  assert.match(install2.stdout, /Installed or refreshed [0-9]+ skill\(s\)/u, 'second install must report the upgraded skills');
  assertProjectInstall(box.project, { label: 'install command 2', revision: 2, seeded: true });
});

featureTest('resolve-project reports the canonical project and recognizes the real home and an alias to it', () => {
  const box = createSandbox('resolve-home');
  const home = canonical(box.home);

  const atHome = resolveProject(box, box.home);
  assert.equal(atHome.project, home, 'home must resolve to its canonical path');
  assert.equal(atHome.isHome, true, 'the real home must be recognized');

  const inside = path.join(box.home, 'films', 'inside');
  mkdirSync(inside, { recursive: true });
  const insideJson = resolveProject(box, inside);
  assert.equal(insideJson.project, canonical(inside), 'an ordinary project must resolve canonically');
  assert.equal(insideJson.isHome, false, 'an ordinary project inside home is not home');

  if (process.platform !== 'win32') {
    const alias = path.join(box.root, 'home-alias');
    symlinkSync(box.home, alias, 'dir');
    const aliasJson = resolveProject(box, alias);
    assert.equal(aliasJson.project, home, 'an alias must resolve to the real home');
    assert.equal(aliasJson.isHome, true, 'an alias to home must not bypass the home check');
  }
});

featureTest('cache-check, cache-refresh, and cache-install gate the home directory, allow a project inside home, and honor confirmation', () => {
  const box = createSandbox('home-gate');
  const repo = path.join(box.root, 'repo');
  const head1 = createFixtureRepo(repo, box.env);
  bootstrap(box, { harness: 'opencode', repo });
  const cacheBefore = snapshotCache(box);

  failure(runInstaller(['--mode', 'cache-check', '--project', box.home], { cwd: box.root, env: box.env }), /home|confirm-home|confirmation/iu, 'cache-check at home');
  failure(cacheRefresh(box, box.home, head1), /home|confirm-home|confirmation/iu, 'cache-refresh at home');
  failure(cacheInstall(box, box.home), /home|confirm-home|confirmation/iu, 'cache-install at home');
  assert.deepEqual(snapshotCache(box), cacheBefore, 'a refused home operation must not write the cache');
  assertNoManagedWrites(box.home);

  if (process.platform !== 'win32') {
    const alias = path.join(box.root, 'home-alias');
    symlinkSync(box.home, alias, 'dir');
    failure(cacheInstall(box, alias), /home|confirm-home|confirmation/iu, 'cache-install through a home alias');
    assertNoManagedWrites(box.home);
  }

  const inside = path.join(box.home, 'films', 'inside');
  mkdirSync(inside, { recursive: true });
  seedProject(inside);
  ok(cacheInstall(box, inside), 'cache-install inside home');
  assertProjectInstall(inside, { label: 'project inside home', revision: 1, seeded: true });

  assert.equal(cacheCheck(box, box.home, ['--confirm-home']).status, 'current', 'confirmed home check must work');
  ok(cacheInstall(box, box.home, ['--confirm-home']), 'confirmed home install');
  assertProjectInstall(box.home, { label: 'confirmed home install', revision: 1 });
});

featureTest('cache-check reports current, different, and unavailable without writing anything, including lock files', () => {
  const box = createSandbox('cache-status');
  const repo = path.join(box.root, 'repo');
  const head1 = createFixtureRepo(repo, box.env);
  bootstrap(box, { harness: 'opencode', repo });
  const cacheBefore = snapshotCache(box);

  const current = cacheCheck(box, box.project);
  assert.equal(current.status, 'current', 'a matching upstream must be current');
  assert.equal(current.cached, head1, 'current cached must be the fixture revision');
  assert.equal(current.upstream, head1, 'current upstream must be the fixture revision');

  const head2 = upgradeFixtureRepo(repo, box.env);
  const different = cacheCheck(box, box.project);
  assert.equal(different.status, 'different', 'a newer upstream must be different');
  assert.equal(different.cached, head1, 'different cached must be the old revision');
  assert.equal(different.upstream, head2, 'different upstream must be the newer revision');

  renameSync(repo, `${repo}-offline`);
  const offline = cacheCheck(box, box.project);
  assert.equal(offline.status, 'unavailable', 'an unreachable upstream must be unavailable');
  assert.equal(offline.upstream, null, 'unavailable upstream must be null');
  assert.equal(offline.cached, head1, 'unavailable must still show the cached revision');

  assert.deepEqual(snapshotCache(box), cacheBefore, 'a read-only check must not write the cache or create lock files');
});

featureTest('cache check and refresh time out even when a Git helper keeps the pipes open', {
  skip: process.platform === 'win32' && 'the hanging Git fixture uses a POSIX shell',
}, () => {
  const box = createSandbox('cache-check-deadline');
  bootstrap(box, { harness: 'opencode' });
  const cacheBefore = snapshotCache(box);
  const mockBin = path.join(box.root, 'bin');
  mkdirSync(mockBin);
  const helperPidFiles = ['ls-remote', 'clone'].map((command) => path.join(box.env.TMPDIR, `git-helper-${command}.pid`));
  writeFileSync(path.join(mockBin, 'git'),
    '#!/bin/sh\nsleep 12 &\nprintf "%s" "$!" > "$TMPDIR/git-helper-$1.pid"\nwait\n', { mode: 0o755 });
  const env = { ...box.env, PATH: `${mockBin}:/usr/bin:/bin` };
  try {
    const result = runInstaller(['--mode', 'cache-check', '--project', box.project], {
      cwd: box.root,
      env: { ...env, HYPERFRAMES_GIT_TIMEOUT_MS: '60000' },
      timeout: 8500,
    });
    ok(result, 'read-only check with a hung Git helper');
    const status = jsonOf(result, 'timed-out update check');
    assert.equal(status.status, 'unavailable');
    assert.ok(status.cached);

    const refresh = runInstaller(
      ['--mode', 'cache-refresh', '--project', box.project, '--revision', '0'.repeat(40)],
      { cwd: box.root, env: { ...env, HYPERFRAMES_GIT_TIMEOUT_MS: '500' }, timeout: 5000 },
    );
    failure(refresh, /Git clone timed out after 500 ms/u, 'refresh with a hung Git helper');
    assert.ok(helperPidFiles.every(existsSync), 'both operations must have started a hung Git helper');
  } finally {
    for (const helperPidFile of helperPidFiles) {
      if (!existsSync(helperPidFile)) continue;
      try {
        process.kill(Number(readFileSync(helperPidFile, 'utf8')));
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
    }
  }
  assert.deepEqual(snapshotCache(box), cacheBefore);
});

featureTest('declining a refresh keeps the old cached guide and skills, observable after a different check then a cache install', () => {
  const box = createSandbox('declined-refresh');
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  bootstrap(box, { harness: 'opencode', repo });
  const cacheBefore = snapshotCacheIgnoringLocks(box);

  upgradeFixtureRepo(repo, box.env);
  const different = cacheCheck(box, box.project);
  assert.equal(different.status, 'different', 'the check must offer a refresh');

  seedProject(box.project);
  ok(cacheInstall(box, box.project), 'cache install after a declined refresh');
  assertProjectInstall(box.project, { label: 'declined refresh install', revision: 1, seeded: true });
  assert.deepEqual(snapshotCacheIgnoringLocks(box), cacheBefore, 'declining must leave the cached pack untouched');

  const stillDifferent = cacheCheck(box, box.project);
  assert.equal(stillDifferent.status, 'different', 'the skipped refresh must remain observable');
  assert.equal(stillDifferent.cached, different.cached, 'the cached revision must not change without approval');
});

featureTest('an approved cache refresh installs the exact upstream revision and a later cache install writes revision 2', () => {
  const box = createSandbox('approved-refresh');
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  bootstrap(box, { harness: 'opencode', repo });

  const head2 = upgradeFixtureRepo(repo, box.env);
  const different = cacheCheck(box, box.project);
  assert.equal(different.status, 'different');
  assert.equal(different.upstream, head2);

  ok(cacheRefresh(box, box.project, head2), 'approved cache refresh');
  const current = cacheCheck(box, box.project);
  assert.equal(current.status, 'current', 'an approved refresh must make the cache current');
  assert.equal(current.upstream, head2, 'the refreshed cache must match the approved upstream');

  seedProject(box.project);
  ok(cacheInstall(box, box.project), 'cache install after an approved refresh');
  assertProjectInstall(box.project, { label: 'approved refresh install', revision: 2, seeded: true });
});

featureTest('a refresh to a revision other than the approved upstream is refused and leaves the last usable cache', () => {
  const box = createSandbox('mismatched-refresh');
  const repo = path.join(box.root, 'repo');
  const head1 = createFixtureRepo(repo, box.env);
  bootstrap(box, { harness: 'opencode', repo });
  const cacheBefore = snapshotCacheIgnoringLocks(box);

  upgradeFixtureRepo(repo, box.env);
  failure(cacheRefresh(box, box.project, head1), /revision|changed|upstream|approved|match/iu, 'mismatched refresh revision');
  assert.deepEqual(snapshotCacheIgnoringLocks(box), cacheBefore, 'a mismatched refresh must preserve the cache');

  seedProject(box.project);
  ok(cacheInstall(box, box.project), 'cache install after a mismatched refresh');
  assertProjectInstall(box.project, { label: 'mismatched refresh install', revision: 1, seeded: true });
  assert.equal(cacheCheck(box, box.project).status, 'different', 'the cache must still be the old revision');
});

featureTest('a failed refresh of an invalid upstream preserves the last usable cache and the offline install still works', () => {
  const box = createSandbox('failed-refresh');
  const repo = path.join(box.root, 'repo');
  const head1 = createFixtureRepo(repo, box.env);
  bootstrap(box, { harness: 'opencode', repo });
  const cacheBefore = snapshotCacheIgnoringLocks(box);

  upgradeFixtureRepoInvalid(repo, box.env);
  const different = cacheCheck(box, box.project);
  assert.equal(different.status, 'different', 'the invalid upstream must be visible as different');
  assert.match(different.upstream, /^[0-9a-f]{40}$/u, 'invalid upstream must still report a git revision');

  failure(cacheRefresh(box, box.project, different.upstream), /skill|pack|invalid|description|missing|verify|validation/iu, 'invalid upstream refresh');
  assert.deepEqual(snapshotCacheIgnoringLocks(box), cacheBefore, 'a failed refresh must preserve the last usable cache');

  renameSync(repo, `${repo}-offline`);
  const offline = cacheCheck(box, box.project);
  assert.equal(offline.status, 'unavailable', 'the offline check must be unavailable');
  assert.equal(offline.cached, head1, 'the preserved cache revision must be reported');

  seedProject(box.project);
  ok(cacheInstall(box, box.project), 'offline cache install after a failed refresh');
  assertProjectInstall(box.project, { label: 'offline install after failed refresh', revision: 1, seeded: true });
});

featureTest('cache-check, cache-refresh, and cache-install refuse when no usable cache exists and write nothing', () => {
  const box = createSandbox('no-cache');

  const check = cacheCheck(box, box.project);
  assert.equal(check.status, 'unavailable', 'a missing cache must be unavailable');
  assert.equal(check.cached, null, 'a missing cache must report cached: null');
  assert.ok(!existsSync(cacheRoot(box)), 'a check must not create the fixed cache');

  const projectBefore = snapshotTree(box.project);
  failure(cacheInstall(box, box.project), /cache|usable|blocker|not available|missing|refresh/iu, 'cache install without a cache');
  failure(cacheRefresh(box, box.project, '0'.repeat(40)), /cache|usable|blocker|not available|clone|repository|verify|fetch|missing/iu, 'cache refresh without a cache');
  assert.deepEqual(snapshotTree(box.project), projectBefore, 'a refused install or refresh must not write the project');
  assert.ok(!existsSync(cacheRoot(box)), 'a refused install or refresh must not create a partial cache');
});

featureTest('options 1 and 3 leave the fixed SuperReels cache untouched', () => {
  const box = createSandbox('options-cache');
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  bootstrap(box, { harness: 'opencode', repo });
  writeFileSync(path.join(cacheRoot(box), 'current.json'), 'invalid cache pointer\n');
  const cacheBefore = snapshotCache(box);
  const homeBefore = snapshotTree(box.home);

  ok(runInstaller(['--mode', 'local', '--repo', repo, '--project', box.project], { cwd: box.root, env: box.env }), 'option 1 local install');
  assertProjectInstall(box.project, { label: 'option 1 local install', revision: 1 });
  assert.deepEqual(snapshotCache(box), cacheBefore, 'option 1 must leave even a damaged cache untouched');

  // Option 3 is now the interactive global installer: with no TTY it must refuse
  // (reporting that a terminal is required) and still write nothing.
  failure(
    runInstaller(['--mode', 'global'], { cwd: box.root, env: box.env }),
    /TTY|terminal|interactive/iu, 'noninteractive option 3 global install',
  );
  assert.deepEqual(snapshotCache(box), cacheBefore, 'option 3 must not touch the fixed cache');
  assert.deepEqual(snapshotTree(box.home), homeBefore, 'a refused global install must write nothing in home');
});

featureTest('the verified legacy pack seeds Option 2 when no pack is bundled', () => {
  const box = createSandbox('legacy-migration');
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);

  ok(runInstaller(['--mode', 'legacy-bootstrap', '--repo', repo], { cwd: box.root, env: box.env }), 'legacy bootstrap');
  assert.ok(existsSync(path.join(legacyDest(box), 'SKILL.md')), 'legacy launcher must exist');
  assert.deepEqual(
    readdirSync(path.join(legacyDest(box), '.cache', 'pack', 'skills')).sort(), [...SKILL_IDS].sort(),
    'legacy cache must hold all eight skills',
  );
  const legacyBefore = snapshotLegacy(box);
  assert.ok(!existsSync(cacheRoot(box)), 'legacy-bootstrap must not create the new fixed cache');

  // Legacy --source cache must keep reading the old cache.
  seedProject(box.project);
  ok(runInstaller(['--mode', 'local', '--source', 'cache', '--project', box.project], { cwd: box.root, env: box.env }), 'legacy --source cache install');
  assertProjectInstall(box.project, { label: 'legacy cache install', revision: 1, seeded: true });

  const unbundled = path.join(box.root, 'installer-without-pack');
  mkdirSync(path.join(unbundled, 'bootstrap'), { recursive: true });
  copyFileSync(INSTALLER, path.join(unbundled, 'install.mjs'));
  writeFileSync(path.join(unbundled, 'bootstrap', 'SUPERREELS.md'), NEW_LAUNCHER_TEMPLATE);
  ok(spawnSync(process.execPath, [path.join(unbundled, 'install.mjs'), '--mode', 'bootstrap', '--harness', 'opencode'], {
    cwd: box.root, env: box.env, encoding: 'utf8', timeout: 60_000,
  }), 'bootstrap from legacy without a bundled pack');

  const newProject = path.join(box.root, 'new-project');
  mkdirSync(newProject);
  seedProject(newProject);
  assert.ok(existsSync(path.join(sharedLauncherDir(box), 'SKILL.md')), 'new launcher must be installed');
  assertCacheComplete(box, 'legacy-seeded bootstrap');
  assertGuideTemplate(box, sharedLauncherDir(box), managedBlock(1), 'legacy-seeded bootstrap');
  assert.deepEqual(snapshotLegacy(box), legacyBefore, 'the legacy launcher and cache must be preserved');

  ok(cacheInstall(box, newProject), 'cache install from the legacy-seeded fixed cache');
  assertProjectInstall(newProject, { label: 'legacy-seeded install', revision: 1, seeded: true });
});

featureTest('the bundled pack takes precedence over a verified legacy cache during setup', () => {
  const box = createSandbox('bootstrap-bundled');
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  ok(runInstaller(['--mode', 'legacy-bootstrap', '--repo', repo], { cwd: box.root, env: box.env }), 'legacy bootstrap');
  const legacyBefore = snapshotLegacy(box);

  bootstrap(box, { harness: 'opencode' });
  assertCacheComplete(box, 'bundled bootstrap');
  assertGuideTemplate(box, sharedLauncherDir(box), managedBlockOf(readFileSync(path.join(REPO_ROOT, 'pack', 'AGENTS.md'), 'utf8')), 'bundled bootstrap');
  assert.deepEqual(snapshotLegacy(box), legacyBefore, 'the bundled bootstrap must preserve the legacy launcher and cache');

  seedProject(box.project);
  ok(cacheInstall(box, box.project), 'bundled cache install');
  assertProjectInstall(box.project, { label: 'bundled cache install', bundled: true, seeded: true });
});

featureTest('an interrupted first cache publication (marker with no current.json) reseeds on rerun, while an unowned cache directory is refused', () => {
  const box = createSandbox('cache-interrupted');
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  bootstrap(box, { harness: 'opencode', repo });

  // Represent an interrupted first publication: the marker and generation stay,
  // only current.json is parked in another disposable path (never removed).
  const root = cacheRoot(box);
  const currentFile = path.join(root, 'current.json');
  const parked = path.join(box.root, 'interrupted-current.json');
  renameSync(currentFile, parked);
  const parkedBytes = readFileSync(parked);
  // Unrelated contents beside the marker/stage must survive the reseed.
  const note = path.join(root, 'unrelated-note.txt');
  writeFileSync(note, 'keep me\n');
  const stage = path.join(root, 'generations', '.stage-interrupted');
  mkdirSync(stage, { recursive: true });
  writeFileSync(path.join(stage, 'partial.txt'), 'partial\n');

  bootstrap(box, { harness: 'opencode' });
  assert.ok(existsSync(currentFile), 'the rerun must publish a new current.json');
  assert.ok(existsSync(parked), 'the parked interrupted pointer must be left in place');
  assert.equal(readFileSync(parked, 'utf8'), parkedBytes.toString('utf8'), 'the parked pointer must be untouched');
  assert.equal(readFileSync(note, 'utf8'), 'keep me\n', 'unrelated cache contents must be preserved');
  assert.equal(readFileSync(path.join(stage, 'partial.txt'), 'utf8'), 'partial\n', 'an unrelated staging directory must be preserved');
  assertCacheComplete(box, 'interrupted-cache reseed');
  seedProject(box.project);
  ok(cacheInstall(box, box.project), 'cache install after the interrupted-cache reseed');
  assertProjectInstall(box.project, { label: 'interrupted-cache reseed install', bundled: true, seeded: true });

  // An unowned directory (no marker) must still be refused and left alone.
  const unowned = createSandbox('cache-unowned');
  const unownedRoot = cacheRoot(unowned);
  mkdirSync(unownedRoot, { recursive: true });
  const userFile = path.join(unownedRoot, 'user-file.txt');
  writeFileSync(userFile, 'mine\n');
  failure(
    runInstaller(['--mode', 'bootstrap', '--harness', 'opencode'], { cwd: unowned.root, env: unowned.env }),
    /unmanaged|SuperReels cache|marker/iu, 'unowned cache directory',
  );
  assert.equal(readFileSync(userFile, 'utf8'), 'mine\n', 'an unowned cache directory must be left untouched');
  assert.ok(!existsSync(path.join(sharedLauncherDir(unowned), 'SKILL.md')), 'a refused unowned cache must not install the launcher');
});

featureTest('the menu routes option 1 to a local install, option 2 to the harness picker, and shows the option 3 warning before the prompt', { skip: ptySkip() }, () => {
  // Option 1: the existing local project install is unchanged.
  const localBox = createSandbox('menu-option-one');
  const optionOne = runExpect(`
    spawn $env(NODE) $env(INSTALLER)
    expect {
      -re {Choose 1, 2, or 3:} {}
      timeout { exit 90 }
    }
    send "1\\r"
    expect {
      -re {Installed or refreshed [0-9]+ skill\\(s\\)} {}
      timeout { exit 91 }
    }
    expect eof
    exit 0
  `, { cwd: localBox.project, env: localBox.env });
  assert.equal(optionOne.status, 0, `menu option 1 did not complete\n${diagnostics(optionOne)}`);
  for (const label of [
    '1) Install in the current project',
    '2) Install the SuperReels installer skill and offline cache',
    '3) Install skills globally (not recommended)',
  ]) {
    assert.ok(optionOne.stdout.includes(label), `menu must show the label ${JSON.stringify(label)}\n${optionOne.stdout}`);
  }
  assertProjectInstall(localBox.project, { label: 'menu option 1 install', bundled: true });

  // Option 2: reaches the harness selection; cancelling writes nothing.
  const cancelBox = createSandbox('menu-option-two-cancel');
  const optionTwo = runExpect(`
    spawn $env(NODE) $env(INSTALLER)
    expect {
      -re {Choose 1, 2, or 3:} {}
      timeout { exit 90 }
    }
    send "2\\r"
    expect {
      -re {[Hh]arness} {}
      timeout { exit 91 }
    }
    send "\\003"
    expect eof
    exit 0
  `, { cwd: cancelBox.project, env: cancelBox.env });
  assert.equal(optionTwo.status, 0, `menu option 2 did not reach the harness prompt and cancel\n${diagnostics(optionTwo)}`);
  assert.match(optionTwo.stdout, /3\) Install skills globally \(not recommended\)/u, 'the option 3 warning must be visible before the prompt');
  assertNoHomeArtifacts(cancelBox);
  assertNoManagedWrites(cancelBox.project);
});

after(() => {
  console.error(`[superreels-bootstrap.test] fixture root: ${TEMP_ROOT}`);
  if (failedTests > 0) {
    console.error('[superreels-bootstrap.test] tests failed; fixture root retained for inspection.');
    return;
  }
  if (process.platform === 'darwin' && existsSync('/usr/bin/trash')) {
    const res = spawnSync('/usr/bin/trash', [TEMP_ROOT], { encoding: 'utf8' });
    if (res.status === 0) {
      console.error('[superreels-bootstrap.test] fixture root moved to the Trash.');
      return;
    }
    console.error(`[superreels-bootstrap.test] trash cleanup unavailable (${res.error?.message ?? `exit ${res.status}`}); fixture root retained.`);
    return;
  }
  console.error('[superreels-bootstrap.test] fixture root retained (trash cleanup unavailable on this platform).');
});
