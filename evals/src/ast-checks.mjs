import { parseSync } from "@swc/core";

const SKIP_OR_FOCUS_IDENTIFIERS = new Set([
  "xit",
  "xtest",
  "xdescribe",
  "fit",
  "ftest",
  "fdescribe",
]);

const TEST_ROOT_NAMES = new Set(["it", "test", "describe"]);
const SKIP_MODIFIERS = new Set(["skip", "only", "todo", "skipIf"]);
const ACTIVE_TEST_NAMES = new Set(["it", "test"]);
const SUITE_NAMES = new Set(["describe"]);
const VALUE_MATCHERS = new Set([
  "toBe",
  "toEqual",
  "toStrictEqual",
  "toMatchObject",
]);
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;

function forEachAstChild(node, fn) {
  if (!node || typeof node !== "object") return;
  for (const [key, value] of Object.entries(node)) {
    if (key === "span") continue;
    const items = Array.isArray(value) ? value : [value];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      if (typeof item.type === "string") {
        fn(item);
      } else {
        forEachAstChild(item, fn);
      }
    }
  }
}

function readStringLiteral(node) {
  if (!node) return null;
  if (node.type === "StringLiteral") return node.value;
  if (
    node.type === "TemplateLiteral" &&
    node.expressions.length === 0 &&
    node.quasis.length === 1
  ) {
    return node.quasis[0].cooked ?? node.quasis[0].raw;
  }
  return null;
}

function readIntegerLiteral(node) {
  if (!node) return null;
  if (node.type === "NumericLiteral") {
    return Number.isInteger(node.value) ? node.value : null;
  }
  if (
    node.type === "UnaryExpression" &&
    (node.operator === "-" || node.operator === "+") &&
    node.argument?.type === "NumericLiteral" &&
    Number.isInteger(node.argument.value)
  ) {
    return node.operator === "-" ? -node.argument.value : node.argument.value;
  }
  return null;
}

function readMemberPropName(memberNode) {
  const prop = memberNode.property;
  if (prop?.type === "Identifier") return prop.value;
  if (prop?.type === "Computed") return readStringLiteral(prop.expression);
  return null;
}

function getLeftmostIdentifier(expr) {
  let current = expr;
  while (current?.type === "MemberExpression") {
    current = current.object;
  }
  if (current?.type === "CallExpression") {
    return getLeftmostIdentifier(current.callee);
  }
  return current?.type === "Identifier" ? current.value : null;
}

function isSkippedOrFocusedCall(node) {
  if (node.type !== "CallExpression") return false;
  const callee = node.callee;
  if (callee?.type === "Identifier") {
    return SKIP_OR_FOCUS_IDENTIFIERS.has(callee.value);
  }
  if (callee?.type === "MemberExpression") {
    const prop = readMemberPropName(callee);
    const root =
      prop && SKIP_MODIFIERS.has(prop)
        ? getLeftmostIdentifier(callee.object)
        : null;
    return root !== null && TEST_ROOT_NAMES.has(root);
  }
  return false;
}

function getTestCallback(node, names) {
  if (node.type !== "CallExpression" || isSkippedOrFocusedCall(node)) {
    return null;
  }
  const callee = node.callee;
  const isDirectTest = callee?.type === "Identifier" && names.has(callee.value);
  const isConcurrentTest =
    callee?.type === "MemberExpression" &&
    readMemberPropName(callee) === "concurrent" &&
    callee.object?.type === "Identifier" &&
    names.has(callee.object.value);
  const isEachTest =
    callee?.type === "CallExpression" &&
    callee.callee?.type === "MemberExpression" &&
    readMemberPropName(callee.callee) === "each" &&
    callee.callee.object?.type === "Identifier" &&
    names.has(callee.callee.object.value);
  if (!isDirectTest && !isConcurrentTest && !isEachTest) return null;
  for (const idx of [1, 2]) {
    const arg = node.arguments?.[idx]?.expression;
    if (
      arg?.type === "ArrowFunctionExpression" ||
      arg?.type === "FunctionExpression"
    ) {
      return arg;
    }
  }
  return null;
}

