import { existsSync, lstatSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

// A run's credit limit: the person's named total, in `.hyperframes/credit-limit.json` as {"credits": N}.
// What is spent is read back from the job log (`.hyperframes/heygen-jobs.jsonl`): the last credits a job key logged.

const read = (file) => (existsSync(file) ? readFileSync(file, "utf8") : "");

/** The limit set for this project, or undefined when the person named none. Only a missing file means none:
 *  an unreadable, empty or malformed cap file fails closed, naming the file and the existing guidance.
 *  Finite nonnegative numbers and finite numeric strings are accepted, as before. */
export function creditLimit(projectDir) {
  const file = join(projectDir, ".hyperframes", "credit-limit.json");
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    // ENOENT alone means the person named no cap; every other read failure (a
    // locked or unreadable file, a non-file in the path) is an error, never "none".
    if (error?.code !== "ENOENT") throw error;
    // …unless something along the path is a link to nowhere: a dangling cap
    // file or a dangling .hyperframes link hides a cap that exists in the link's
    // intent, so it fails closed with the cap path instead of reading as uncapped.
    const fileLink = lstatSync(file, { throwIfNoEntry: false });
    if (fileLink?.isSymbolicLink())
      throw new Error(
        `${file} is a symlink that leads nowhere, so the credit limit cannot be read — fix or remove the link`,
      );
    const parent = dirname(file);
    const parentLink = lstatSync(parent, { throwIfNoEntry: false });
    if (parentLink?.isSymbolicLink()) {
      // A link to a directory that exists but holds no cap is genuinely
      // uncapped; statSync follows the link and throws (never guesses) when the
      // linked directory itself cannot be read.
      if (!statSync(parent, { throwIfNoEntry: false }))
        throw new Error(
          `${file} cannot be read: ${parent} is a symlink that leads nowhere — fix or remove the link`,
        );
    }
    return undefined;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${file} needs {"credits": <number>}`);
  }
  // null, booleans, empty strings, arrays and objects are not a named total: they
  // fail closed rather than counting as an approved cap (Number("") is 0).
  const raw = parsed !== null && typeof parsed === "object" ? parsed.credits : undefined;
  const credits =
    typeof raw === "number" || (typeof raw === "string" && raw.trim() !== "")
      ? Number(raw)
      : NaN;
  if (!Number.isFinite(credits) || credits < 0)
    throw new Error(`${file} needs {"credits": <number>}`);
  return credits;
}

/** Credits already committed by jobs in this project, and what each job key holds. A logged amount that is not a
 *  positive finite number holds nothing, so no row counts below zero. */
export function creditsSpent(projectDir) {
  const charged = new Map();
  for (const line of read(join(projectDir, ".hyperframes", "heygen-jobs.jsonl")).split("\n")) {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    const { key, credits } = Object(row);
    if (key && typeof credits === "number")
      charged.set(key, Number.isFinite(credits) && credits > 0 ? credits : 0);
  }
  const keys = new Map([...charged].filter(([, c]) => c > 0));
  return { total: [...keys.values()].reduce((a, b) => a + b, 0), keys };
}

/** The engine shells out to `heygen`, which prices nothing here: under a limit those calls are refused, and
 *  `media-use generate` (priced, counted against the limit) is the way to make the same piece. */
export function refuseUnderLimit(projectDir, what, generateType) {
  const limit = creditLimit(projectDir);
  if (limit === undefined) return;
  throw new Error(
    `media-use: ${what} cannot be priced here, so it cannot be kept under the run's credit limit of ${limit}; nothing was made. Make it with \`npx hyperframes media-use generate --type ${generateType}\`, which counts against the limit`,
  );
}
