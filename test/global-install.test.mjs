// Option 3 acceptance tests: the global multi-harness skill installer
// (to_fix.md section 2, "Option 3: Global multi-harness skill installer").
//
// Drives the real CLI as a child process in disposable sandboxes (isolated
// HOME / XDG_CONFIG_HOME / TMPDIR) against the pack bundled beside install.mjs.
// No network, credentials, live home, or live project. Every global install is
// interactive (TTY required); the terminal cases use macOS expect(1) and are
// skipped elsewhere, while the noninteractive contract runs everywhere.
//
// NOTE: the Option 3 runtime, picker, and static registry are being built in a
// separate workstream. These tests encode the agreed contract, so they are red
// until that runtime lands. Filesystem outcomes are asserted directly; stdout
// patterns stay deliberately loose because the exact runtime copy is not fixed.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  realpathSync, renameSync, symlinkSync, writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

const REPO_ROOT = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const INSTALLER = path.join(REPO_ROOT, 'install.mjs');
const PACK = path.join(REPO_ROOT, 'pack');
const BEGIN = '<!-- hyperframes-workflow:start -->';
const END = '<!-- hyperframes-workflow:end -->';
const EXPECT = '/usr/bin/expect';
const SENTINEL = 111;
const SKILL_IDS = [
  'hyperframes', 'hyperframes-cli', 'hyperframes-designer', 'hyperframes-registry',
  'media-use', 'motion-designer', 'reverse-any-video', 'style-sampling',
];
const UNRELATED_GUIDE = '# My own global instructions\n\nKeep this line.\n';

// --- Shared small helpers ---------------------------------------------------

function managedBlockOf(text) {
  const start = text.indexOf(BEGIN);
  const end = text.indexOf(END);
  assert.notEqual(start, -1, `missing ${BEGIN} in:\n${text}`);
  assert.notEqual(end, -1, `missing ${END} in:\n${text}`);
  assert.ok(start < end, `markers out of order in:\n${text}`);
  return text.slice(start, end + END.length);
}

const PACK_BLOCK = managedBlockOf(readFileSync(path.join(PACK, 'AGENTS.md'), 'utf8'));
const packSkill = (id) => readFileSync(path.join(PACK, 'skills', id, 'SKILL.md'), 'utf8');

function diagnostics(res) {
  const status = res.status === null ? 'null' : String(res.status);
  const extra = `${res.signal ? `, signal ${res.signal}` : ''}${res.error ? `, error ${res.error.message}` : ''}`;
  return `exit status: ${status}${extra}\n--- stdout ---\n${res.stdout ?? ''}\n--- stderr ---\n${res.stderr ?? ''}`;
}

function assertFailure(res, pattern, label) {
  assert.ok(!res.error, `${label}: installer did not run to completion\n${diagnostics(res)}`);
  assert.notEqual(res.status, 0, `${label}: expected a non-zero exit\n${diagnostics(res)}`);
  assert.match(`${res.stdout ?? ''}${res.stderr ?? ''}`, pattern, `${label}: output did not match ${pattern}\n${diagnostics(res)}`);
}

// --- Sandbox ----------------------------------------------------------------

const TMP_BASE = path.join(realpathSync(os.tmpdir()), 'opencode');
mkdirSync(TMP_BASE, { recursive: true });
const TEMP_ROOT = realpathSync(mkdtempSync(path.join(TMP_BASE, 'global-install-test-')));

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
  return {
    ...env,
    HOME: home, USERPROFILE: home, TMPDIR: tmp, TMP: tmp, TEMP: tmp,
    XDG_CONFIG_HOME: path.join(home, '.config'),
  };
}

function createSandbox(name) {
  const root = realpathSync(mkdtempSync(path.join(TEMP_ROOT, `${name}-`)));
  const home = path.join(root, 'home');
  const tmp = path.join(root, 'tmp');
  for (const dir of [home, tmp]) mkdirSync(dir, { recursive: true });
  return { root, home, tmp, env: isolatedEnv({ home, tmp }) };
}

