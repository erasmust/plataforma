import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const sources = globSync("{packages,apps}/**/src/**/*.{ts,tsx}", {
  cwd: root,
  exclude: ["**/node_modules/**", "**/.next/**"],
})
  .filter((file) => !/\.test\.tsx?$/.test(file))
  .sort()
  .map((file) => ({ file, text: readFileSync(join(root, file), "utf8") }));

/** Core tables with an owner. Identity has its own foreign keys (ADR-014). */
const studentTables = sources
  .filter(({ file }) => /^packages\/core\/[^/]+\/src\/schema\.ts$/.test(file))
  .flatMap(({ text }) => text.split(/^export const /m).slice(1))
  .filter((table) => table.includes('text("user_id")'))
  .map((table) => table.match(/^\w+/)?.[0] ?? "");

const TRANSACTION = /\.transaction\(\s*async \(tx\) => \{/g;
const LOCK_FIRST =
  /^(?:\s|\/\/.*)*if \(!\(await lockAccountForWrite\(tx, \w+\.userId\)\)\)/;

/** Whether the write is inside a transaction that starts with the lock. */
function isLocked(text: string, write: number): boolean {
  const start = [...text.slice(0, write).matchAll(TRANSACTION)].at(-1);
  if (!start) return false;
  const body = text.slice(start.index + start[0].length, write);
  let depth = 1;
  for (const char of body) {
    if (char === "{") depth += 1;
    if (char === "}") depth -= 1;
    if (depth === 0) return false;
  }
  return LOCK_FIRST.test(body);
}

function unlockedWrites(files: typeof sources): string[] {
  const write = new RegExp(
    `\\.(insert|update|delete)\\(\\s*(${studentTables.join("|")})\\s*\\)`,
    "g",
  );
  return files.flatMap(({ file, text }) =>
    [...text.matchAll(write)]
      .filter((match) => !isLocked(text, match.index))
      .map((match) => `${file}: ${match[1]} ${match[2]}`),
  );
}

it("every write of student data first locks its account", () => {
  expect(studentTables).toEqual(
    expect.arrayContaining(["analysis", "proposalDraft", "studentContext"]),
  );
  const cleanup = "packages/core/mobility/src/account-deletion.ts: delete";
  const status =
    "packages/core/engine/src/analysis-service.ts: update analysis";
  expect(unlockedWrites(sources).sort()).toEqual(
    [
      // The status of an analysis that is already stored, without new data.
      status,
      status,
      status,
      status,
      status,
      // The deletion itself: first the cleanup and then, with the account
      // locked by `@ea/identity`, what was written in between.
      `${cleanup} destinationInterest`,
      `${cleanup} destinationInterest`,
      `${cleanup} homeVisit`,
      `${cleanup} homeVisit`,
      `${cleanup} proposalDraft`,
      `${cleanup} proposalDraft`,
      `${cleanup} savedOffer`,
      `${cleanup} savedOffer`,
      `${cleanup} studentContext`,
    ].sort(),
  );
});

it("notices a write without the lock or with the lock too late", () => {
  const lock = "if (!(await lockAccountForWrite(tx, actor.userId))) return;";
  const write = "await tx.insert(homeVisit).values(row);";
  const found = (text: string) => unlockedWrites([{ file: "new.ts", text }]);
  const missing = ["new.ts: insert homeVisit"];
  expect(found(`db.transaction(async (tx) => { ${lock} ${write} })`)).toEqual(
    [],
  );
  expect(found(`db.transaction(async (tx) => { ${write} })`)).toEqual(missing);
  expect(
    found(`db.transaction(async (tx) => { await read(tx); ${lock} ${write} })`),
  ).toEqual(missing);
  expect(found(`db.transaction(async (tx) => { ${lock} }); ${write}`)).toEqual(
    missing,
  );
});
