// Abrupt-interruption recovery tests for install.mjs (DA-002, tests only).
//   node --test test/install-recovery.test.mjs
// Each case installs fixture revision 1, commits revision 2, and cuts the
// upgrade at one exact rename or hard link via a test-only --import preload
// that wraps fs/promises rename and link (default export +
// syncBuiltinESMExports) and exits with sentinel 86 exactly when
// source/destination equals a fixture path from the environment — no timing
// race, no production hook. The next invocation must restore the preserved
// revision-1 content under the target .opencode first, then fail for the
// nonexistent local --repo; a retry must finish revision 2 coherently. The
// dirty-backup case hand-edits the saved backup of the interrupted
// transaction at the last changed skill's promotion (the guide publishes
// first): the installer must refuse for the ambiguous saved target before
// touching any live managed file and keep the active journal. Three further
// cases cover the guide-first publication: a cut right after the existing
// guide's move-to-backup must restore the prior guide when the live name is
// absent; a bounded preload saves independent user bytes to the live guide
// immediately before the real stage-to-guide publish (old rename, new hard
// link) for both a first install and an upgrade; and a bootstrap cut after
// the staged tree reaches the live root must make a cache install for a
// separate project refuse the pending recovery before any fetch or project
// write, with the next bootstrap run restoring the prior revision first.
// Two integrity cases close the audit: an external save on the already
// published guide after the last-skill cut must keep the editor bytes while
// only independently verified skills roll back; and a recovery interrupted
// right after parking must restore the exact parked editor bytes on the next
// run instead of silently the old guide. Three parked-path regressions
// follow: an independent file dropped at the legacy fixed parked path just
// before the park move is never renamed onto; an edit written through the
// parked inode immediately before the old-guide link fails the final
// verification closed with both paths named and keeps the journal; and a
// populated legacy UUID parked path is reported and preserved as a conflict.
// No network, credentials, real projects/home, or macOS tooling needed to
// execute.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { after, test } from 'node:test';

const REPO_ROOT = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const INSTALLER = path.join(REPO_ROOT, 'install.mjs');
const BEGIN = '<!-- hyperframes-workflow:start -->';
const END = '<!-- hyperframes-workflow:end -->';
const SENTINEL = 86;
const JOURNAL = '.hyperframes-install-transaction.json';
const SKILL_IDS = [
  'hyperframes', 'hyperframes-cli', 'hyperframes-designer', 'hyperframes-registry',
  'media-use', 'motion-designer', 'reverse-any-video', 'style-sampling',
];
const REVISION2_IDS = new Set(['media-use', 'reverse-any-video']);
const UNRELATED_RELS = ['docs/keep.md', 'data/notes.txt', '.opencode/skills/unrelated-notes/SKILL.md'];

// All fixtures live under the pre-approved temp area, realpath-resolved so
// the installer's own symlink checks and clone staging stay inside it.
const TMP_BASE = path.join(realpathSync(os.tmpdir()), 'opencode');
mkdirSync(TMP_BASE, { recursive: true });
const TEMP_ROOT = realpathSync(mkdtempSync(path.join(TMP_BASE, 'hyperframes-recovery-test-')));

// --- Runner ---------------------------------------------------------------

function diagnostics(res) {
  const status = res.status === null ? 'null' : String(res.status);
  const extra = `${res.signal ? `, signal ${res.signal}` : ''}${res.error ? `, error ${res.error.message}` : ''}`;
  return `exit status: ${status}${extra}\n--- stdout ---\n${res.stdout ?? ''}\n--- stderr ---\n${res.stderr ?? ''}`;
}

// Absolute argv with process.execPath; no shell is involved, bounded runtime.
function run(args, { cwd, env, script = INSTALLER, preload } = {}) {
  const argv = [...(preload ? ['--import', preload] : []), script, ...args];
  return spawnSync(process.execPath, argv, { cwd, env, encoding: 'utf8', timeout: 60_000 });
}

function ok(res, label) {
  assert.ok(!res.error, `${label}: installer did not run\n${diagnostics(res)}`);
  assert.equal(res.status, 0, `${label}: expected a successful exit\n${diagnostics(res)}`);
}

function sentinel(res, label) {
  assert.equal(
    res.status, SENTINEL,
    `${label}: the upgrade must stop at the rename sentinel (exit ${SENTINEL})\n${diagnostics(res)}`,
  );
}

// The recovery invocation must fail for the nonexistent source itself, with
// the failure kept separate from any lock refusal.
function badSource(res, label) {
  assert.ok(!res.error, `${label}: installer did not run\n${diagnostics(res)}`);
  assert.notEqual(res.status, 0, `${label}: expected a failure\n${diagnostics(res)}`);
  const output = `${res.stdout ?? ''}${res.stderr ?? ''}`;
  assert.match(output, /must be an existing regular directory/u, `${label}: must fail for the nonexistent source\n${diagnostics(res)}`);
  assert.doesNotMatch(output, /Another install may be running/u, `${label}: the source error must be separate from the lock\n${diagnostics(res)}`);
}

function runGit(args, { cwd, env }) {
  const res = spawnSync('git', args, { cwd, env, encoding: 'utf8', timeout: 60_000 });
  if (res.error) throw new Error(`git ${args.join(' ')} could not start: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed\n${diagnostics(res)}`);
  return res.stdout;
}

// --- Sandbox and isolated environment -------------------------------------