// --- Contract paths ---------------------------------------------------------

const sharedSkillsDir = (box) => path.join(box.home, '.agents', 'skills');
const newCacheRoot = (box) => path.join(box.home, '.agents', 'SuperReels');
const opencodeGuide = (box, env) => path.join(env.XDG_CONFIG_HOME, 'opencode', 'AGENTS.md');
const codexGuide = (box, env) => path.join(env.CODEX_HOME || path.join(box.home, '.codex'), 'AGENTS.md');
const claudeSkillsDir = (box, env) => path.join(env.CLAUDE_CONFIG_DIR || path.join(box.home, '.claude'), 'skills');
const claudeGuide = (box, env) => path.join(env.CLAUDE_CONFIG_DIR || path.join(box.home, '.claude'), 'CLAUDE.md');
const legacyDest = (box) => path.join(
  box.home, 'Desktop', 'Hyperframes Video', 'Global-dir-test', '.opencode', 'skills', 'install-hyperframes-skills',
);

// --- Disk helpers -----------------------------------------------------------

function walk(dir, rel = '', out = []) {
  if (!existsSync(dir)) return out;
  for (const item of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const child = rel ? `${rel}/${item.name}` : item.name;
    const full = path.join(dir, item.name);
    if (item.isDirectory()) { out.push(`dir ${child}`); walk(full, child, out); }
    else if (item.isFile()) out.push(`file ${child}:${readFileSync(full).length}`);
    else out.push(`other ${child}`);
  }
  return out;
}

function assertNoGlobalArtifacts(box, env, label) {
  for (const target of [
    path.join(box.home, '.agents'), path.join(box.home, '.codex'),
    path.join(box.home, '.claude'), path.dirname(opencodeGuide(box, env)), legacyDest(box),
  ]) {
    assert.ok(!existsSync(target), `${label}: unexpected write at ${target}`);
  }
}

