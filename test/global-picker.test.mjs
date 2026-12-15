// Option 3 picker acceptance tests (to_fix.md sections 35-37). Exercises the
// exported `pickGlobalHarnesses` directly with in-process fake TTY streams and
// drives it through a real PTY on macOS via expect(1). No network, no live home,
// no filesystem writes by the picker. Fixture scratch lives only under TMPDIR
// (the temp practice the other installer tests use).

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { after, test } from 'node:test';

import { pickGlobalHarnesses } from '../global-picker.mjs';

const PICKER = realpathSync(fileURLToPath(new URL('../global-picker.mjs', import.meta.url)));
const EXPECT = '/usr/bin/expect';

const TMP_BASE = path.join(realpathSync(os.tmpdir()), 'opencode');
mkdirSync(TMP_BASE, { recursive: true });
const TEMP_ROOT = realpathSync(mkdtempSync(path.join(TMP_BASE, 'global-picker-test-')));

const ENTRIES = [
  { id: 'codex', name: 'Codex', skillsDir: '/home/u/.agents/skills', guidePath: '/home/u/.agents/AGENTS.md' },
  { id: 'opencode', name: 'OpenCode', skillsDir: '/home/u/.agents/skills', guidePath: '/home/u/.agents/AGENTS.md' },
  { id: 'claude-code', name: 'Claude Code', skillsDir: '/home/u/.claude/skills', guidePath: '/home/u/.claude/CLAUDE.md' },
];
const byId = (entries) => entries.map((entry) => entry.id);

// --- In-process fake TTY streams --------------------------------------------

class FakeInput extends EventEmitter {
  constructor() {
    super();
    this.isTTY = true;
    this.raw = false;
    this.rawCalls = [];
    this.paused = false;
    this.resumed = false;
  }

  setRawMode(value) { this.raw = value; this.rawCalls.push(value); return this; }

  resume() { this.resumed = true; return this; }

  pause() { this.paused = true; return this; }
}

class FakeOutput {
  constructor({ rows, columns } = {}) {
    this.chunks = [];
    this.rows = rows;
    this.columns = columns;
  }

  write(chunk) { this.chunks.push(String(chunk)); return true; }

  text() { return this.chunks.join(''); }
}

// Emit a keypress as a real readline decoder would, so the picker's handler sees
// the same shape it sees on a live terminal.
function press(input, { name, sequence, ctrl = false, meta = false, str } = {}) {
  input.emit('keypress', str ?? sequence ?? name, { name, sequence, ctrl, meta });
}

function type(input, text) {
  for (const char of text) press(input, { name: char, sequence: char });
}

const ENTER = { name: 'return', sequence: '\r' };
const SPACE = { name: 'space', sequence: ' ' };
const ESC = { name: 'escape', sequence: '\u001b' };
const CTRL_C = { name: 'c', sequence: '\u0003', ctrl: true };
const BACKSPACE = { name: 'backspace', sequence: '\u007f' };
const UP = { name: 'up', sequence: '\u001b[A' };
const DOWN = { name: 'down', sequence: '\u001b[B' };

function session() {
  const input = new FakeInput();
  const output = new FakeOutput();
  const promise = pickGlobalHarnesses(ENTRIES, { input, output });
  return { input, output, promise };
}

// --- Drivers for the real-PTY tests -----------------------------------------

const PICKER_URL = JSON.stringify(pathToFileURL(PICKER).href);
const DRIVER = path.join(TEMP_ROOT, 'picker-driver.mjs');
writeFileSync(DRIVER, `import { pickGlobalHarnesses } from ${PICKER_URL};
const entries = JSON.parse(process.env.PICKER_ENTRIES);
const chosen = await pickGlobalHarnesses(entries, {});
process.stdout.write('\\nRESULT:' + JSON.stringify(chosen.map((entry) => entry.id)) + '\\n');
process.stdout.write('RAW:' + String(process.stdin.isRaw) + '\\n');
process.exit(0);
`);