// Ambient keys children keep: PATH, plus the Windows runtime keys when
// running there. NODE_OPTIONS, GIT_*, HYPERFRAMES_* are never inherited.
const INHERITED_KEYS = process.platform === 'win32'
  ? ['PATH', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT']
  : ['PATH'];

function isolatedEnv({ home, tmp }) {
  const devNull = process.platform === 'win32' ? 'NUL' : '/dev/null';
  const env = {
    // Local fixture paths only: file protocol, no global/system Git config.
    HOME: home, USERPROFILE: home, TMPDIR: tmp, TMP: tmp, TEMP: tmp,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    GIT_ALLOW_PROTOCOL: 'file', GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_SYSTEM: devNull,
    GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never',
  };
  for (const wanted of INHERITED_KEYS) {
    const key = Object.hasOwn(process.env, wanted)
      ? wanted
      : Object.keys(process.env).find((candidate) => candidate.toLowerCase() === wanted.toLowerCase());
    if (key !== undefined) env[wanted] = process.env[key];
  }
  return env;
}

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

// --- Fixture repository ----------------------------------------------------

const managedBlock = (revision) => `${BEGIN}\nFixture managed guide, revision ${revision}.\n${END}`;
const packGuide = (revision) => `# Fixture pack guide\n\nPack text outside the managed block is never installed.\n${managedBlock(revision)}\n`;
const skillMarkdown = (id, revision) => `---\nname: ${id}\ndescription: Fixture ${id} skill.\n---\n\n# ${id}\n\nFixture revision ${revision} for ${id}.\n`;
const BOOTSTRAP_SKILL = '---\nname: install-hyperframes-skills\ndescription: Fixture bootstrap launcher.\n---\n\nRun: node "{{INSTALLER_PATH}}" --mode local --source cache\n';
const PROJECT_GUIDE_SEED = '# Project guide\n\nExisting unmanaged project text that every install must preserve.\n';
const UPGRADE_NOTE = 'New data added by the fixture upgrade commit.\n';
// Independent user bytes for the concurrent-save cases: no fixture text,
// always newline-terminated so a successful managed merge appends directly.
const USER_CONCURRENT = 'Concurrent user save during the install.\nIndependent bytes the installer must not clobber.\n';

// Committed local Git repository: managed guide, bootstrap template, and all
// eight supported skills at revision 1.
function createFixtureRepo(dir, env) {
  mkdirSync(path.join(dir, 'bootstrap'), { recursive: true });
  mkdirSync(path.join(dir, 'pack', 'skills'), { recursive: true });
  runGit(['init', '--quiet'], { cwd: dir, env });
  runGit(['config', 'user.name', 'Installer Fixture'], { cwd: dir, env });
  runGit(['config', 'user.email', 'fixture@invalid.example'], { cwd: dir, env });
  runGit(['config', 'commit.gpgsign', 'false'], { cwd: dir, env });
  runGit(['config', 'core.autocrlf', 'false'], { cwd: dir, env });
  writeFileSync(path.join(dir, 'pack', 'AGENTS.md'), packGuide(1));
  writeFileSync(path.join(dir, 'bootstrap', 'SKILL.md'), BOOTSTRAP_SKILL);
  for (const id of SKILL_IDS) {
    const skillDir = path.join(dir, 'pack', 'skills', id);
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(path.join(skillDir, 'SKILL.md'), skillMarkdown(id, 1));
  }
  runGit(['add', '-A'], { cwd: dir, env });
  runGit(['commit', '--quiet', '-m', 'fixture revision 1'], { cwd: dir, env });
  assert.match(runGit(['rev-parse', 'HEAD'], { cwd: dir, env }).trim(), /^[0-9a-f]{40}$/u, `fixture repo at ${dir} must have a commit`);
  assert.equal(runGit(['status', '--porcelain'], { cwd: dir, env }), '', `fixture repo at ${dir} must be clean`);
}

// Committed upgrade: new guide plus two changed skills (media-use gains a
// new data file).
function upgradeFixtureRepo(dir, env) {
  writeFileSync(path.join(dir, 'pack', 'AGENTS.md'), packGuide(2));
  writeFileSync(path.join(dir, 'pack', 'skills', 'media-use', 'SKILL.md'), skillMarkdown('media-use', 2));
  mkdirSync(path.join(dir, 'pack', 'skills', 'media-use', 'data'), { recursive: true });
  writeFileSync(path.join(dir, 'pack', 'skills', 'media-use', 'data', 'upgrade-note.md'), UPGRADE_NOTE);
  writeFileSync(path.join(dir, 'pack', 'skills', 'reverse-any-video', 'SKILL.md'), skillMarkdown('reverse-any-video', 2));
  runGit(['add', '-A'], { cwd: dir, env });
  runGit(['commit', '--quiet', '-m', 'fixture revision 2'], { cwd: dir, env });
}

function seedProject(project, { guide = true } = {}) {
  if (guide) writeFileSync(path.join(project, 'AGENTS.md'), PROJECT_GUIDE_SEED);
  mkdirSync(path.join(project, 'docs'), { recursive: true });
  writeFileSync(path.join(project, 'docs', 'keep.md'), 'Unrelated project doc.\n');
  mkdirSync(path.join(project, 'data'), { recursive: true });
  writeFileSync(path.join(project, 'data', 'notes.txt'), 'Unrelated project data.\n');
  const unrelated = path.join(project, '.opencode', 'skills', 'unrelated-notes', 'SKILL.md');
  mkdirSync(path.dirname(unrelated), { recursive: true });
  writeFileSync(unrelated, '---\nname: unrelated-notes\n---\n\nNot managed by this installer.\n');
}

// --- Test-only kill preload ------------------------------------------------

// Loaded with --import into the installer child for the interrupted run:
// patches rename and link via the fs/promises default export plus
// syncBuiltinESMExports, awaits the original, then exits with the sentinel
// exactly when source/destination equals the fixture path from the env.
// Both operations are wrapped so the guide-promotion cut triggers against
// the old rename(staged, guide) publication and the new hard-link one while
// the transition between them is in flight.
const KILL_PRELOAD = `
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';

const wantedSource = process.env.HYPERFRAMES_TEST_KILL_SRC;
const wantedDestination = process.env.HYPERFRAMES_TEST_KILL_DST;
const hit = (args) => (wantedSource && String(args[0]) === wantedSource)
  || (wantedDestination && String(args[1]) === wantedDestination);
const originalRename = fs.rename;
fs.rename = async (...args) => {
  const result = await originalRename.apply(fs, args);
  if (hit(args)) process.exit(${SENTINEL});
  return result;
};
const originalLink = fs.link;
fs.link = async (...args) => {
  const result = await originalLink.apply(fs, args);
  if (hit(args)) process.exit(${SENTINEL});
  return result;
};
syncBuiltinESMExports();
`;

function writeKillPreload(box) {
  const file = path.join(box.root, 'kill-on-rename.mjs');
  writeFileSync(file, KILL_PRELOAD);
  return pathToFileURL(file).href;
}

// --- Test-only concurrent-save preload -------------------------------------

// Loaded with --import into the installer child for the concurrent-guide
// cases: the first rename or hard link whose destination is the exact live
// fixture AGENTS.md — the real stage-to-guide publish under either the old
// rename or the new hard-link mechanism — first writes independent user
// bytes to that live path and drops a marker file, then lets the original
// operation proceed. One bounded save, exact fixture paths from the env, no
// sleeps, and no later wrapper can repeat or undo the save.
const EDIT_PRELOAD = `
import fs from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const liveGuide = process.env.HYPERFRAMES_TEST_EDIT_AGENTS;
const marker = process.env.HYPERFRAMES_TEST_EDIT_MARKER;
const bytes = process.env.HYPERFRAMES_TEST_EDIT_BYTES;
let saved = false;
const save = () => {
  if (saved) return;
  saved = true;
  writeFileSync(liveGuide, bytes);
  writeFileSync(marker, 'saved');
};
const originalRename = fs.rename;
fs.rename = async (...args) => {
  if (String(args[1]) === liveGuide) save();
  return originalRename.apply(fs, args);
};
const originalLink = fs.link;
fs.link = async (...args) => {
  if (String(args[1]) === liveGuide) save();
  return originalLink.apply(fs, args);
};
syncBuiltinESMExports();
`;

function writeEditPreload(box) {
  const file = path.join(box.root, 'concurrent-guide-save.mjs');
  writeFileSync(file, EDIT_PRELOAD);
  return pathToFileURL(file).href;
}

// --- Test-only parked-guide edit preload -----------------------------------

// Loaded with --import into the FIRST recovery run of the parked-editor case:
// it wraps rename (default export + syncBuiltinESMExports) and, for the one
// rename whose source is the exact live fixture AGENTS.md — the recovery's
// park move — writes independent editor bytes over the live guide just before
// the original park executes, then exits with the sentinel immediately after
// that park completes. Exact fixture paths from the environment, no sleeps,
// no production hook.
const PARK_EDIT_PRELOAD = `
import fs from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const liveGuide = process.env.HYPERFRAMES_TEST_PARK_AGENTS;
const bytes = process.env.HYPERFRAMES_TEST_PARK_BYTES;
if (!liveGuide) throw new Error('HYPERFRAMES_TEST_PARK_AGENTS is required');
if (bytes === undefined) throw new Error('HYPERFRAMES_TEST_PARK_BYTES is required');
const originalRename = fs.rename;
fs.rename = async (...args) => {
  const movingGuide = String(args[0]) === liveGuide;
  if (movingGuide) writeFileSync(liveGuide, bytes); // editor save just before the park
  const result = await originalRename.apply(fs, args);
  if (movingGuide) process.exit(${SENTINEL}); // stop immediately after the park
  return result;
};
syncBuiltinESMExports();
`;

function writeParkEditPreload(box) {
  const file = path.join(box.root, 'edit-guide-before-park.mjs');
  writeFileSync(file, PARK_EDIT_PRELOAD);
  return pathToFileURL(file).href;
}

// --- Test-only legacy parked-path hook preload ------------------------------

// Loaded with --import into the legacy-parked-path race recovery run: the
// first rename whose source is the exact live fixture AGENTS.md (the
// recovery's park move) first drops an independent file at the legacy fixed
// parked path from the environment, then lets the original rename proceed —
// which must go into the fresh private park directory and never rename onto
// that legacy file. Exact fixture paths from the environment, no sleeps.
const LEGACY_HOOK_PRELOAD = `
import fs from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const liveGuide = process.env.HYPERFRAMES_TEST_PARK_AGENTS;
const legacyPath = process.env.HYPERFRAMES_TEST_LEGACY_PARK;
const bytes = process.env.HYPERFRAMES_TEST_LEGACY_BYTES;
if (!liveGuide) throw new Error('HYPERFRAMES_TEST_PARK_AGENTS is required');
if (!legacyPath) throw new Error('HYPERFRAMES_TEST_LEGACY_PARK is required');
const originalRename = fs.rename;
fs.rename = async (...args) => {
  if (String(args[0]) === liveGuide) writeFileSync(legacyPath, bytes); // just before the park move
  return originalRename.apply(fs, args);
};
syncBuiltinESMExports();
`;

function writeLegacyHookPreload(box) {
  const file = path.join(box.root, 'drop-legacy-path-before-park.mjs');
  writeFileSync(file, LEGACY_HOOK_PRELOAD);
  return pathToFileURL(file).href;
}

// --- Test-only parked-edit-at-link preload ---------------------------------

// Loaded with --import into the parked-editor resume run: the first hard link
// into the exact live fixture AGENTS.md (the captured-old restore) first
// edits the parked guide file from the environment with independent bytes —
// a write through the parked inode after preflight and immediately before the
// old-guide link — then lets the original link proceed. Exact fixture paths
// from the environment, no sleeps.
const PARK_EDIT_AT_LINK_PRELOAD = `
import fs from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const liveGuide = process.env.HYPERFRAMES_TEST_RESTORE_AGENTS;
const parked = process.env.HYPERFRAMES_TEST_RESTORE_PARK;
const bytes = process.env.HYPERFRAMES_TEST_RESTORE_BYTES;
if (!liveGuide) throw new Error('HYPERFRAMES_TEST_RESTORE_AGENTS is required');
if (!parked) throw new Error('HYPERFRAMES_TEST_RESTORE_PARK is required');
let edited = false;
const originalLink = fs.link;
fs.link = async (...args) => {
  if (!edited && String(args[1]) === liveGuide) {
    edited = true;
    writeFileSync(parked, bytes); // edit the parked object immediately before the link
  }
  return originalLink.apply(fs, args);
};
syncBuiltinESMExports();
`;

function writeParkEditAtLinkPreload(box) {
  const file = path.join(box.root, 'edit-parked-before-restore-link.mjs');
  writeFileSync(file, PARK_EDIT_AT_LINK_PRELOAD);
  return pathToFileURL(file).href;
}

// --- Byte snapshots of the installed managed trees -------------------------

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

// One byte snapshot helper: relative path -> sha256 for everything under a
// root, skipping installer receipts (.hyperframes-install.json) whose digest
// is self-referential — the installer's own ownership check validates those
// on the next run. A missing child leaves its keys absent, so a lost
// component reads as a missing key rather than a crash.
function collect(root, prefix, out = {}) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.name === '.hyperframes-install.json') continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) collect(full, rel, out);
    else out[rel] = sha256(readFileSync(full));
  }
  return out;
}