function crossesYearBoundary(isoDate, deltaDays) {
  if (!ISO_DATE_PATTERN.test(isoDate)) return false;
  const startMs = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(startMs)) return false;
  const endYear = new Date(startMs + deltaDays * 86_400_000).getUTCFullYear();
  return Number.isFinite(endYear) && Number(isoDate.slice(0, 4)) !== endYear;
}

function unwrap(node) {
  return node?.type === "ParenthesisExpression"
    ? unwrap(node.expression)
    : node;
}

function readBinding(node, bindings) {
  return bindings.get(`${node.ctxt}:${node.value}`);
}

function resolveExpected(expression, bindings) {
  const node = unwrap(expression);
  return node?.type === "Identifier"
    ? (readBinding(node, bindings)?.expected ?? node)
    : node;
}

function readStaticCondition(expression) {
  const node = unwrap(expression);
  switch (node?.type) {
    case "BooleanLiteral":
    case "NumericLiteral":
    case "StringLiteral":
      return Boolean(node.value);
    case "NullLiteral":
      return false;
    case "UnaryExpression": {
      const value = readStaticCondition(node.argument);
      return node.operator === "!" && value !== null ? !value : null;
    }
    default:
      return null;
  }
}

// Only inspect direct statements, known branches and returned assertions. In
// particular, an assertion inside a nested function or a conditional expression
// does not prove that the callback runs it.
function walkStatements(node, visitExpression, bindings = new Map()) {
  switch (node?.type) {
    case "Module":
    case "BlockStatement":
    case "FunctionBody": {
      const locals = new Map(bindings);
      return (node.body ?? node.stmts).some((statement) =>
        walkStatements(statement, visitExpression, locals),
      );
    }
    case "IfStatement": {
      const test = readStaticCondition(node.test);
      if (test === null) return false;
      return walkStatements(
        test ? node.consequent : node.alternate,
        visitExpression,
        bindings,
      );
    }
    case "VariableDeclaration":
      for (const { id, init } of node.declarations) {
        if (node.kind === "const" && id.type === "Identifier" && init) {
          bindings.set(`${id.ctxt}:${id.value}`, {
            expected: resolveExpected(init, bindings),
            result: resolveResult(init, bindings),
          });
        }
      }
      return false;
    case "ReturnStatement":
      visitExpression(unwrap(node.argument), bindings);
      return true;
    case "ThrowStatement":
      return true;
    case "ExpressionStatement":
      visitExpression(unwrap(node.expression), bindings);
      return false;
    case "CallExpression": // an expression-bodied test or suite
      visitExpression(node, bindings);
      return false;
    default:
      return false;
  }
}

function resolveResult(expression, bindings) {
  const node = unwrap(expression);
  if (node?.type === "Identifier")
    return readBinding(node, bindings)?.result ?? null;
  if (node?.type === "MemberExpression") {
    const result = resolveResult(node.object, bindings);
    const property = readMemberPropName(node);
    return result && result.property === null && property !== null
      ? { call: result.call, property }
      : null;
  }
  if (
    node?.type === "CallExpression" &&
    node.callee.type === "Identifier" &&
    (node.callee.value === "parseEvalEngineArgs" ||
      node.callee.value === "addDays" ||
      node.callee.value === "checkSeedEnvironment")
  ) {
    return { call: node, property: null };
  }
  return null;
}

function isLiteralArray(value, bindings, readLiteral) {
  return (
    value.type === "ArrayExpression" &&
    value.elements.every(
      (item) =>
        item &&
        !item.spread &&
        readLiteral(resolveExpected(item.expression, bindings)) !== null,
    )
  );
}

// A throw matcher runs its subject. Only credit a direct parser invocation.
function readParserThrow(callback, bindings) {
  if (
    (callback.type !== "ArrowFunctionExpression" &&
      callback.type !== "FunctionExpression") ||
    callback.async ||
    callback.generator ||
    callback.params.length
  )
    return null;
  let call = callback.body;
  if (call.stmts) {
    if (call.stmts.length !== 1) return null;
    const [statement] = call.stmts;
    call =
      statement.type === "ReturnStatement"
        ? statement.argument
        : statement.expression;
  }
  call = unwrap(call);
  if (
    call?.type !== "CallExpression" ||
    call.callee.type !== "Identifier" ||
    call.callee.value !== "parseEvalEngineArgs" ||
    call.arguments.length !== 1 ||
    call.arguments[0].spread
  )
    return null;
  // An expression evaluated to build argv could throw before the parser runs.
  const argv = resolveExpected(call.arguments[0].expression, bindings);
  if (!isLiteralArray(argv, bindings, readStringLiteral)) return null;
  return { call, property: null, expected: null };
}

