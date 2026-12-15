// Global multi-harness skill installer — interactive picker (to_fix.md Option 3).
//
// Dependency-free: Node.js 22+ standard library only (`node:readline` keypress
// handling). The installer's global mode reuses this so a user can search the
// static harness registry and choose which harnesses receive the shared skills
// and managed guidance. The picker only reads keys and prints to the terminal;
// it never writes to disk, so cancelling can never leave a partial install.
//
// Contract:
//   pickGlobalHarnesses(entries, { input, output }) -> Promise<entry[]>
//   - `entries` is a non-empty array of `{ id, name, skillsDir, guidePath }`
//     string fields. Display order is the entry order; the return value keeps
//     that same stable order.
//   - Returns the selected entry objects, or `[]` when the user cancels with
//     Esc or Ctrl+C, or when the input stream ends or errors.
//   - Type to filter names and IDs case-insensitively; Backspace edits the
//     query; Up/Down move the highlight; Space toggles the highlighted harness;
//     Enter confirms. An Enter with nothing selected keeps the picker open with
//     a helpful message. Selections persist by ID across filter changes.
//   - The list is windowed to the terminal height so the header (including the
//     selected count and the filter prompt) stays visible for the full ~21-entry
//     registry; each visible row still shows its resolved skills and guide paths.
//   - Always restores terminal raw/paused state on every exit path. Throws an
//     actionable error if `input` is not a TTY.

import readline from 'node:readline';

const ESCAPE = '\u001b';
const CANCEL_NOTICE = 'Cancelled. No harnesses selected; no files were written.';
const DEFAULT_ROWS = 24;
const DEFAULT_COLUMNS = 100;
const ENTRY_LINES = 3; // name/id row plus one skills and one guide row

function assertEntries(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error('pickGlobalHarnesses needs a non-empty list of harness entries ({ id, name, skillsDir, guidePath }).');
  }
  for (const [index, entry] of entries.entries()) {
    if (entry === null || typeof entry !== 'object') {
      throw new Error(`Harness entry ${index} must be an object with id, name, skillsDir, and guidePath.`);
    }
    for (const field of ['id', 'name', 'skillsDir', 'guidePath']) {
      if (typeof entry[field] !== 'string' || entry[field].trim() === '') {
        throw new Error(`Harness entry ${index} is missing a non-empty ${field}.`);
      }
    }
  }
}