const tree = (root) => collect(root, '');

// Installed managed project tree: guide plus the eight fixture skills.
function snapshotManaged(project) {
  const out = { 'AGENTS.md': sha256(readFileSync(path.join(project, 'AGENTS.md'))) };
  for (const id of SKILL_IDS) {
    const dir = path.join(project, '.opencode', 'skills', id);
    if (existsSync(dir)) collect(dir, `.opencode/skills/${id}`, out);
  }
  return out;
}

// The exact bytes each generation must have, derived from fixture text.
function skillEntries(prefix, gen) {
  const out = {};
  for (const id of SKILL_IDS) {
    const rev = gen === 1 || !REVISION2_IDS.has(id) ? 1 : 2;
    out[`${prefix}${id}/SKILL.md`] = sha256(Buffer.from(skillMarkdown(id, rev)));
  }
  if (gen === 2) out[`${prefix}media-use/data/upgrade-note.md`] = sha256(Buffer.from(UPGRADE_NOTE));
  return out;
}

const expectedManaged = (gen) => ({
  'AGENTS.md': sha256(Buffer.from(PROJECT_GUIDE_SEED + managedBlock(gen))),
  ...skillEntries('.opencode/skills/', gen),
});

function expectedBootstrap(dest, gen) {
  return {
    'SKILL.md': sha256(Buffer.from(BOOTSTRAP_SKILL.replaceAll('{{INSTALLER_PATH}}', path.join(dest, 'install.mjs')))),
    'install.mjs': sha256(readFileSync(INSTALLER)),
    '.cache/pack/AGENTS.md': sha256(Buffer.from(packGuide(gen))),
    ...skillEntries('.cache/pack/skills/', gen),
  };
}

function assertUnrelated(box, before, label) {
  for (const [index, rel] of UNRELATED_RELS.entries()) {
    assert.deepEqual(readFileSync(path.join(box.project, rel)), before[index], `${label}: unrelated file must be unchanged: ${rel}`);
  }
}

// The interrupted transaction's saved old media-use: children of .opencode
// (other than the live skills tree) containing media-use/SKILL.md. The first
// install's backup stays empty, so only the interrupted run matches.
function savedMediaUseCopies(opencode) {
  return readdirSync(opencode, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'skills')
    .map((entry) => path.join(opencode, entry.name, 'media-use', 'SKILL.md'))
    .filter((candidate) => existsSync(candidate));
}

// The interrupted transaction's parked guide: the unique fresh
// guide-park-<suffix> directory under this transaction's own backup that
// holds a populated AGENTS.md (empty mkdtemp attempts are ignored).
function locateParkedGuide(backupDir) {
  const parks = readdirSync(backupDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('guide-park-'))
    .map((entry) => path.join(backupDir, entry.name, 'AGENTS.md'))
    .filter((guide) => existsSync(guide));
  assert.equal(
    parks.length, 1,
    `expected exactly one populated parked guide under ${backupDir}, found ${parks.length}: ${parks.join(', ') || 'none'}`,
  );
  return parks[0];
}

// --- Tests -----------------------------------------------------------------

let failedTests = 0;

function fixtureTest(name, fn) {
  test(name, { timeout: 180_000 }, async () => {
    try {
      await fn();
    } catch (error) {
      failedTests += 1;
      throw error;
    }
  });
}

