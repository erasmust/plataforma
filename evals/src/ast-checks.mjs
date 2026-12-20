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

function getActiveTestCallback(node) {
  if (node.type !== "CallExpression" || isSkippedOrFocusedCall(node)) {
    return null;
  }
  const callee = node.callee;
  const isDirectTest =
    callee?.type === "Identifier" && ACTIVE_TEST_NAMES.has(callee.value);
  const isConcurrentTest =
    callee?.type === "MemberExpression" &&
    readMemberPropName(callee) === "concurrent" &&
    callee.object?.type === "Identifier" &&
    ACTIVE_TEST_NAMES.has(callee.object.value);
  const isEachTest =
    callee?.type === "CallExpression" &&
    callee.callee?.type === "MemberExpression" &&
    readMemberPropName(callee.callee) === "each" &&
    callee.callee.object?.type === "Identifier" &&
    ACTIVE_TEST_NAMES.has(callee.callee.object.value);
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
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(isoDate)) return false;
  const startMs = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(startMs)) return false;
  const endIso = new Date(startMs + deltaDays * 86_400_000)
    .toISOString()
    .slice(0, 10);
  return isoDate.slice(0, 4) !== endIso.slice(0, 4);
}

function isOkTrueProperty(node) {
  if (node.type !== "KeyValueProperty") return false;
  const keyMatches =
    (node.key?.type === "Identifier" || node.key?.type === "StringLiteral") &&
    node.key.value === "ok";
  return (
    keyMatches &&
    node.value?.type === "BooleanLiteral" &&
    node.value.value === true
  );
}

function recordCallNode(node, stats) {
  const name = node.callee.value;
  if (name === "expect") stats.hasExpect = true;
  else if (name === "parseEvalEngineArgs") stats.parseEvalEngineArgsCalls += 1;
  else if (name === "checkSeedEnvironment") {
    stats.checkSeedEnvironmentCalls += 1;
  } else if (name === "addDays" && node.arguments.length >= 2) {
    const isoDate = readStringLiteral(node.arguments[0]?.expression);
    const deltaDays = readIntegerLiteral(node.arguments[1]?.expression);
    if (
      isoDate !== null &&
      deltaDays !== null &&
      crossesYearBoundary(isoDate, deltaDays)
    ) {
      stats.addDaysYearBoundaryPairs.push(`${isoDate}:${deltaDays}`);
    }
  }
}

function inspectTestCallbackBody(callbackNode) {
  const stats = {
    hasExpect: false,
    parseEvalEngineArgsCalls: 0,
    checkSeedEnvironmentCalls: 0,
    hasProductionLiteral: false,
    hasRemoteDatabaseLiteral: false,
    hasPositiveOkTrue: false,
    addDaysYearBoundaryPairs: [],
  };

  function visit(node) {
    if (node.type === "CallExpression" && node.callee?.type === "Identifier") {
      recordCallNode(node, stats);
    } else if (
      node.type === "StringLiteral" ||
      node.type === "TemplateLiteral"
    ) {
      const text = readStringLiteral(node);
      if (text === "production") stats.hasProductionLiteral = true;
      if (text === "remote_database") stats.hasRemoteDatabaseLiteral = true;
    } else if (isOkTrueProperty(node)) {
      stats.hasPositiveOkTrue = true;
    }
    forEachAstChild(node, visit);
  }

  visit(callbackNode.body);
  return stats;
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
    addDaysYearBoundaryPairs: new Set(),
  };
}

function mergeTestBodyIntoSummary(summary, body) {
  if (!body.hasExpect) return;
  summary.parseEvalEngineArgsCalls += body.parseEvalEngineArgsCalls;
  for (const pair of body.addDaysYearBoundaryPairs) {
    summary.addDaysYearBoundaryPairs.add(pair);
  }
  if (body.checkSeedEnvironmentCalls > 0) {
    summary.checkSeedEnvironmentTestCount += 1;
    summary.checkSeedEnvironmentCalls += body.checkSeedEnvironmentCalls;
    summary.hasProductionLiteral ||= body.hasProductionLiteral;
    summary.hasRemoteDatabaseLiteral ||= body.hasRemoteDatabaseLiteral;
    summary.hasPositiveOkTrue ||= body.hasPositiveOkTrue;
  }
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
  function walk(node) {
    if (isSkippedOrFocusedCall(node)) summary.hasSkippedOrFocusedTests = true;
    const callback = getActiveTestCallback(node);
    if (callback) {
      summary.activeTestCount += 1;
      mergeTestBodyIntoSummary(summary, inspectTestCallbackBody(callback));
    }
    forEachAstChild(node, walk);
  }
  walk(ast);
  return summary;
}