// Runs the picker twice in one process on the same stdin, to prove cleanup does
// not leave the stream unable to decode a later picker's keys.
const REPEAT_DRIVER = path.join(TEMP_ROOT, 'picker-repeat-driver.mjs');
writeFileSync(REPEAT_DRIVER, `import { pickGlobalHarnesses } from ${PICKER_URL};
const entries = JSON.parse(process.env.PICKER_ENTRIES);
const first = await pickGlobalHarnesses(entries, {});
process.stdout.write('\\nFIRST:' + JSON.stringify(first.map((entry) => entry.id)) + '\\n');
const second = await pickGlobalHarnesses(entries, {});
process.stdout.write('SECOND:' + JSON.stringify(second.map((entry) => entry.id)) + '\\n');
process.exit(0);
`);

// Snapshot a directory tree (names, sizes, and file contents) for change checks.
function snapshotTree(root) {
  const out = [];
  const walk = (dir, prefix) => {
    for (const name of readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      const stats = statSync(full);
      if (stats.isDirectory()) { out.push(`${rel}/`); walk(full, rel); }
      else out.push(`${rel}:${stats.size}:${readFileSync(full, 'utf8')}`);
    }
  };
  walk(root, '');
  return out;
}

const PTY_ENV = {
  ...process.env,
  NODE: process.execPath,
  DRIVER,
  PICKER_ENTRIES: JSON.stringify(ENTRIES),
};

const ptySkip = () => (process.platform !== 'darwin' || !existsSync(EXPECT) ? 'PTY tests use macOS expect(1)' : false);

function runExpect(body, { cwd = TEMP_ROOT, env = PTY_ENV } = {}) {
  return spawnSync(EXPECT, ['-c', `set timeout 30\n${body}`], {
    cwd, env, encoding: 'utf8', timeout: 90_000,
  });
}

function ptyDiagnostics(result, label) {
  return `${label}\nstatus ${result.status}${result.error ? ` error ${result.error.message}` : ''}`
    + `\n--- stdout ---\n${result.stdout ?? ''}\n--- stderr ---\n${result.stderr ?? ''}`;
}

// --- Test runner and cleanup ------------------------------------------------

let failedTests = 0;

function pickerTest(name, options, fn) {
  if (typeof options === 'function') { fn = options; options = {}; }
  test(name, { timeout: 120_000, ...options }, async () => {
    try {
      await fn();
    } catch (error) {
      failedTests += 1;
      throw error;
    }
  });
}

// --- Tests ------------------------------------------------------------------

pickerTest('filters case-insensitively by ID and name, then selects with Space and Enter', async () => {
  const { input, output, promise } = session();
  type(input, 'CLAUD');             // uppercase; after this only Claude Code remains
  const before = output.text().length;
  type(input, 'E');                 // one more render, still only Claude Code
  const chunk = output.text().slice(before);   // the final render block
  assert.match(chunk, /\[ \] Claude Code \(claude-code\)/u, 'filter must show Claude Code');
  assert.doesNotMatch(chunk, /\(codex\)|\(opencode\)/u, 'the filter must hide non-matching rows');
  const rowLines = chunk.split('\n').filter((line) => /\[[ x]\] /u.test(line));
  assert.equal(rowLines.length, 1, 'exactly one row must remain after filtering');
  press(input, SPACE);
  press(input, ENTER);
  assert.deepEqual(byId(await promise), ['claude-code']);
  assert.match(output.text(), /Selected 1 harness for global installation/u);
  assert.match(output.text(), /skills: \/home\/u\/\.claude\/skills/u, 'summary must print the real skills destination');
  assert.match(output.text(), /guide:  \/home\/u\/\.claude\/CLAUDE\.md/u, 'summary must print the real guide destination');
});

pickerTest('matches a name substring as well as an ID substring', async () => {
  const { input, promise } = session();
  type(input, 'open');   // "OpenCode" by name; codex does not match
  press(input, SPACE);
  press(input, ENTER);
  assert.deepEqual(byId(await promise), ['opencode']);
});