// Shared setup for the project interruption points: seeded project at
// revision 1, committed revision 2, and a sentinel cut at the chosen rename.
function cutProject(name, killPoint) {
  const box = createSandbox(`recovery-${name}`);
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  seedProject(box.project);
  const agents = path.join(box.project, 'AGENTS.md');
  const opencode = path.join(box.project, '.opencode');
  const installArgs = ['--mode', 'local', '--repo', repo, '--project', box.project];

  ok(run(installArgs, { cwd: box.root, env: box.env }), 'revision-1 install');
  assert.deepEqual(snapshotManaged(box.project), expectedManaged(1), 'revision-1 install must produce the fixture revision-1 tree');
  upgradeFixtureRepo(repo, box.env);

  const killEnv = { ...box.env };
  if (killPoint === 'gap') killEnv.HYPERFRAMES_TEST_KILL_SRC = path.join(opencode, 'skills', 'media-use');
  else if (killPoint === 'guideMove') killEnv.HYPERFRAMES_TEST_KILL_SRC = agents;
  else if (killPoint === 'lastSkill') killEnv.HYPERFRAMES_TEST_KILL_DST = path.join(opencode, 'skills', 'reverse-any-video');
  else killEnv.HYPERFRAMES_TEST_KILL_DST = agents;
  sentinel(run(installArgs, { cwd: box.root, env: killEnv, preload: writeKillPreload(box) }), name);
  return { box, agents, opencode, installArgs };
}

// Shared flow for both project interruption points: revision-1 install,
// revision-2 commit, sentinel interruption with one distinguishing partial
// state, recovery against a nonexistent source, coherent revision-2 retry.
function projectCase(kind) {
  const { box, agents, opencode, installArgs } = cutProject(kind, kind);
  const unrelatedBefore = UNRELATED_RELS.map((rel) => readFileSync(path.join(box.project, rel)));

  // One distinguishing partial state per kill point.
  if (kind === 'gap') {
    assert.ok(!existsSync(path.join(opencode, 'skills', 'media-use')), 'gap: media-use must be missing from the live tree after the sentinel');
  } else {
    assert.equal(readFileSync(agents, 'utf8'), PROJECT_GUIDE_SEED + managedBlock(2), 'guide: the live guide must already be revision 2 after the sentinel');
  }

  // Recovery: full previous content restored first, then the source failure.
  const badRepo = path.join(box.root, 'missing-repo');
  const recovery = run(['--mode', 'local', '--repo', badRepo, '--project', box.project], { cwd: box.root, env: box.env });
  badSource(recovery, `${kind} recovery`);
  assert.deepEqual(snapshotManaged(box.project), expectedManaged(1), `${kind} recovery: the full previous content must be restored (partial old/new)`);
  assertUnrelated(box, unrelatedBefore, `${kind} recovery`);
  assert.equal(existsSync(path.join(opencode, JOURNAL)), false, `${kind} recovery: the active transaction must be gone`);

  // A retry with the valid repository finishes revision 2 coherently.
  ok(run(installArgs, { cwd: box.root, env: box.env }), `${kind} retry`);
  assert.deepEqual(snapshotManaged(box.project), expectedManaged(2), `${kind} retry: coherent revision-2 artifacts`);
  assertUnrelated(box, unrelatedBefore, `${kind} retry`);
}

// A saved previous target edited by hand after the interruption is
// ambiguous: the finished installer must refuse before touching any live
// managed file, keep the exact edited backup bytes, and leave the active
// transaction in place for manual inspection. The cut is the last changed
// skill's live promotion (reverse-any-video): under guide-first publication
// the guide is already revision 2 there and media-use's backup already
// exists, which is the state this case needs.
function ambiguityCase() {
  const { box, agents, opencode } = cutProject('ambiguity', 'lastSkill');

  // Precondition of this cut: the live guide is already revision 2 and every
  // managed component exists, so the whole live tree can be snapshotted.
  assert.equal(readFileSync(agents, 'utf8'), PROJECT_GUIDE_SEED + managedBlock(2), 'ambiguity: the live guide must already be revision 2 after the sentinel');
  for (const id of SKILL_IDS) {
    assert.ok(existsSync(path.join(opencode, 'skills', id)), `ambiguity: no component may be missing after the sentinel (${id})`);
  }
  const liveAfterCut = snapshotManaged(box.project);
  const unrelatedBefore = UNRELATED_RELS.map((rel) => readFileSync(path.join(box.project, rel)));

  // Locate this interrupted transaction's saved old media-use and edit it by
  // hand; the live tree and every other fixture stay untouched.
  const saved = savedMediaUseCopies(opencode);
  assert.equal(saved.length, 1, `ambiguity: exactly one saved old media-use copy is expected, found: ${saved.join(', ') || 'none'}`);
  const savedPath = saved[0];
  assert.equal(readFileSync(savedPath, 'utf8'), skillMarkdown('media-use', 1), 'ambiguity: the saved copy must be the old revision-1 media-use');
  const editedSaved = Buffer.concat([readFileSync(savedPath), Buffer.from('\nManual edit to the saved previous media-use.\n')]);
  writeFileSync(savedPath, editedSaved);

  // Same mode with a deliberately invalid source: the refusal must be for the
  // ambiguous saved target — never the underlying bad source — and no live
  // managed byte may change.
  const badRepo = path.join(box.root, 'missing-repo');
  const refusal = run(['--mode', 'local', '--repo', badRepo, '--project', box.project], { cwd: box.root, env: box.env });
  assert.ok(!refusal.error, `ambiguity: the refusal run must execute\n${diagnostics(refusal)}`);
  assert.notEqual(refusal.status, 0, `ambiguity: the installer must refuse\n${diagnostics(refusal)}`);
  const output = `${refusal.stdout ?? ''}${refusal.stderr ?? ''}`;
  assert.match(
    output, /modif|invalid|conflict|refus/iu,
    `ambiguity: must refuse for the modified saved target, not for the underlying bad source\n${diagnostics(refusal)}`,
  );
  assert.deepEqual(snapshotManaged(box.project), liveAfterCut, 'ambiguity: no live managed byte may change on refusal');
  assert.deepEqual(readFileSync(savedPath), editedSaved, 'ambiguity: the exact edited backup bytes must be preserved for inspection');
  assertUnrelated(box, unrelatedBefore, 'ambiguity refusal');
  assert.equal(existsSync(path.join(opencode, JOURNAL)), true, 'ambiguity: the active transaction must stay for manual inspection');
}

// Bootstrap flow: the sentinel moves the live bootstrap root to its backup,
// rollback means the whole live tree returns byte-for-byte, and the restored
// shipped launcher is run once against the cache.
function bootstrapCase() {
  const box = createSandbox('recovery-bootstrap');
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  const dest = bootstrapDest(box);
  const opencode = path.dirname(path.dirname(dest));
  const installArgs = ['--mode', 'legacy-bootstrap', '--repo', repo];

  ok(run(installArgs, { cwd: box.root, env: box.env }), 'revision-1 bootstrap');
  assert.deepEqual(tree(dest), expectedBootstrap(dest, 1), 'revision-1 bootstrap must produce the fixture revision-1 tree');

  upgradeFixtureRepo(repo, box.env);

  sentinel(run(installArgs, {
    cwd: box.root, env: { ...box.env, HYPERFRAMES_TEST_KILL_SRC: dest }, preload: writeKillPreload(box),
  }), 'bootstrap');
  assert.ok(!existsSync(dest), 'bootstrap: the live bootstrap tree must be missing after the sentinel');

  const badRepo = path.join(box.root, 'missing-repo');
  const recovery = run(['--mode', 'legacy-bootstrap', '--repo', badRepo], { cwd: box.root, env: box.env });
  badSource(recovery, 'bootstrap recovery');
  assert.ok(existsSync(dest), 'bootstrap recovery: missing component: the live bootstrap tree');
  assert.deepEqual(tree(dest), expectedBootstrap(dest, 1), 'bootstrap recovery: the full previous tree must be restored');
  assert.equal(existsSync(path.join(opencode, JOURNAL)), false, 'bootstrap recovery: the active transaction must be gone');

  // The restored shipped launcher still installs revision 1 from the cache.
  const cacheProject = path.join(box.root, 'cache-project');
  mkdirSync(cacheProject, { recursive: true });
  seedProject(cacheProject);
  ok(run(['--mode', 'local', '--source', 'cache', '--project', cacheProject], {
    cwd: box.root, env: box.env, script: path.join(dest, 'install.mjs'),
  }), 'revision-1 cache install via the shipped launcher');
  assert.deepEqual(snapshotManaged(cacheProject), expectedManaged(1), 'revision-1 cache install content');

  // A retry with the valid repository publishes coherent revision 2; a cache
  // install through the checkout installer then validates the new receipt.
  ok(run(installArgs, { cwd: box.root, env: box.env }), 'bootstrap retry');
  assert.deepEqual(tree(dest), expectedBootstrap(dest, 2), 'bootstrap retry: coherent revision-2 artifacts');
  const cacheProject2 = path.join(box.root, 'cache-project-rev2');
  mkdirSync(cacheProject2, { recursive: true });
  seedProject(cacheProject2);
  ok(run(['--mode', 'local', '--source', 'cache', '--project', cacheProject2], { cwd: box.root, env: box.env }), 'revision-2 cache install');
  assert.deepEqual(snapshotManaged(cacheProject2), expectedManaged(2), 'revision-2 cache install content');
}

