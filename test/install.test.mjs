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
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

const REPO_ROOT = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const INSTALLER = path.join(REPO_ROOT, 'install.mjs');

const BEGIN = '<!-- hyperframes-workflow:start -->';
const END = '<!-- hyperframes-workflow:end -->';

// The seven skill IDs the installer accepts, in the order validatePack sees them.
const SKILL_IDS = [
  'hyperframes', 'hyperframes-cli', 'hyperframes-designer', 'hyperframes-registry',
  'media-use', 'reverse-any-video', 'style-sampling',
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
// the bootstrap shipped instead.
function runInstaller(args, { cwd, env, script = INSTALLER }) {
  // Absolute argv entries; no shell is involved, so spaces in paths are safe.
  return spawnSync(process.execPath, [script, ...args], {
    cwd, env, encoding: 'utf8', timeout: 60_000,
  });
}

function runGit(args, { cwd, env }) {
  const res = spawnSync('git', args, { cwd, env, encoding: 'utf8', timeout: 60_000 });
  if (res.error) throw new Error(`git ${args.join(' ')} could not start: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed\n${diagnostics(res)}`);
  return res.stdout;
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

// Minimal committed local Git repository: managed guide, bootstrap template,
// and all seven supported skills with versioned, distinct text.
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
  'first install writes one managed block, seven skills with receipts, and preserves unrelated files',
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
    assert.match(res.stdout, /Installed or refreshed 7 skill\(s\)/u, 'first install must report seven skills');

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
  assert.match(second.stdout, /Up to date: 7 skill\(s\)/u, 'repeat install must report up to date');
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
    // The other six skills are present; only hyperframes-designer is omitted.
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

fixtureTest('bootstrap fills an isolated home cache and a cache-source install succeeds', () => {
  const box = createSandbox('bootstrap-cache');
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  // The sandbox project starts empty: the cache install must create everything.

  const bootstrap = runInstaller(['--mode', 'bootstrap', '--repo', repo], {
    cwd: box.root, env: box.env,
  });
  assertInstallerSuccess(bootstrap, 'bootstrap');

  const dest = path.join(
    box.home, 'Desktop', 'Hyperframes Video', 'Global-dir-test',
    '.opencode', 'skills', 'install-hyperframes-skills',
  );
  assert.ok(
    bootstrap.stdout.includes(`Installed global bootstrap at ${dest}`),
    'bootstrap must install under the isolated home',
  );
  const skillText = readFileSync(path.join(dest, 'SKILL.md'), 'utf8');
  assert.ok(
    skillText.includes(path.join(dest, 'install.mjs')),
    'bootstrap SKILL.md must render the installer placeholder with the isolated path',
  );
  assert.ok(existsSync(path.join(dest, 'install.mjs')), 'bootstrap must ship the installer launcher');
  const receipt = JSON.parse(readFileSync(path.join(dest, '.hyperframes-install.json'), 'utf8'));
  assert.equal(receipt.version, 1, 'bootstrap receipt must use version 1');
  assert.match(receipt.digest, /^[a-f0-9]{64}$/u, 'bootstrap receipt must carry a sha256 digest');
  const cachedSkills = readdirSync(path.join(dest, '.cache', 'pack', 'skills')).sort();
  assert.deepEqual(cachedSkills, [...SKILL_IDS].sort(), 'bootstrap cache must hold all seven skills');

  // Run the installer copy the bootstrap shipped, not the checkout's copy.
  const cacheInstall = runInstaller(['--mode', 'local', '--source', 'cache'], {
    cwd: box.project, env: box.env, script: path.join(dest, 'install.mjs'),
  });
  assertInstallerSuccess(cacheInstall, 'cache-source install');
  assert.match(
    cacheInstall.stdout, /Installed or refreshed 7 skill\(s\)/u,
    'cache install must report seven skills',
  );
  const agentsPath = path.join(box.project, 'AGENTS.md');
  assert.ok(existsSync(agentsPath), 'cache install must create the project guide');
  const agents = readFileSync(agentsPath, 'utf8');
  assert.equal(agents, managedBlock(1), 'created guide must be exactly the pack managed section');
  assertManagedGuide(agents, managedBlockOf(packGuide(1)), 'cache install guide');
  assertReceipts(path.join(box.project, '.opencode', 'skills'), SKILL_IDS);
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