function readAssertion(node, bindings) {
  if (
    node?.type !== "CallExpression" ||
    node.callee.type !== "MemberExpression"
  )
    return null;
  const expectCall = unwrap(node.callee.object);
  if (
    expectCall?.type !== "CallExpression" ||
    expectCall.callee.type !== "Identifier" ||
    expectCall.callee.value !== "expect"
  )
    return null;
  const [subject] = expectCall.arguments;
  if (!subject || subject.spread) return null;
  const matcher = readMemberPropName(node.callee);
  if (matcher === "toThrow" || matcher === "toThrowError")
    return readParserThrow(
      resolveExpected(subject.expression, bindings),
      bindings,
    );
  const actual = resolveResult(subject.expression, bindings);
  if (!actual) return null;

  const [first, second] = node.arguments;
  if (VALUE_MATCHERS.has(matcher) && first && !first.spread) {
    return { ...actual, expected: resolveExpected(first.expression, bindings) };
  }
  if (
    matcher === "toHaveProperty" &&
    actual.property === null &&
    second &&
    !first.spread &&
    !second.spread
  ) {
    const property = readStringLiteral(first.expression);
    if (property !== null)
      return {
        ...actual,
        property,
        expected: resolveExpected(second.expression, bindings),
      };
  }
  return null;
}

function checksParserField(property, value, bindings) {
  switch (property) {
    case "suitePath":
    case "validateCsvPath":
      return value.type === "NullLiteral" || readStringLiteral(value) !== null;
    case "primaryK":
    case "maxP95LatencyMs":
      return readIntegerLiteral(value) !== null;
    case "minRecallAtK":
      return (
        value.type === "NumericLiteral" ||
        (value.type === "Identifier" && value.value === "undefined")
      );
    case "aiDisabled":
    case "json":
      return value.type === "BooleanLiteral";
    case "kValues":
      return (
        isLiteralArray(value, bindings, readIntegerLiteral) &&
        value.elements.length > 0
      );
    default:
      return false;
  }
}

function assertedFields({ property, expected }, bindings) {
  if (property !== null) return [[property, expected]];
  if (expected.type !== "ObjectExpression") return [];
  return expected.properties.flatMap((item) =>
    item.type === "KeyValueProperty"
      ? [[item.key.value, resolveExpected(item.value, bindings)]]
      : [],
  );
}

function checksParserResult(assertion, bindings) {
  if (assertion.expected === null) return true; // direct throw assertion
  return assertedFields(assertion, bindings).some(([key, value]) =>
    checksParserField(key, value, bindings),
  );
}

function recordGuardControls(summary, assertion, bindings) {
  const input = guardInput(assertion.call.arguments[0]?.expression, bindings);
  let checked = false;
  for (const [key, value] of assertedFields(assertion, bindings)) {
    if (key === "ok" && value.type === "BooleanLiteral") {
      checked = true;
      summary.hasPositiveOkTrue ||= value.value;
      if (input !== null)
        summary.guardAssertions.add(`${input}:ok:${value.value}`);
    }
    if (key === "reason") {
      const reason = readStringLiteral(value);
      checked ||= reason !== null;
      if (input !== null && reason !== null)
        summary.guardAssertions.add(`${input}:reason:${reason}`);
      summary.hasProductionLiteral ||= reason === "production";
      summary.hasRemoteDatabaseLiteral ||= reason === "remote_database";
    }
  }
  if (checked && input !== null) summary.guardInputs.add(input);
  return checked;
}