// Cut right after the existing guide's move-to-backup (the rename whose
// source is the exact live AGENTS.md): the live name is absent and the
// journal's backup holds the prior guide. Recovery must restore that exact
// prior guide, then a retry must finish revision 2. Against a runtime whose
// guide publication never moves the live name away this cut never triggers
// and the case is red at the sentinel assertion.
function guideMoveCase() {
  const { box, agents, opencode, installArgs } = cutProject('guide-move', 'guideMove');
  const unrelatedBefore = UNRELATED_RELS.map((rel) => readFileSync(path.join(box.project, rel)));

  assert.equal(existsSync(agents), false, 'guide move: the live guide must be absent right after the move-to-backup cut');
  const plan = JSON.parse(readFileSync(path.join(opencode, JOURNAL), 'utf8'));
  const savedGuide = path.join(opencode, plan.backup, 'AGENTS.md');
  assert.equal(
    readFileSync(savedGuide, 'utf8'), PROJECT_GUIDE_SEED + managedBlock(1),
    'guide move: the exact prior guide bytes must sit in the transaction backup',
  );

  const badRepo = path.join(box.root, 'missing-repo');
  const recovery = run(['--mode', 'local', '--repo', badRepo, '--project', box.project], { cwd: box.root, env: box.env });
  badSource(recovery, 'guide move recovery');
  assert.deepEqual(snapshotManaged(box.project), expectedManaged(1), 'guide move recovery: the prior guide must be restored when the live name is absent');
  assertUnrelated(box, unrelatedBefore, 'guide move recovery');
  assert.equal(existsSync(path.join(opencode, JOURNAL)), false, 'guide move recovery: the active transaction must be gone');

  ok(run(installArgs, { cwd: box.root, env: box.env }), 'guide move retry');
  assert.deepEqual(snapshotManaged(box.project), expectedManaged(2), 'guide move retry: coherent revision-2 artifacts');
  assertUnrelated(box, unrelatedBefore, 'guide move retry');
}

// One view of the two skills revision 2 changes: 0 = neither is installed,
// 1 or 2 = both on that generation, -1 = unparseable, 'MIXED' = partially
// promoted — the ambiguous state no invocation may leave behind.
function changedGenerations(project) {
  const observed = new Set();
  for (const id of REVISION2_IDS) {
    const file = path.join(project, '.opencode', 'skills', id, 'SKILL.md');
    if (!existsSync(file)) {
      observed.add(0);
      continue;
    }
    const match = /Fixture revision (\d+)/u.exec(readFileSync(file, 'utf8'));
    observed.add(match ? Number(match[1]) : -1);
  }
  return observed.size === 1 ? [...observed][0] : 'MIXED';
}

// A concurrent process saves independent bytes to the live guide immediately
// before the real stage-to-guide publish (old rename, new hard link). The
// installer must fail without clobbering the save, must leave every old
// generation intact (the guide publishes before any staged skill), and the
// next valid invocation must keep the user bytes and never leave ambiguous
// mixed skill generations. The marker file proves the save really ran; the
// assertions are never simulated over a skipped hook.
function concurrentCase(kind) {
  const box = createSandbox(`concurrent-${kind}`);
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  seedProject(box.project, { guide: kind === 'upgrade' });
  const agents = path.join(box.project, 'AGENTS.md');
  const installArgs = ['--mode', 'local', '--repo', repo, '--project', box.project];

  if (kind === 'upgrade') {
    ok(run(installArgs, { cwd: box.root, env: box.env }), 'revision-1 install');
    assert.deepEqual(snapshotManaged(box.project), expectedManaged(1), 'revision-1 install must produce the fixture revision-1 tree');
    upgradeFixtureRepo(repo, box.env);
    assert.equal(readFileSync(agents, 'utf8'), PROJECT_GUIDE_SEED + managedBlock(1), 'upgrade: the captured guide must be revision 1 before the concurrent save');
  } else {
    assert.equal(existsSync(agents), false, 'first install: no AGENTS.md may exist before the install');
  }

  const marker = path.join(box.root, 'concurrent-guide-save.marker');
  const res = run(installArgs, {
    cwd: box.root,
    env: {
      ...box.env,
      HYPERFRAMES_TEST_EDIT_AGENTS: agents,
      HYPERFRAMES_TEST_EDIT_MARKER: marker,
      HYPERFRAMES_TEST_EDIT_BYTES: USER_CONCURRENT,
    },
    preload: writeEditPreload(box),
  });
  assert.equal(existsSync(marker), true, `${kind}: the concurrent guide save must fire inside the installer before the stage-to-guide publish`);
  assert.notEqual(res.status, 0, `${kind}: the installer must fail for the concurrent guide save\n${diagnostics(res)}`);
  assert.equal(readFileSync(agents, 'utf8'), USER_CONCURRENT, `${kind}: the independent user bytes must stay live at ${agents}`);

  // The guide publishes before any staged skill, so a failed publish leaves
  // the old generations intact: no replaced or half-replaced skill.
  const { 'AGENTS.md': _guideAfterCut, ...skillsAfterCut } = snapshotManaged(box.project);
  if (kind === 'upgrade') {
    assert.deepEqual(skillsAfterCut, skillEntries('.opencode/skills/', 1), `${kind}: no staged skill may be replaced while the guide publish fails`);
  } else {
    for (const id of SKILL_IDS) {
      assert.equal(
        existsSync(path.join(box.project, '.opencode', 'skills', id)), false,
        `${kind}: no staged skill may reach the live tree before the guide publishes (${id})`,
      );
    }
  }

  // The next valid invocation keeps the user's bytes and ends coherent:
  // finished, or refusing for the kept transaction — never with the changed
  // skills on different generations.
  const next = run(installArgs, { cwd: box.root, env: box.env });
  assert.ok(!next.error, `${kind}: the next valid invocation must execute\n${diagnostics(next)}`);
  assert.match(readFileSync(agents, 'utf8'), /Concurrent user save/u, `${kind}: the user's bytes must survive the next valid invocation`);
  assert.notEqual(changedGenerations(box.project), 'MIXED', `${kind}: the next valid invocation must not leave ambiguous mixed skill generations`);
  if (next.status === 0) {
    const { 'AGENTS.md': _guideNext, ...skillsNext } = snapshotManaged(box.project);
    const generation = kind === 'upgrade' ? 2 : 1;
    assert.deepEqual(skillsNext, skillEntries('.opencode/skills/', generation), `${kind}: a successful next invocation must finish revision ${generation} coherently`);
    assert.equal(
      readFileSync(agents, 'utf8'), USER_CONCURRENT + managedBlock(generation),
      `${kind}: a successful next invocation must keep the user bytes and publish the managed block`,
    );
  } else {
    assert.match(
      `${next.stdout ?? ''}${next.stderr ?? ''}`,
      /journal|interrupt|unexpected|refus/iu,
      `${kind}: a failing next invocation must refuse for the kept transaction, not crash\n${diagnostics(next)}`,
    );
  }
}