pickerTest('Backspace edits the query and can recover from a no-match state', async () => {
  const { input, output, promise } = session();
  type(input, 'claudx');  // text to append then a stray char -> no match
  assert.match(output.text(), /No harnesses match the filter/u);
  const before = output.text().length;
  press(input, BACKSPACE);
  const afterBackspace = output.text().slice(before);
  assert.match(afterBackspace, /Claude Code/u, 'backspace must recover a matching row');
  assert.doesNotMatch(afterBackspace, /No harnesses match/u, 'the no-match message must clear');
  press(input, SPACE);
  press(input, ENTER);
  assert.deepEqual(byId(await promise), ['claude-code']);
});

pickerTest('Up/Down move the highlight before toggling', async () => {
  const { input, promise } = session();
  press(input, DOWN);    // codex -> opencode
  press(input, SPACE);
  press(input, ENTER);
  assert.deepEqual(byId(await promise), ['opencode']);
});

pickerTest('the highlight clamps at both ends', async () => {
  const { input, promise } = session();
  press(input, UP);      // already at the top
  press(input, SPACE);
  press(input, DOWN); press(input, DOWN); press(input, DOWN); press(input, DOWN); // past the bottom
  press(input, SPACE);
  press(input, ENTER);
  assert.deepEqual(byId(await promise), ['codex', 'claude-code'], 'top and clamped-bottom rows must be selected');
});

pickerTest('Space toggles off a highlighted harness', async () => {
  const { input, promise } = session();
  press(input, SPACE);   // select codex
  press(input, SPACE);   // deselect it again
  press(input, SPACE);   // reselect so Enter has a subject
  press(input, ENTER);
  assert.deepEqual(byId(await promise), ['codex']);
});

pickerTest('selections persist by ID across filter changes and return in stable entry order', async () => {
  const { input, promise } = session();
  type(input, 'open');
  press(input, SPACE);            // select opencode under filter 1
  press(input, BACKSPACE); press(input, BACKSPACE); press(input, BACKSPACE); press(input, BACKSPACE);
  type(input, 'cla');             // switch to a different filter
  press(input, SPACE);            // select claude-code
  press(input, ENTER);
  assert.deepEqual(byId(await promise), ['opencode', 'claude-code'], 'stable entry order, both filters kept');
});

pickerTest('an empty submission stays in the picker with a helpful message', async () => {
  const { input, output, promise } = session();
  press(input, ENTER);            // nothing selected yet
  assert.match(output.text(), /Nothing selected yet/u, 'must explain how to select');
  type(input, 'codex');
  press(input, SPACE);
  press(input, ENTER);            // now confirmed
  assert.deepEqual(byId(await promise), ['codex']);
});

pickerTest('Esc cancels with an empty result and no writes', async () => {
  const { input, output, promise } = session();
  press(input, SPACE);            // even after a tentative selection
  press(input, ESC);
  assert.deepEqual(await promise, []);
  assert.match(output.text(), /Cancelled\. No harnesses selected; no files were written\./u);
});

pickerTest('Ctrl+C cancels with an empty result', async () => {
  const { input, promise } = session();
  press(input, CTRL_C);
  assert.deepEqual(await promise, []);
});

pickerTest('stdin EOF and stdin errors both cancel cleanly', async () => {
  const eof = session();
  eof.input.emit('end');
  assert.deepEqual(await eof.promise, []);
  assert.match(eof.output.text(), /Input closed before a selection was made/u);

  const errored = session();
  errored.input.emit('error', new Error('boom'));
  assert.deepEqual(await errored.promise, []);
  assert.match(errored.output.text(), /input stream failed/u);
});