function assertGlobalSkills(box, label, { skillsDir = sharedSkillsDir(box), extraDirs = [] } = {}) {
  assert.ok(existsSync(skillsDir), `${label}: missing global skills directory ${skillsDir}`);
  const dirs = readdirSync(skillsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  assert.deepEqual(dirs, [...SKILL_IDS, ...extraDirs].sort(), `${label}: unexpected skill directories under ${skillsDir}`);
  for (const id of SKILL_IDS) {
    assert.equal(readFileSync(path.join(skillsDir, id, 'SKILL.md'), 'utf8'), packSkill(id), `${label}: ${id}/SKILL.md must match the bundled pack`);
  }
}

function assertOneGuide(file, label) {
  assert.ok(existsSync(file), `${label}: missing guide ${file}`);
  const text = readFileSync(file, 'utf8');
  assert.equal(text.split(BEGIN).length - 1, 1, `${label}: expected one ${BEGIN} in ${file}\n${text}`);
  assert.equal(text.split(END).length - 1, 1, `${label}: expected one ${END} in ${file}\n${text}`);
  assert.equal(managedBlockOf(text), PACK_BLOCK, `${label}: managed block differs in ${file}`);
}

// --- Terminal helpers -------------------------------------------------------

const ptySkip = () => (process.platform !== 'darwin' || !existsSync(EXPECT) ? 'PTY tests use macOS expect(1)' : false);

function expectRun(body, box, extraEnv = {}) {
  return spawnSync(EXPECT, ['-c', `set timeout 20\n${body}`], {
    cwd: box.root,
    // extraEnv must win last so a test can point INSTALLER at a fixture copy;
    // an earlier spread would be overwritten by the module-level INSTALLER.
    env: { ...box.env, NODE: process.execPath, INSTALLER, ...extraEnv },
    encoding: 'utf8',
    timeout: 40_000,
  });
}

// Bounded eof: if the child never exits (e.g. the picker was not confirmed),
// exit 92 so expect kills the child instead of blocking on an unbounded `wait`.
const BOUNDED_EOF = ['expect { eof {} timeout { exit 92 } }', 'exit [lindex [wait] 3]'];

// `select` is a list of case-insensitive filters; each one narrows the picker to
// a single harness, Space toggles it, and backspaces clear the query so the next
// filter starts fresh (selections are preserved by ID across filters).
// `$env(INSTALLER)` is a single Tcl word, so a path containing spaces is safe.
function globalPickerBody(select, { extra = '' } = {}) {
  const lines = [
    `spawn $env(NODE)${extra} $env(INSTALLER) --mode global`,
    // Readiness is the picker's first line. Matching a later line (e.g. a
    // harness name) makes expect miss the rest of the first render and wait out
    // its timeout, so anchor on the opening prompt instead. Keep `-re` outside
    // the braces: inside a braced pattern list it is parsed as a literal
    // pattern, not a flag, and every call then stalls until timeout.
    'expect -re {Select the harnesses} {} timeout { exit 90 }',
  ];
  for (const filter of select) {
    lines.push(`send ${JSON.stringify(filter)}`, 'send " "', 'send "\\177\\177\\177\\177\\177\\177\\177\\177\\177\\177"');
  }
  lines.push('send "\\r"', ...BOUNDED_EOF);
  return lines.join('\n');
}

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

featureTest('the noninteractive --mode global surface requires a TTY and writes nothing', () => {
  const box = createSandbox('global-noninteractive');
  const help = spawnSync(process.execPath, [INSTALLER, '--help'], { cwd: box.root, env: box.env, encoding: 'utf8', timeout: 30_000 });
  assert.equal(help.status, 0, `--help failed\n${diagnostics(help)}`);
  assert.match(help.stdout, /--mode global/u, 'usage must document --mode global');

  const before = walk(box.home);
  // spawnSync gives the child a pipe, so stdin is not a TTY.
  assertFailure(
    spawnSync(process.execPath, [INSTALLER, '--mode', 'global'], { cwd: box.root, env: box.env, encoding: 'utf8', timeout: 30_000 }),
    /TTY|terminal|interactive/iu, 'noninteractive global install',
  );
  assertNoGlobalArtifacts(box, box.env, 'noninteractive global install');
  assert.deepEqual(walk(box.home), before, 'a refused noninteractive global install must write nothing');
});

featureTest('a global install refuses an empty or relative HOME instead of writing into the working directory', () => {
  const box = createSandbox('global-bad-home');
  // A disposable empty cwd: a HOME that resolves to it would leave artifacts here.
  const cwd = path.join(box.root, 'cwd');
  mkdirSync(cwd);

  for (const home of ['', 'relative-home']) {
    const res = spawnSync(process.execPath, [INSTALLER, '--mode', 'global'], {
      cwd, env: { ...box.env, HOME: home }, encoding: 'utf8', timeout: 30_000,
    });
    assertFailure(res, /home directory|non-absolute home|HOME/iu, `global install with HOME=${JSON.stringify(home)}`);
    assert.deepEqual(readdirSync(cwd), [], `HOME=${JSON.stringify(home)} must not write into the working directory`);
  }
});

featureTest('menu option 3 shows the warning and routes into the global picker, and cancelling writes nothing', { skip: ptySkip() }, () => {
  const box = createSandbox('global-menu-three');
  const res = expectRun([
    'spawn $env(NODE) $env(INSTALLER)',
    'expect -re {Choose 1, 2, or 3:} {} timeout { exit 90 }',
    'send "3\\r"',
    // Reaching the picker (its first line) proves option 3 no longer prints a
    // placeholder and shares the same selection flow.
    'expect -re {Select the harnesses} {} timeout { exit 91 }',
    'send "\\003"',
    ...BOUNDED_EOF,
  ].join('\n'), box);
  assert.equal(res.status, 0, `menu option 3 did not reach the picker and cancel cleanly\n${diagnostics(res)}`);
  assert.match(res.stdout, /3\) Install skills globally \(not recommended\)/u, 'the option 3 warning must be shown before the prompt');
  assertNoGlobalArtifacts(box, box.env, 'menu option 3 cancel');
});

