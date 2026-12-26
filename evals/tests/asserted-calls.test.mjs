import assert from "node:assert/strict";
import { it } from "node:test";

import { inspectTestFileAst } from "../src/ast-checks.mjs";

const boundary = 'addDays("2027-01-03", -5)';
const seed = 'checkSeedEnvironment({ NODE_ENV: "production" })';
const boundaryCheck = `expect(${boundary}).toBe("2026-12-29")`;
const seedCheck = `expect(${seed}).toEqual({ ok: false, reason: "production" })`;

const parse = "parseEvalEngineArgs([])";
const parseCheck = `expect(${parse}.primaryK).toBe(10)`;
const invalid = 'parseEvalEngineArgs(["--k", "0"])';

for (const [label, body] of Object.entries({
  "standalone call": `${parse};`,
  "unrelated assertion": `${parse}; expect(1).toBe(1);`,
  "bare expect": `expect(${parse});`,
  "matcher reference": `expect(${parse}).toEqual;`,
  "missing value": `expect(${parse}.primaryK).toBe();`,
  "empty match": `expect(${parse}).toMatchObject({});`,
  "property without a value": `expect(${parse}).toHaveProperty("primaryK");`,
  "nonliteral list": `expect(${parse}.kValues).toEqual([expect.any(Number)]);`,
  "opaque expectation": `expect(${parse}).toEqual(expect.anything());`,
  "unknown field": `expect(${parse}.other).toBe(undefined);`,
  "expected argument": `expect(10).toBe(${parse}.primaryK);`,
  "self comparison": `const args = ${parse}; expect(args).toBe(args);`,
  "shadowed result": `const args = ${parse}; { const args = 1; expect(args).toBe(1); }`,
  "dead branch": `if (false) ${parseCheck};`,
  "after return": `return; ${parseCheck};`,
  "uncalled helper": `const helper = () => ${parseCheck};`,
  "uninvoked callback": `expect(() => ${invalid}).toBeDefined();`,
  "async callback": `expect(async () => ${invalid}).toThrow();`,
  "unrelated exception": `${parse}; expect(() => { throw Error(); }).toThrow();`,
  "different throw in callback": `expect(() => { ${parse}; throw Error(); }).toThrow();`,
  "dead call in callback": `expect(() => { return; ${invalid}; }).toThrow();`,
  "throw before parser invocation": `expect(() => parseEvalEngineArgs(fail())).toThrow();`,
  "stored result returned by callback": `const args = ${parse}; expect(() => args).toThrow();`,
})) {
  it(`does not credit a parser ${label}`, () => {
    const result = inspectTestFileAst(`it("example", () => { ${body} });`);
    assert.equal(result.parseError, false);
    assert.equal(result.activeTestCount, 1);
    assert.equal(result.parseEvalEngineArgsCalls, 0);
  });
}

it("does not recount a shared parser result as a call in each test", () => {
  const result = inspectTestFileAst(`const args = ${parse};
    it("json", () => expect(args.json).toBe(false));
    it("primary", () => expect(args.primaryK).toBe(10));`);
  assert.equal(result.activeTestCount, 2);
  assert.equal(result.parseEvalEngineArgsCalls, 0);
});

it("credits distinct asserted parser calls, including synchronous throws", () => {
  const result = inspectTestFileAst(`describe("args", () => {
    const expected = [5, 10, 15, 20];
    it("inline", () => ${parseCheck});
    it("stored", () => {
      const args = ${parse};
      const values = args.kValues;
      expect(values).toStrictEqual(expected);
      expect(args.kValues).toEqual(expected);
      expect(${parse}).toHaveProperty("primaryK", 10);
      ${parse};
    });
    it("object", () => expect(${parse}).toMatchObject({ json: false }));
    it("rejects", () => {
      expect(() => ${invalid}).toThrow("positive integer");
      expect(function () { return ${invalid}; }).toThrowError();
      const argv = ["--k", "0"];
      const run = () => { parseEvalEngineArgs(argv); };
      expect(run).toThrow();
      expect(run).toThrow();
    });
  });`);
  assert.equal(result.parseError, false);
  assert.equal(result.activeTestCount, 4);
  assert.equal(result.parseEvalEngineArgsCalls, 7);
});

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