// A cut after the staged bootstrap tree reaches the live root — the rename
// whose destination is the exact home bootstrap root, before the journal
// commit — leaves the new pack live and the transaction active. A cache
// install for a separate project must refuse that pending recovery without
// touching the project and without staging any cache snapshot; the next real
// bootstrap run must restore the prior revision first, then fail for the
// nonexistent source.
function bootstrapPendingCase() {
  const box = createSandbox('recovery-bootstrap-pending');
  const repo = path.join(box.root, 'repo');
  createFixtureRepo(repo, box.env);
  const dest = bootstrapDest(box);
  const opencode = path.dirname(path.dirname(dest));
  const installArgs = ['--mode', 'legacy-bootstrap', '--repo', repo];

  ok(run(installArgs, { cwd: box.root, env: box.env }), 'revision-1 bootstrap');
  assert.deepEqual(tree(dest), expectedBootstrap(dest, 1), 'revision-1 bootstrap must produce the fixture revision-1 tree');
  upgradeFixtureRepo(repo, box.env);

  sentinel(run(installArgs, {
    cwd: box.root, env: { ...box.env, HYPERFRAMES_TEST_KILL_DST: dest }, preload: writeKillPreload(box),
  }), 'bootstrap publish');

  // Cut precondition: the new live pack is revision 2 and its transaction is
  // still active — the commit record never happened.
  assert.deepEqual(tree(dest), expectedBootstrap(dest, 2), 'pending bootstrap: the new live pack must be revision 2 after the cut');
  assert.equal(existsSync(path.join(opencode, JOURNAL)), true, 'pending bootstrap: the transaction journal must still be active');

  // A cache install for a separate project must refuse the pending recovery
  // before any fetch or project write.
  const cacheProject = path.join(box.root, 'pending-cache-project');
  mkdirSync(cacheProject, { recursive: true });
  seedProject(cacheProject);
  const cacheBefore = tree(cacheProject);
  const refused = run(['--mode', 'local', '--source', 'cache', '--project', cacheProject], { cwd: box.root, env: box.env });
  assert.ok(!refused.error, `pending cache: the refusal run must execute\n${diagnostics(refused)}`);
  assert.notEqual(refused.status, 0, `pending cache: the cache install must refuse the pending recovery\n${diagnostics(refused)}`);
  const refusalOutput = `${refused.stdout ?? ''}${refused.stderr ?? ''}`;
  assert.match(refusalOutput, /pending|interrupted|journal/iu, `pending cache: must refuse for the pending recovery\n${diagnostics(refused)}`);
  assert.doesNotMatch(refusalOutput, /Cache snapshot retained/iu, `pending cache: must never fetch the cache\n${diagnostics(refused)}`);
  assert.deepEqual(tree(cacheProject), cacheBefore, 'pending cache: the separate project must be unchanged');
  assert.equal(
    readdirSync(box.tmp).filter((name) => name.startsWith('hyperframes-cache-')).length, 0,
    'pending cache: no cache snapshot may be staged in the isolated temp dir',
  );

  // The next real bootstrap run restores the prior revision first, then
  // fails for the nonexistent source.
  const badRepo = path.join(box.root, 'missing-repo');
  const recovery = run(['--mode', 'legacy-bootstrap', '--repo', badRepo], { cwd: box.root, env: box.env });
  badSource(recovery, 'pending bootstrap recovery');
  assert.ok(existsSync(dest), 'pending bootstrap recovery: missing component: the live bootstrap tree');
  assert.deepEqual(tree(dest), expectedBootstrap(dest, 1), 'pending bootstrap recovery: the prior revision-1 tree must be restored first');
  assert.equal(existsSync(path.join(opencode, JOURNAL)), false, 'pending bootstrap recovery: the active transaction must be gone');
}

// An external save lands on the live guide after the cut (the publication
// already happened at the last-skill cut): recovery must keep the editor's
// bytes untouched, roll back only the independently verified skills to the
// previous generation, retain the captured prior guide, and close the
// journal — the source failure comes only after that recovery.
function externalGuideEditCase() {
  const { box, agents, opencode } = cutProject('external-edit', 'lastSkill');
  const unrelatedBefore = UNRELATED_RELS.map((rel) => readFileSync(path.join(box.project, rel)));

  // Cut precondition: the guide is published and both changed skills are
  // promoted; the transaction is still active.
  assert.equal(readFileSync(agents, 'utf8'), PROJECT_GUIDE_SEED + managedBlock(2), 'external edit: the guide must be published before the cut');
  assert.equal(existsSync(path.join(opencode, JOURNAL)), true, 'external edit: the transaction must be active after the cut');

  // External in-place save after the cut: the bytes differ from our
  // publication (the inode may still be ours because the edit is in place).
  const editorBytes = 'Editor replaced the guide after the install cut.\nNo installer bytes may be lost.\n';
  writeFileSync(agents, editorBytes);
  const plan = JSON.parse(readFileSync(path.join(opencode, JOURNAL), 'utf8'));
  const capturedPath = path.join(opencode, plan.backup, 'AGENTS.md');
  const capturedBefore = readFileSync(capturedPath);

  const badRepo = path.join(box.root, 'missing-repo');
  const recovery = run(['--mode', 'local', '--repo', badRepo, '--project', box.project], { cwd: box.root, env: box.env });
  badSource(recovery, 'external guide edit recovery');
  assert.match(recovery.stdout, /Rolled back an interrupted install/u, 'external edit: recovery must complete before the source failure');

  // No guide bytes lost: the editor's file is live and untouched, and the
  // captured prior guide is still retained in the transaction backup.
  assert.equal(readFileSync(agents, 'utf8'), editorBytes, 'external edit: the editor bytes must stay live');
  assert.match(recovery.stdout, /preserved untouched/u, 'external edit: the kept concurrent guide must be reported');
  assert.deepEqual(readFileSync(capturedPath), capturedBefore, 'external edit: the captured prior guide must be retained');
  // Only the independently verified skills rolled back to the previous
  // generation; the guide is never part of that rollback.
  assert.deepEqual(
    Object.fromEntries(Object.entries(snapshotManaged(box.project)).filter(([key]) => key !== 'AGENTS.md')),
    skillEntries('.opencode/skills/', 1),
    'external edit: both changed skills must return coherently to revision 1',
  );
  assertUnrelated(box, unrelatedBefore, 'external guide edit recovery');
  assert.equal(existsSync(path.join(opencode, JOURNAL)), false, 'external edit: the active transaction must be gone');
}