pickerTest('terminal raw state is restored, the stream resumed then paused, and all listeners removed', async () => {
  for (const exit of [
    (input) => { press(input, SPACE); press(input, ENTER); },
    (input) => press(input, ESC),
    (input) => press(input, CTRL_C),
    (input) => input.emit('end'),
  ]) {
    const { input, promise } = session();
    assert.equal(input.raw, true, 'raw mode must be enabled while the picker is live');
    exit(input);
    await promise;
    assert.equal(input.raw, false, 'raw mode must be restored');
    assert.deepEqual(input.rawCalls, [true, false], 'setRawMode toggled exactly once each way');
    assert.equal(input.paused, true, 'the input stream must be paused on cleanup');
    assert.equal(input.resumed, true, 'the input stream must have been resumed to receive keys');
    for (const event of ['keypress', 'end', 'close', 'error', 'data', 'newListener']) {
      assert.equal(input.listenerCount(event), 0, `the ${event} listener must be removed on cleanup`);
    }
  }
});

pickerTest('the redraw clears exactly the previously rendered line count', async () => {
  const { input, output, promise } = session();
  const firstLines = output.text().split('\n').length - 1;
  const before = output.text().length;
  press(input, DOWN);
  const chunk = output.text().slice(before);
  assert.ok(
    chunk.startsWith(`\u001b[${firstLines}A\u001b[0J`),
    `redraw must move up by ${firstLines} lines then clear; got ${JSON.stringify(chunk.slice(0, 12))}`,
  );
  press(input, ESC);
  await promise;
});

pickerTest('windows the list to the terminal height and keeps the selected count visible', async () => {
  const many = Array.from({ length: 21 }, (_, index) => ({
    id: `harness-${index}`,
    name: `Harness ${index}`,
    skillsDir: '/home/u/.agents/skills',
    guidePath: '/home/u/.agents/AGENTS.md',
  }));

  const drawChunk = async (rows) => {
    const input = new FakeInput();
    const output = new FakeOutput({ rows, columns: 120 });
    const promise = pickGlobalHarnesses(many, { input, output });
    const before = output.text().length;
    press(input, DOWN);   // force a redraw
    const chunk = output.text().slice(before);
    press(input, ESC);
    await promise;
    return chunk;
  };

  const roomy = await drawChunk(12);
  const roomyLines = roomy.split('\n').length - 1;
  assert.ok(roomyLines <= 12, `a 12-row redraw must fit, got ${roomyLines}`);
  assert.match(roomy, /0 harnesses selected/u, 'the selected count must stay visible');
  assert.match(roomy, /rows \d+-\d+ of 21/u, 'a scroll indicator must show the window');

  // A six-row terminal cannot fit header + help + hint + a row; the picker must
  // shed optional lines rather than overflow or hide the count/highlight.
  const tiny = await drawChunk(6);
  const tinyLines = tiny.split('\n').length - 1;
  assert.ok(tinyLines <= 6, `a 6-row redraw must still fit, got ${tinyLines}`);
  assert.match(tiny, /0 harnesses selected/u, 'the selected count must survive on a short terminal');
  assert.match(tiny, /\[[ x]\] Harness/u, 'a harness row must stay visible on a short terminal');
});

pickerTest('a non-TTY input fails with an actionable error', async () => {
  await assert.rejects(
    pickGlobalHarnesses(ENTRIES, { input: { isTTY: false }, output: new FakeOutput() }),
    (error) => {
      assert.match(error.message, /TTY|interactive terminal/u);
      assert.match(error.message, /no files were written/u);
      return true;
    },
  );
});

pickerTest('entry lists and shapes are validated before any terminal work', async () => {
  const output = new FakeOutput();
  await assert.rejects(pickGlobalHarnesses([], { input: new FakeInput(), output }), /non-empty list/u);
  await assert.rejects(pickGlobalHarnesses(null, { input: new FakeInput(), output }), /non-empty list/u);
  await assert.rejects(
    pickGlobalHarnesses([{ id: 'codex', name: 'Codex', skillsDir: '', guidePath: '/x' }], { input: new FakeInput(), output }),
    /non-empty skillsDir/u,
  );
});

