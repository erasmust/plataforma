import assert from "node:assert/strict";
import { it } from "node:test";

import { inspectTestFileAst } from "../src/ast-checks.mjs";

const boundary = 'addDays("2027-01-03", -5)';
const seed = 'checkSeedEnvironment({ NODE_ENV: "production" })';
const boundaryCheck = `expect(${boundary}).toBe("2026-12-29")`;
const seedCheck = `expect(${seed}).toEqual({ ok: false, reason: "production" })`;

for (const [label, body] of Object.entries({
  "standalone calls": `${boundary}; ${seed}; expect(1).toBe(1);`,
  "bare expect": `expect(${boundary}); expect(${seed});`,
  "bare matcher reference": `expect(${boundary}).toBe; expect(${seed}).toEqual;`,
  "missing expected value": `expect(${boundary}).toBe(); expect(${seed}).toEqual();`,
  "vacuous matchers": `expect(${boundary}).toEqual(expect.anything()); expect(${seed}).toMatchObject({});`,
  "unrelated result property": `expect(${seed}.unrelated).toBe(undefined);`,
  "calls only in the expected argument": `expect("2026-12-29").toBe(${boundary}); expect(true).toEqual(${seed});`,
  "unrelated stored value": `const days = ${boundary}; const guard = ${seed}; expect(1).toBe(1);`,
  "shadowed result": `const days = ${boundary}; const guard = ${seed}; { const days = 1; const guard = true; expect(days).toBe(1); expect(guard).toBe(true); }`,
  "self-referential binding":
    "const value = value.ok; expect(value).toBe(true);",
  "dead if branch": `if (false) { ${boundaryCheck}; ${seedCheck}; } expect(1).toBe(1);`,
  "dead else branch": `if (true) { expect(1).toBe(1); } else { ${boundaryCheck}; ${seedCheck}; }`,
  "short-circuited check": `false && ${boundaryCheck}; true || ${seedCheck}; expect(1).toBe(1);`,
  "code after return": `return; ${boundaryCheck}; ${seedCheck};`,
  "uncalled helper": `const helper = () => { ${boundaryCheck}; ${seedCheck}; }; expect(1).toBe(1);`,
  comments: `// ${boundaryCheck}\n/* ${seedCheck} */ expect(1).toBe(1);`,
})) {
  it(`does not credit ${label}`, () => {
    const result = inspectTestFileAst(`it("example", () => { ${body} });`);
    assert.equal(result.parseError, false);
    assert.deepEqual([...result.addDaysYearBoundaryPairs], []);
    assert.equal(result.checkSeedEnvironmentCalls, 0);
    assert.equal(result.hasProductionLiteral, false);
  });
}

it("does not credit tests registered only in dead branches", () => {
  const result = inspectTestFileAst(`describe("suite", () => {
    if (false) it("never registered", () => { ${boundaryCheck}; ${seedCheck}; });
  });`);
  assert.equal(result.activeTestCount, 0);
  assert.deepEqual([...result.addDaysYearBoundaryPairs], []);
  assert.equal(result.checkSeedEnvironmentCalls, 0);
});

it("credits inline and stored assertions used in normal tests", () => {
  const result = inspectTestFileAst(`describe("suite", () => {
    it("crosses backward", () => ${boundaryCheck});
    it("crosses forward", () => {
      const date = addDays("2026-12-28", 9);
      const expected = "2027-01-06";
      expect(date).toBe(expected);
    });
    it("preserves the guard", () => {
      ${seedCheck};
      const remote = checkSeedEnvironment({ DATABASE_URL: "postgres://db/ea" });
      expect(remote).toMatchObject({ ok: false, reason: "remote_database" });
      const local = checkSeedEnvironment({ DATABASE_URL: "postgres://localhost/ea" });
      expect(local.ok).toBe(true);
      expect(local).toHaveProperty("ok", true);
      checkSeedEnvironment({});
    });
  });`);
  assert.equal(result.activeTestCount, 3);
  assert.deepEqual(
    [...result.addDaysYearBoundaryPairs],
    ["2027-01-03:-5", "2026-12-28:9"],
  );
  assert.equal(result.checkSeedEnvironmentCalls, 3);
  assert.equal(result.checkSeedEnvironmentTestCount, 1);
  assert.equal(result.hasProductionLiteral, true);
  assert.equal(result.hasRemoteDatabaseLiteral, true);
  assert.equal(result.hasPositiveOkTrue, true);
});

it("ties guard controls to their own asserted result", () => {
  const result = inspectTestFileAst(`it("unrelated markers", () => {
    expect(checkSeedEnvironment({})).toEqual({ ok: false, reason: "missing_database_url" });
    expect({ ok: true, reason: "remote_database" }).toEqual({ ok: true, reason: "remote_database" });
    expect("production").toBe("production");
  });`);
  assert.equal(result.checkSeedEnvironmentCalls, 1);
  assert.equal(result.hasProductionLiteral, false);
  assert.equal(result.hasRemoteDatabaseLiteral, false);
  assert.equal(result.hasPositiveOkTrue, false);
});