// The first recovery is interrupted exactly after the guide was parked: the
// preload writes independent editor bytes over the live guide just before the
// park rename and exits right after it. The next run must restore those exact
// parked editor bytes — never silently the old guide — keep the restored old
// skills, report the concurrent edit, and close the journal before the source
// failure.
function parkedEditorRestoreCase() {
  const { box, agents, opencode } = cutProject('parked-editor', 'lastSkill');
  const unrelatedBefore = UNRELATED_RELS.map((rel) => readFileSync(path.join(box.project, rel)));
  const badRepo = path.join(box.root, 'missing-repo');

  assert.equal(readFileSync(agents, 'utf8'), PROJECT_GUIDE_SEED + managedBlock(2), 'parked editor: the guide must be published before recovery');
  const plan = JSON.parse(readFileSync(path.join(opencode, JOURNAL), 'utf8'));
  const backupDir = path.join(opencode, plan.backup);
  const editorBytes = 'Editor bytes parked mid-recovery.\nMust come back exactly.\n';

  // First recovery: directory rollbacks run first, then the park move is
  // interrupted immediately after the synthetic editor save.
  const interrupted = run(['--mode', 'local', '--repo', badRepo, '--project', box.project], {
    cwd: box.root,
    env: { ...box.env, HYPERFRAMES_TEST_PARK_AGENTS: agents, HYPERFRAMES_TEST_PARK_BYTES: editorBytes },
    preload: writeParkEditPreload(box),
  });
  sentinel(interrupted, 'parked editor first recovery');
  // The unique park directory exists only after the interrupted park.
  const parkedPath = locateParkedGuide(backupDir);

  // Known state: skills already rolled back, live guide absent, the exact
  // editor bytes parked in the fresh private park directory, the captured
  // prior guide untouched, journal still active.
  assert.equal(changedGenerations(box.project), 1, 'parked editor: the skills must already be at revision 1 after the interrupted recovery');
  assert.equal(existsSync(agents), false, 'parked editor: the live guide must be absent right after the park');
  assert.equal(readFileSync(parkedPath, 'utf8'), editorBytes, 'parked editor: the editor bytes must sit in the private park directory');
  assert.equal(
    readFileSync(path.join(backupDir, 'AGENTS.md'), 'utf8'), PROJECT_GUIDE_SEED + managedBlock(1),
    'parked editor: the captured prior guide must still be retained',
  );
  assert.equal(existsSync(path.join(opencode, JOURNAL)), true, 'parked editor: the journal must still be active');

  // Next run: restore the exact editor bytes, keep the old skills, close the
  // journal, then fail for the nonexistent source.
  const recovery = run(['--mode', 'local', '--repo', badRepo, '--project', box.project], { cwd: box.root, env: box.env });
  badSource(recovery, 'parked editor recovery');
  assert.match(recovery.stdout, /Rolled back an interrupted install/u, 'parked editor: recovery must complete before the source failure');
  assert.equal(readFileSync(agents, 'utf8'), editorBytes, 'parked editor: the exact editor bytes must be restored to the live guide');
  assert.match(recovery.stdout, /concurrent guide edit parked/u, 'parked editor: the concurrent edit must be reported');
  assert.equal(readFileSync(parkedPath, 'utf8'), editorBytes, 'parked editor: the parked artifact must be retained as an alias');
  assert.deepEqual(
    Object.fromEntries(Object.entries(snapshotManaged(box.project)).filter(([key]) => key !== 'AGENTS.md')),
    skillEntries('.opencode/skills/', 1),
    'parked editor: the old skills must remain coherently at revision 1',
  );
  assertUnrelated(box, unrelatedBefore, 'parked editor recovery');
  assert.equal(existsSync(path.join(opencode, JOURNAL)), false, 'parked editor: the active transaction must be gone');
}

// Regression (race on the legacy fixed parked path): just before the
// recovery's park move, an independent file appears at the legacy fixed
// parked path. The fresh private park directory means that file is never
// renamed onto or overwritten; recovery completes, restores the preserved
// guide, and the independent contents survive byte-for-byte.
function legacyParkedPathRaceCase() {
  const { box, agents, opencode } = cutProject('legacy-race', 'lastSkill');
  const plan = JSON.parse(readFileSync(path.join(opencode, JOURNAL), 'utf8'));
  const backupDir = path.join(opencode, plan.backup);
  const legacyPath = path.join(backupDir, 'failed-AGENTS.md');
  const legacyBytes = 'Independent file at the legacy parked path.\nMust never be renamed onto.\n';
  const badRepo = path.join(box.root, 'missing-repo');

  const recovery = run(['--mode', 'local', '--repo', badRepo, '--project', box.project], {
    cwd: box.root,
    env: {
      ...box.env,
      HYPERFRAMES_TEST_PARK_AGENTS: agents,
      HYPERFRAMES_TEST_LEGACY_PARK: legacyPath,
      HYPERFRAMES_TEST_LEGACY_BYTES: legacyBytes,
    },
    preload: writeLegacyHookPreload(box),
  });
  badSource(recovery, 'legacy parked path race recovery');
  assert.match(recovery.stdout, /Rolled back an interrupted install/u, 'legacy race: recovery must complete before the source failure');
  assert.equal(
    readFileSync(legacyPath, 'utf8'), legacyBytes,
    'legacy race: the independent file at the legacy path must never be overwritten',
  );
  const parkedPath = locateParkedGuide(backupDir);
  assert.equal(
    readFileSync(parkedPath, 'utf8'), PROJECT_GUIDE_SEED + managedBlock(2),
    'legacy race: our publication must be parked in the fresh private directory',
  );
  assert.equal(
    readFileSync(agents, 'utf8'), PROJECT_GUIDE_SEED + managedBlock(1),
    'legacy race: the preserved guide must be restored',
  );
  assert.deepEqual(
    Object.fromEntries(Object.entries(snapshotManaged(box.project)).filter(([key]) => key !== 'AGENTS.md')),
    skillEntries('.opencode/skills/', 1),
    'legacy race: both changed skills must return to revision 1',
  );
  assert.equal(existsSync(path.join(opencode, JOURNAL)), false, 'legacy race: the active transaction must be gone');
}