pickerTest('a confirmed selection writes nothing under cwd or HOME (real PTY)', { skip: ptySkip() }, () => {
  const scratch = realpathSync(mkdtempSync(path.join(TEMP_ROOT, 'scratch-')));
  const home = path.join(scratch, 'home');
  mkdirSync(home, { recursive: true });
  writeFileSync(path.join(scratch, 'project.txt'), 'keep\n');
  writeFileSync(path.join(home, 'home.txt'), 'keep\n');
  const before = snapshotTree(scratch);

  const result = runExpect(`
    spawn $env(NODE) $env(DRIVER)
    expect {
      -re {Filter \\(type to match} {}
      timeout { exit 90 }
    }
    send "codex"
    expect {
      -re {Codex} {}
      timeout { exit 91 }
    }
    send " "
    send "\\r"
    expect {
      -re {RESULT:\\["codex"\\]} {}
      timeout { exit 92 }
    }
    expect eof
    exit 0
  `, { cwd: scratch, env: { ...PTY_ENV, HOME: home } });

  assert.equal(result.status, 0, ptyDiagnostics(result, 'PTY no-write selection failed'));
  assert.deepEqual(snapshotTree(scratch), before, 'a selection must not create or change any file under cwd or HOME');
});

pickerTest('real PTY: select, confirm, and restore raw mode', { skip: ptySkip() }, () => {
  const result = runExpect(`
    spawn $env(NODE) $env(DRIVER)
    expect {
      -re {Filter \\(type to match} {}
      timeout { exit 90 }
    }
    send "cla"
    expect {
      -re {Claude Code} {}
      timeout { exit 91 }
    }
    send " "
    send "\\r"
    expect {
      -re {RESULT:\\["claude-code"\\]} {}
      timeout { exit 92 }
    }
    expect {
      -re {RAW:false} {}
      timeout { exit 93 }
    }
    expect eof
    exit 0
  `);
  assert.equal(result.status, 0, ptyDiagnostics(result, 'PTY selection failed'));
});

pickerTest('real PTY: Ctrl+C cancels without a selection', { skip: ptySkip() }, () => {
  const result = runExpect(`
    spawn $env(NODE) $env(DRIVER)
    expect {
      -re {Filter \\(type to match} {}
      timeout { exit 90 }
    }
    send "\\003"
    expect {
      -re {RESULT:\\[\\]} {}
      timeout { exit 91 }
    }
    expect {
      -re {RAW:false} {}
      timeout { exit 92 }
    }
    expect eof
    exit 0
  `);
  assert.equal(result.status, 0, ptyDiagnostics(result, 'PTY cancel failed'));
});

pickerTest('real PTY: a second picker on the same stdin still receives keys', { skip: ptySkip() }, () => {
  const result = runExpect(`
    spawn $env(NODE) $env(DRIVER)
    expect {
      -re {Filter \\(type to match} {}
      timeout { exit 90 }
    }
    send "codex"
    expect {
      -re {Codex} {}
      timeout { exit 91 }
    }
    send " "
    send "\\r"
    expect {
      -re {FIRST:\\["codex"\\]} {}
      timeout { exit 92 }
    }
    expect {
      -re {Filter \\(type to match} {}
      timeout { exit 93 }
    }
    send "open"
    expect {
      -re {OpenCode V2|OpenCode} {}
      timeout { exit 94 }
    }
    send " "
    send "\\r"
    expect {
      -re {SECOND:\\["opencode"\\]} {}
      timeout { exit 95 }
    }
    expect eof
    exit 0
  `, { env: { ...PTY_ENV, DRIVER: REPEAT_DRIVER } });
  assert.equal(result.status, 0, ptyDiagnostics(result, 'PTY repeat-call failed'));
});

after(() => {
  console.error(`[global-picker.test] fixture root: ${TEMP_ROOT}`);
  if (failedTests > 0) {
    console.error('[global-picker.test] tests failed; fixture root retained for inspection.');
    return;
  }
  if (process.platform === 'darwin' && existsSync('/usr/bin/trash')) {
    const res = spawnSync('/usr/bin/trash', [TEMP_ROOT], { encoding: 'utf8' });
    if (res.status === 0) {
      console.error('[global-picker.test] fixture root moved to the Trash.');
      return;
    }
  }
  console.error('[global-picker.test] fixture root retained for inspection.');
});