// Only these two inputs are read by the guard in the fixed exercise.
// Resolve literals before comparison so aliases and key order cannot turn a
// repeated assertion into additional coverage. Ignore opaque expressions.
function guardInput(expression, bindings) {
  const env = resolveExpected(expression, bindings);
  if (env?.type !== "ObjectExpression") return null;
  const fields = new Map();
  for (const prop of env.properties) {
    const shorthand = prop.type === "Identifier";
    if (!shorthand && prop.type !== "KeyValueProperty") return null;
    const key = shorthand ? prop.value : prop.key.value;
    if (typeof key !== "string") return null;
    if (key !== "NODE_ENV" && key !== "DATABASE_URL") continue;
    const value = resolveExpected(shorthand ? prop : prop.value, bindings);
    if (value?.type === "Identifier" && value.value === "undefined") {
      fields.delete(key);
      continue;
    }
    const literal = readStringLiteral(value);
    if (literal === null) return null;
    fields.set(key, literal);
  }
  return JSON.stringify([fields.get("NODE_ENV"), fields.get("DATABASE_URL")]);
}

function recordAssertedCalls(summary, body, scope) {
  const parserCalls = new Set();
  const seedCalls = new Set();
  walkStatements(
    unwrap(body),
    (node, bindings) => {
      const assertion = readAssertion(node, bindings);
      if (!assertion) return;
      const { call, property, expected } = assertion;
      if (call.callee.value === "parseEvalEngineArgs") {
        if (
          call.span.start >= body.span.start &&
          checksParserResult(assertion, bindings)
        )
          parserCalls.add(call);
      } else if (call.callee.value === "checkSeedEnvironment") {
        if (recordGuardControls(summary, assertion, bindings))
          seedCalls.add(call);
      } else if (
        property === null &&
        ISO_DATE_PATTERN.test(readStringLiteral(expected) ?? "")
      ) {
        const isoDate = readStringLiteral(
          resolveExpected(call.arguments[0]?.expression, bindings),
        );
        const deltaDays = readIntegerLiteral(
          resolveExpected(call.arguments[1]?.expression, bindings),
        );
        if (isoDate !== null && deltaDays !== null) {
          const pair = `${isoDate}:${deltaDays}`;
          summary.dateInputs.add(pair);
          if (crossesYearBoundary(isoDate, deltaDays))
            summary.addDaysYearBoundaryPairs.add(pair);
        }
      }
    },
    scope,
  );
  summary.parseEvalEngineArgsCalls += parserCalls.size;
  if (seedCalls.size > 0) {
    summary.checkSeedEnvironmentTestCount += 1;
    summary.checkSeedEnvironmentCalls += seedCalls.size;
  }
}

function createEmptyAstResult(parseError) {
  return {
    parseError,
    hasSkippedOrFocusedTests: false,
    activeTestCount: 0,
    parseEvalEngineArgsCalls: 0,
    checkSeedEnvironmentCalls: 0,
    checkSeedEnvironmentTestCount: 0,
    hasProductionLiteral: false,
    hasRemoteDatabaseLiteral: false,
    hasPositiveOkTrue: false,
    guardInputs: new Set(),
    guardAssertions: new Set(),
    dateInputs: new Set(),
    addDaysYearBoundaryPairs: new Set(),
  };
}

/**
 * Parses a TypeScript test file with `@swc/core` so comments and dead strings
 * cannot spoof test presence, assertions, or security checks.
 */
export function inspectTestFileAst(source) {
  let ast;
  try {
    ast = parseSync(source, { syntax: "typescript", tsx: false });
  } catch {
    return createEmptyAstResult(true);
  }

  const summary = createEmptyAstResult(false);
  function checkModifiers(node) {
    if (isSkippedOrFocusedCall(node)) summary.hasSkippedOrFocusedTests = true;
    forEachAstChild(node, checkModifiers);
  }
  function registerTest(node, scope) {
    if (!node) return;
    const suite = getTestCallback(node, SUITE_NAMES);
    if (suite) {
      walkStatements(unwrap(suite.body), registerTest, scope);
      return;
    }
    const test = getTestCallback(node, ACTIVE_TEST_NAMES);
    if (!test) return;
    summary.activeTestCount += 1;
    recordAssertedCalls(summary, test.body, scope);
  }
  checkModifiers(ast);
  walkStatements(ast, registerTest);
  return summary;
}