export async function pickGlobalHarnesses(entries, options = {}) {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;

  assertEntries(entries);

  if (!input || input.isTTY !== true) {
    throw new Error(
      'Global installation needs an interactive terminal (TTY) to choose harnesses '
      + 'and show each resolved destination. Re-run the installer in a terminal; no files were written.',
    );
  }

  const selected = new Set();
  let query = '';
  let cursor = 0;
  let renderedLines = 0;
  let settled = false;
  let cleanup = () => {};

  const terminalRows = (output && Number.isInteger(output.rows) && output.rows > 0) ? output.rows : DEFAULT_ROWS;
  const terminalColumns = (output && Number.isInteger(output.columns) && output.columns > 0)
    ? output.columns
    : DEFAULT_COLUMNS;

  const clip = (text) => (text.length <= terminalColumns
    ? text
    : `${text.slice(0, Math.max(0, terminalColumns - 1))}…`);

  const matches = () => {
    const needle = query.toLowerCase();
    if (needle === '') return entries;
    return entries.filter((entry) => entry.name.toLowerCase().includes(needle)
      || entry.id.toLowerCase().includes(needle));
  };

  const clearRender = () => {
    if (renderedLines > 0) {
      output.write(`${ESCAPE}[${renderedLines}A${ESCAPE}[0J`);
      renderedLines = 0;
    }
  };

  const clampCursor = (visible) => {
    if (visible.length === 0) cursor = 0;
    else if (cursor < 0) cursor = 0;
    else if (cursor >= visible.length) cursor = visible.length - 1;
  };

  const render = (message) => {
    const visible = matches();
    clampCursor(visible);
    const rows = terminalRows;
    const lines = [
      'Select the harnesses that should receive the global skills and guidance.',
      `Filter (type to match a name or ID): ${query === '' ? '(showing all)' : query}`,
      `${selected.size} harness${selected.size === 1 ? '' : 'es'} selected`,
      'Up/Down move · Space toggle · Backspace edit · Enter confirm · Esc or Ctrl+C cancel',
    ];
    // Window the entries to the viewport so the header (and the selected count)
    // never scrolls off: CUU clamps at row 1, so an over-tall block would hide
    // the prompt. Reserve the header, an optional message, and a scroll hint.
    const fixedLines = lines.length + (message ? 1 : 0) + 1;
    const perPage = Math.max(1, Math.floor((rows - fixedLines) / ENTRY_LINES));
    const scrolls = visible.length > perPage;
    const start = scrolls
      ? Math.max(0, Math.min(cursor - Math.floor(perPage / 2), visible.length - perPage))
      : 0;
    const windowed = visible.slice(start, start + perPage);
    if (visible.length === 0) {
      lines.push('  No harnesses match the filter. Backspace to widen the search.');
    } else {
      for (const [index, entry] of windowed.entries()) {
        const row = start + index;
        const pointer = row === cursor ? '>' : ' ';
        const mark = selected.has(entry.id) ? 'x' : ' ';
        lines.push(`  ${pointer} [${mark}] ${entry.name} (${entry.id})`);
        lines.push(`        skills: ${entry.skillsDir}`);
        lines.push(`        guide:  ${entry.guidePath}`);
      }
    }
    if (scrolls) lines.push(`  rows ${start + 1}-${start + windowed.length} of ${visible.length}`);
    if (message) lines.push(message);
    // On a very short terminal even one row plus the header can exceed the
    // viewport; shed optional lines (help, scroll hint, message) before ever
    // dropping the header or the highlighted row.
    let outputLines = lines;
    if (outputLines.length > rows) {
      const helpIndex = outputLines.findIndex((line) => line.startsWith('Up/Down move'));
      if (helpIndex !== -1) outputLines = outputLines.filter((_, index) => index !== helpIndex);
    }
    if (outputLines.length > rows) {
      const hintIndex = outputLines.findIndex((line) => /^ {2}rows \d+-\d+ of \d+$/u.test(line));
      if (hintIndex !== -1) outputLines = outputLines.filter((_, index) => index !== hintIndex);
    }
    if (outputLines.length > rows && message && outputLines[outputLines.length - 1] === message) {
      outputLines = outputLines.slice(0, -1);
    }
    const clipped = outputLines.map(clip);
    clearRender();
    output.write(`${clipped.join('\n')}\n`);
    renderedLines = clipped.length;
  };

  const chosen = () => entries.filter((entry) => selected.has(entry.id));

  const finish = (resolve, result) => {
    if (settled) return;
    settled = true;
    resolve(result);
  };

  const printSummary = () => {
    const list = chosen();
    clearRender();
    const lines = [`Selected ${list.length} harness${list.length === 1 ? '' : 'es'} for global installation:`];
    for (const entry of list) {
      lines.push(`  ${entry.name} (${entry.id})`);
      lines.push(`    skills: ${entry.skillsDir}`);
      lines.push(`    guide:  ${entry.guidePath}`);
    }
    output.write(`${lines.join('\n')}\n`);
    renderedLines = 0;
  };

  const printNotice = (text) => {
    clearRender();
    output.write(`${text}\n`);
    renderedLines = 0;
  };

  const toggleHighlighted = () => {
    const visible = matches();
    if (visible.length === 0) return;
    const target = visible[Math.min(cursor, visible.length - 1)];
    if (selected.has(target.id)) selected.delete(target.id);
    else selected.add(target.id);
  };

  try {
    return await new Promise((resolve, reject) => {
      const onKeypress = (str, key = {}) => {
        if (settled) return;
        const { name } = key;

        // Cancel: Ctrl+C arrives as a keypress in raw mode; Esc is a lone escape.
        if ((key.ctrl === true && (name === 'c' || name === 'C')) || key.sequence === '\u0003') {
          printNotice(CANCEL_NOTICE);
          return finish(resolve, []);
        }
        if (name === 'escape') {
          printNotice(CANCEL_NOTICE);
          return finish(resolve, []);
        }
        if (name === 'return' || name === 'enter') {
          if (selected.size === 0) {
            render('Nothing selected yet: highlight a harness and press Space, then Enter.');
            return;
          }
          printSummary();
          return finish(resolve, chosen());
        }
        if (name === 'backspace' || name === 'delete') {
          if (query.length > 0) {
            query = query.slice(0, -1);
            cursor = 0;
          }
          render();
          return;
        }
        if (name === 'up') { cursor -= 1; render(); return; }
        if (name === 'down') { cursor += 1; render(); return; }
        if (name === 'space' || key.sequence === ' ') {
          toggleHighlighted();
          render();
          return;
        }

        // Printable character: extend the case-insensitive filter query.
        const sequence = typeof str === 'string' && str.length === 1 ? str : key.sequence;
        if (key.ctrl !== true && key.meta !== true && typeof sequence === 'string' && sequence.length === 1) {
          const code = sequence.codePointAt(0);
          if (code >= 32 && code !== 127) {
            query += sequence;
            cursor = 0;
            render();
          }
        }
      };

      const onEnd = () => {
        if (settled) return;
        printNotice('Input closed before a selection was made. No files were written.');
        finish(resolve, []);
      };
      const onError = () => {
        if (settled) return;
        printNotice('The terminal input stream failed. No files were written.');
        finish(resolve, []);
      };

      const watchEvents = ['data', 'newListener', 'end', 'close', 'error', 'keypress'];
      const listenersOf = (event) => (typeof input.listeners === 'function' ? input.listeners(event) : []);

      input.on('keypress', onKeypress);
      input.on('end', onEnd);
      input.on('close', onEnd);
      input.on('error', onError);

      // Snapshot our own listeners so cleanup can tell them apart from the
      // decoder listener readline.emitKeypressEvents installs below.
      const beforeEmit = new Map(watchEvents.map((event) => [event, listenersOf(event)]));
      let readlineListeners = new Map();
      let readlineSymbols = [];

      cleanup = () => {
        input.removeListener('keypress', onKeypress);
        input.removeListener('end', onEnd);
        input.removeListener('close', onEnd);
        input.removeListener('error', onError);
        // Remove readline's decoder listener only together with its decoder
        // symbols, so a later picker on the same stream reinitializes instead of
        // silently stopping keypress events.
        if (readlineSymbols.length > 0) {
          for (const [event, listeners] of readlineListeners) {
            for (const listener of listeners) input.removeListener(event, listener);
          }
          for (const symbol of readlineSymbols) {
            try { delete input[symbol]; } catch { /* not configurable; leave it */ }
          }
        }
        if (input.isTTY === true && typeof input.setRawMode === 'function') {
          try { input.setRawMode(false); } catch { /* terminal already gone */ }
        }
        if (typeof input.pause === 'function') input.pause();
      };

      try {
        if (typeof input.setRawMode === 'function') input.setRawMode(true);
        readline.emitKeypressEvents(input);
        readlineSymbols = Object.getOwnPropertySymbols(input)
          .filter((symbol) => /decoder/iu.test(String(symbol)));
        for (const event of watchEvents) {
          const prior = new Set(beforeEmit.get(event) ?? []);
          const extra = listenersOf(event).filter((listener) => !prior.has(listener));
          if (extra.length > 0) readlineListeners.set(event, extra);
        }
        if (typeof input.resume === 'function') input.resume();
      } catch (error) {
        reject(error);
        return;
      }

      render();
    });
  } finally {
    cleanup();
  }
}

export default pickGlobalHarnesses;