// Regression (write through the parked inode before the old-guide link): the
// first recovery is interrupted right after the park; the resumed recovery
// edits the parked file immediately before the restore link, so the final
// verification must fail closed naming both paths and keep the journal; the
// next retry must refuse rather than silently close over the edited park.
function parkedEditBeforeRestoreCase() {
  const { box, agents, opencode } = cutProject('park-edit-resume', 'lastSkill');
  const badRepo = path.join(box.root, 'missing-repo');

  // (1) Recovery interrupted immediately after the park move.
  const parkCut = run(['--mode', 'local', '--repo', badRepo, '--project', box.project], {
    cwd: box.root,
    env: { ...box.env, HYPERFRAMES_TEST_KILL_SRC: agents },
    preload: writeKillPreload(box),
  });
  sentinel(parkCut, 'park edit resume park cut');
  const plan = JSON.parse(readFileSync(path.join(opencode, JOURNAL), 'utf8'));
  const backupDir = path.join(opencode, plan.backup);
  const parkedPath = locateParkedGuide(backupDir);
  assert.equal(existsSync(agents), false, 'park edit resume: the live guide must be absent right after the park');
  assert.equal(
    readFileSync(parkedPath, 'utf8'), PROJECT_GUIDE_SEED + managedBlock(2),
    'park edit resume: our publication must be parked intact',
  );
  assert.equal(changedGenerations(box.project), 1, 'park edit resume: the skills must already be at revision 1');
  assert.equal(
    readFileSync(path.join(backupDir, 'AGENTS.md'), 'utf8'), PROJECT_GUIDE_SEED + managedBlock(1),
    'park edit resume: the captured prior guide must still be retained',
  );

  // (2) Resumed recovery: the parked file is edited immediately before the
  // captured-old restore link; the final verification must fail closed.
  const editedBytes = 'Edited through the parked inode before the restore link.\nMust not be hidden.\n';
  const resume = run(['--mode', 'local', '--repo', badRepo, '--project', box.project], {
    cwd: box.root,
    env: {
      ...box.env,
      HYPERFRAMES_TEST_RESTORE_AGENTS: agents,
      HYPERFRAMES_TEST_RESTORE_PARK: parkedPath,
      HYPERFRAMES_TEST_RESTORE_BYTES: editedBytes,
    },
    preload: writeParkEditAtLinkPreload(box),
  });
  assert.ok(!resume.error, `park edit resume: the resume run must execute\n${diagnostics(resume)}`);
  assert.notEqual(resume.status, 0, `park edit resume: the final verification must fail closed\n${diagnostics(resume)}`);
  const resumeOut = `${resume.stdout ?? ''}${resume.stderr ?? ''}`;
  assert.ok(resumeOut.includes(parkedPath), `park edit resume: the failure must name the parked path\n${diagnostics(resume)}`);
  assert.ok(resumeOut.includes(agents), `park edit resume: the failure must name the live path\n${diagnostics(resume)}`);
  assert.match(resumeOut, /journal remains/u, `park edit resume: the journal must be kept\n${diagnostics(resume)}`);
  assert.equal(
    readFileSync(agents, 'utf8'), PROJECT_GUIDE_SEED + managedBlock(1),
    'park edit resume: the restored guide must be live after the link ran',
  );
  assert.equal(readFileSync(parkedPath, 'utf8'), editedBytes, 'park edit resume: the edited parked bytes must be retained');
  assert.equal(existsSync(path.join(opencode, JOURNAL)), true, 'park edit resume: the active transaction must remain');

  // (3) The next retry must refuse rather than silently close over the
  // edited parked object, and change no bytes.
  const retry = run(['--mode', 'local', '--repo', badRepo, '--project', box.project], { cwd: box.root, env: box.env });
  assert.ok(!retry.error, `park edit retry: the retry must execute\n${diagnostics(retry)}`);
  assert.notEqual(retry.status, 0, `park edit retry: must refuse rather than silently close\n${diagnostics(retry)}`);
  const retryOut = `${retry.stdout ?? ''}${retry.stderr ?? ''}`;
  assert.ok(retryOut.includes(parkedPath), `park edit retry: must report the parked path\n${diagnostics(retry)}`);
  assert.ok(retryOut.includes(agents), `park edit retry: must report the live path\n${diagnostics(retry)}`);
  assert.doesNotMatch(retryOut, /must be an existing regular directory/u, 'park edit retry: the refusal must not be the source error');
  assert.equal(readFileSync(agents, 'utf8'), PROJECT_GUIDE_SEED + managedBlock(1), 'park edit retry: the live bytes must be unchanged');
  assert.equal(readFileSync(parkedPath, 'utf8'), editedBytes, 'park edit retry: the parked bytes must be unchanged');
  assert.equal(existsSync(path.join(opencode, JOURNAL)), true, 'park edit retry: the active transaction must remain');
}

// Regression (legacy UUID parked path compatibility + conflict): a populated
// legacy parked file from an older build under the validated backup must be
// discovered, reported with its path, never chosen over silently, and its
// contents preserved while the journal stays active and no live byte moves.
function legacyUuidParkConflictCase() {
  const { box, agents, opencode } = cutProject('legacy-uuid', 'lastSkill');
  const plan = JSON.parse(readFileSync(path.join(opencode, JOURNAL), 'utf8'));
  const backupDir = path.join(opencode, plan.backup);
  const legacyPath = path.join(backupDir, 'failed-AGENTS.md-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
  const legacyBytes = 'Legacy parked file from an older build.\n';
  writeFileSync(legacyPath, legacyBytes);
  const liveAfterCut = snapshotManaged(box.project);
  const badRepo = path.join(box.root, 'missing-repo');

  const refusal = run(['--mode', 'local', '--repo', badRepo, '--project', box.project], { cwd: box.root, env: box.env });
  assert.ok(!refusal.error, `legacy uuid: the refusal run must execute\n${diagnostics(refusal)}`);
  assert.notEqual(refusal.status, 0, `legacy uuid: the installer must refuse for the ambiguity\n${diagnostics(refusal)}`);
  const output = `${refusal.stdout ?? ''}${refusal.stderr ?? ''}`;
  assert.ok(output.includes(legacyPath), `legacy uuid: must report the legacy parked path\n${diagnostics(refusal)}`);
  assert.match(output, /parked-guide candidates|parked guide/u, `legacy uuid: must refuse for the parked ambiguity\n${diagnostics(refusal)}`);
  assert.doesNotMatch(output, /must be an existing regular directory/u, 'legacy uuid: the refusal must not be the source error');
  assert.deepEqual(snapshotManaged(box.project), liveAfterCut, 'legacy uuid: no live managed byte may change');
  assert.equal(readFileSync(legacyPath, 'utf8'), legacyBytes, 'legacy uuid: the legacy contents must be preserved');
  assert.equal(existsSync(path.join(opencode, JOURNAL)), true, 'legacy uuid: the active transaction must remain');
}

const CASES = [
  ['project upgrade cut at the media-use promotion recovers the missing component', () => projectCase('gap')],
  ['project upgrade cut at the live guide promotion recovers partial old/new state', () => projectCase('guide')],
  ['project upgrade cut after the guide move-to-backup restores the prior guide when absent', guideMoveCase],
  ['bootstrap upgrade cut at the live root promotion recovers the previous tree', bootstrapCase],
  ['bootstrap cut after the staged tree reaches live refuses a pending cache install', bootstrapPendingCase],
  ['edited saved backup after the last changed skill is refused without touching live bytes', ambiguityCase],
  ['first install with a concurrent guide save keeps the user bytes and deploys nothing', () => concurrentCase('first')],
  ['upgrade with a concurrent guide save keeps user bytes and leaves old generations intact', () => concurrentCase('upgrade')],
  ['external guide save after the last-skill cut keeps editor bytes and rolls back only verified skills', externalGuideEditCase],
  ['recovery interrupted after parking restores the exact editor guide and closes the journal', parkedEditorRestoreCase],
  ['legacy parked path race during the park move never overwrites independent contents', legacyParkedPathRaceCase],
  ['editing the parked guide before the old-guide link fails closed and keeps the journal', parkedEditBeforeRestoreCase],
  ['a populated legacy UUID parked path is reported and preserved as a conflict', legacyUuidParkConflictCase],
];

for (const [name, runCase] of CASES) fixtureTest(name, runCase);

after(() => {
  console.error(`[install-recovery] fixture root: ${TEMP_ROOT}`);
  if (failedTests > 0) {
    console.error('[install-recovery] tests failed; fixture root retained for inspection.');
    return;
  }
  if (process.platform === 'darwin' && existsSync('/usr/bin/trash')) {
    const res = spawnSync('/usr/bin/trash', [TEMP_ROOT], { encoding: 'utf8' });
    if (res.status === 0) {
      console.error('[install-recovery] fixture root moved to the Trash.');
      return;
    }
    console.error(`[install-recovery] trash cleanup unavailable (${res.error?.message ?? `exit ${res.status}`}); fixture root retained.`);
    return;
  }
  console.error('[install-recovery] fixture root retained (trash cleanup unavailable on this platform).');
});