featureTest('global install deduplicates the shared destination, writes distinct guides, and reports the results', { skip: ptySkip() }, () => {
  const box = createSandbox('global-shared');
  // Sentinels: a global install must leave the new cache and the legacy skill alone.
  mkdirSync(path.join(newCacheRoot(box), 'generations'), { recursive: true });
  writeFileSync(path.join(newCacheRoot(box), 'keep.txt'), 'new cache sentinel\n');
  mkdirSync(legacyDest(box), { recursive: true });
  writeFileSync(path.join(legacyDest(box), 'SKILL.md'), 'legacy sentinel\n');
  const cacheBefore = walk(newCacheRoot(box));
  const legacyBefore = walk(legacyDest(box));

  // OpenCode + Codex share ~/.agents/skills but read different global guides.
  const res = expectRun(globalPickerBody(['op', 'codex']), box);
  assert.equal(res.status, 0, `global install of OpenCode + Codex failed\n${diagnostics(res)}`);

  assertGlobalSkills(box, 'shared-destination install');
  assert.ok(!existsSync(path.join(box.home, '.codex', 'skills')), 'Codex must not get a native skills directory');
  assert.ok(!existsSync(path.join(box.home, '.opencode')), 'OpenCode must not get a native skills directory');
  assertOneGuide(opencodeGuide(box, box.env), 'OpenCode global guide');
  assertOneGuide(codexGuide(box, box.env), 'Codex global guide');

  const out = res.stdout;
  assert.match(out, /8\s+skill/iu, 'the result must report the eight installed skills');
  assert.ok(out.includes(sharedSkillsDir(box)), `the result must print the shared skills path\n${out}`);
  assert.ok(out.includes(opencodeGuide(box, box.env)), `the result must print the OpenCode guide path\n${out}`);
  assert.ok(out.includes(codexGuide(box, box.env)), `the result must print the Codex guide path\n${out}`);
  assert.ok(out.includes('OpenCode') && out.includes('Codex'), `the result must name the selected harnesses served by each path\n${out}`);

  assert.deepEqual(walk(newCacheRoot(box)), cacheBefore, 'a global install must leave the fixed SuperReels cache untouched');
  assert.deepEqual(walk(legacyDest(box)), legacyBefore, 'a global install must leave the legacy launcher untouched');
});

featureTest('a global rerun updates the guide in place, preserves unrelated global instructions, and reports unchanged destinations', { skip: ptySkip() }, () => {
  const box = createSandbox('global-rerun');
  // An unrelated skill already in the shared destination must survive every run.
  const unrelatedSkill = path.join(sharedSkillsDir(box), 'my-unrelated-skill');
  mkdirSync(unrelatedSkill, { recursive: true });
  writeFileSync(path.join(unrelatedSkill, 'SKILL.md'), '---\nname: my-unrelated-skill\n---\n\nNot this installer\'s.\n');
  const unrelatedBytes = readFileSync(path.join(unrelatedSkill, 'SKILL.md'), 'utf8');

  const first = expectRun(globalPickerBody(['codex']), box);
  assert.equal(first.status, 0, `first global install failed\n${diagnostics(first)}`);
  assertOneGuide(codexGuide(box, box.env), 'first Codex guide');
  assertGlobalSkills(box, 'first global install', { extraDirs: ['my-unrelated-skill'] });

  const guide = codexGuide(box, box.env);
  writeFileSync(guide, `${UNRELATED_GUIDE}${readFileSync(guide, 'utf8')}`);

  const rerun = expectRun(globalPickerBody(['codex']), box);
  assert.equal(rerun.status, 0, `global rerun failed\n${diagnostics(rerun)}`);
  const text = readFileSync(guide, 'utf8');
  assert.ok(text.includes(UNRELATED_GUIDE), 'a rerun must preserve unrelated global instructions');
  assertOneGuide(guide, 'rerun Codex guide');
  assert.match(rerun.stdout, /unchanged|up[- ]to[- ]date|already|no changes/iu, 'a rerun must identify unchanged destinations');
  assertGlobalSkills(box, 'global rerun', { extraDirs: ['my-unrelated-skill'] });
  assert.equal(readFileSync(path.join(unrelatedSkill, 'SKILL.md'), 'utf8'), unrelatedBytes, 'a rerun must preserve an unrelated skill in the shared destination');
});

featureTest('a global install refuses unmanaged, locally edited, and symlinked skill destinations without writing', { skip: ptySkip() }, () => {
  // (a) Unmanaged directory already at a managed destination.
  const unmanaged = createSandbox('global-unmanaged');
  const unmanagedSkill = path.join(sharedSkillsDir(unmanaged), 'hyperframes');
  mkdirSync(unmanagedSkill, { recursive: true });
  writeFileSync(path.join(unmanagedSkill, 'SKILL.md'), 'not managed by this installer\n');
  const unmanagedRes = expectRun(globalPickerBody(['codex']), unmanaged);
  assertFailure(unmanagedRes, /unmanaged|refus|owned/iu, 'unmanaged skill destination');
  assert.equal(readFileSync(path.join(unmanagedSkill, 'SKILL.md'), 'utf8'), 'not managed by this installer\n', 'an unmanaged skill file must be left byte-for-byte');
  assert.ok(!existsSync(codexGuide(unmanaged, unmanaged.env)), 'a refused preflight must not write the guide');

  // (b) Symlink at a managed skill destination.
  const linkBox = createSandbox('global-symlink');
  const linkTarget = path.join(linkBox.root, 'elsewhere');
  mkdirSync(linkTarget, { recursive: true });
  mkdirSync(sharedSkillsDir(linkBox), { recursive: true });
  symlinkSync(linkTarget, path.join(sharedSkillsDir(linkBox), 'hyperframes'));
  const linkRes = expectRun(globalPickerBody(['codex']), linkBox);
  assertFailure(linkRes, /symlink|link|refus/iu, 'symlinked skill destination');
  assert.ok(!existsSync(codexGuide(linkBox, linkBox.env)), 'a refused symlink preflight must not write the guide');

  // (c) A locally edited, installer-owned skill directory.
  const edited = createSandbox('global-edited');
  const installed = expectRun(globalPickerBody(['codex']), edited);
  assert.equal(installed.status, 0, `first install before editing failed\n${diagnostics(installed)}`);
  const editedSkill = path.join(sharedSkillsDir(edited), 'hyperframes', 'SKILL.md');
  writeFileSync(editedSkill, `${readFileSync(editedSkill, 'utf8')}\nlocally edited\n`);
  const editedBytes = readFileSync(editedSkill, 'utf8');
  const editedRes = expectRun(globalPickerBody(['codex']), edited);
  assertFailure(editedRes, /modified|refus|unmanaged|owned/iu, 'locally edited skill destination');
  assert.equal(readFileSync(editedSkill, 'utf8'), editedBytes, 'a locally edited owned skill must be preserved');
});

featureTest('a guide that cannot be safely merged (invalid UTF-8) blocks every skill write via preflight', { skip: ptySkip() }, () => {
  const box = createSandbox('global-bad-guide');
  mkdirSync(path.dirname(codexGuide(box, box.env)), { recursive: true });
  const badBytes = Buffer.from([0x23, 0x20, 0xc3, 0x28, 0x0a]); // "# " then an invalid UTF-8 sequence
  writeFileSync(codexGuide(box, box.env), badBytes);

  const res = expectRun(globalPickerBody(['codex']), box);
  assertFailure(res, /UTF-?8|invalid|refus|encod/iu, 'invalid UTF-8 global guide');
  assert.deepEqual(readFileSync(codexGuide(box, box.env)), badBytes, 'an invalid-UTF-8 guide must be left byte-for-byte');
  assert.ok(!existsSync(sharedSkillsDir(box)), 'a blocked guide destination must stop all skill writes (cross-destination preflight)');
});

featureTest('an invalid pack bundled beside install.mjs refuses the global install before any writes', { skip: ptySkip() }, () => {
  const box = createSandbox('global-invalid-pack');
  const unbundled = path.join(box.root, 'installer');
  mkdirSync(unbundled, { recursive: true });
  copyFileSync(INSTALLER, path.join(unbundled, 'install.mjs'));
  for (const module of ['harnesses.mjs', 'global-picker.mjs']) {
    copyFileSync(path.join(REPO_ROOT, module), path.join(unbundled, module));
  }
  cpSync(PACK, path.join(unbundled, 'pack'), { recursive: true });
  // Rename one required skill directory to a non-skill name: the bundled pack is
  // now incomplete (motion-designer is absent), so validation must refuse.
  renameSync(path.join(unbundled, 'pack', 'skills', 'motion-designer'), path.join(unbundled, 'pack', 'skills', 'not-a-skill'));

  const installer = path.join(unbundled, 'install.mjs');
  // The refusal may arrive before the picker; accept either ordering.
  const body = [
    'spawn $env(NODE) $env(INSTALLER) --mode global',
    'expect -re {Select the harnesses} { send "codex"; send " "; send "\\r" } -re {SuperReels installer} {} timeout { exit 90 }',
    ...BOUNDED_EOF,
  ].join('\n');
  const res = expectRun(body, box, { INSTALLER: installer });
  assertFailure(res, /pack|missing|invalid|skill|refus/iu, 'incomplete bundled pack');
  assertNoGlobalArtifacts(box, box.env, 'incomplete bundled pack');
});

featureTest('a global install interrupted mid-publish is safely completed by a rerun', { skip: ptySkip() }, () => {
  const box = createSandbox('global-interrupted');
  const preload = path.join(box.root, 'kill-on-skill.mjs');
  const prefix = sharedSkillsDir(box);
  writeFileSync(preload, `
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
const prefix = process.env.HYPERFRAMES_TEST_KILL_PREFIX;
const hit = (args) => prefix && String(args[1]).startsWith(prefix + '/');
const originalRename = fs.rename;
fs.rename = async (...args) => { const r = await originalRename.apply(fs, args); if (hit(args)) process.exit(${SENTINEL}); return r; };
const originalLink = fs.link;
fs.link = async (...args) => { const r = await originalLink.apply(fs, args); if (hit(args)) process.exit(${SENTINEL}); return r; };
syncBuiltinESMExports();
`);
  const kill = expectRun(
    globalPickerBody(['codex'], { extra: ' --import $env(KILL_PRELOAD)' }),
    box,
    { KILL_PRELOAD: preload, HYPERFRAMES_TEST_KILL_PREFIX: prefix },
  );
  assert.equal(kill.status, SENTINEL, `the interrupted global install must stop at the skill-publish sentinel (exit ${SENTINEL})\n${diagnostics(kill)}`);

  const rerun = expectRun(globalPickerBody(['codex']), box);
  assert.equal(rerun.status, 0, `the global rerun after interruption must complete\n${diagnostics(rerun)}`);
  assertGlobalSkills(box, 'interrupted-then-completed global install');
  assertOneGuide(codexGuide(box, box.env), 'interrupted-then-completed Codex guide');
});

after(() => {
  console.error(`[global-install.test] fixture root: ${TEMP_ROOT}`);
  if (failedTests > 0) {
    console.error('[global-install.test] tests failed; fixture root retained for inspection.');
    return;
  }
  if (process.platform === 'darwin' && existsSync('/usr/bin/trash')) {
    const res = spawnSync('/usr/bin/trash', [TEMP_ROOT], { encoding: 'utf8' });
    if (res.status === 0) {
      console.error('[global-install.test] fixture root moved to the Trash.');
      return;
    }
    console.error(`[global-install.test] trash cleanup unavailable (${res.error?.message ?? `exit ${res.status}`}); fixture root retained.`);
    return;
  }
  console.error('[global-install.test] fixture root retained (trash cleanup unavailable on this platform).');
});
