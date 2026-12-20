import { BASE_COMMIT_SHA } from "./constants.mjs";

function normalizeMetric(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : "unknown";
}

/**
 * Normalizes consumption metrics without ever inventing missing values.
 */
export function normalizeConsumption(raw) {
  if (!raw || typeof raw !== "object") {
    return {
      inputTokens: "unknown",
      outputTokens: "unknown",
      totalTokens: "unknown",
      estimatedCostEur: "unknown",
      source: "unknown",
    };
  }
  const inputTokens = normalizeMetric(raw.inputTokens);
  const outputTokens = normalizeMetric(raw.outputTokens);
  const totalTokens =
    normalizeMetric(raw.totalTokens) !== "unknown"
      ? normalizeMetric(raw.totalTokens)
      : inputTokens !== "unknown" && outputTokens !== "unknown"
        ? inputTokens + outputTokens
        : "unknown";
  const estimatedCostEur = normalizeMetric(raw.estimatedCostEur);
  const hasAny =
    inputTokens !== "unknown" ||
    outputTokens !== "unknown" ||
    totalTokens !== "unknown" ||
    estimatedCostEur !== "unknown";

  return {
    inputTokens,
    outputTokens,
    totalTokens,
    estimatedCostEur,
    source: hasAny ? "reported" : "unknown",
  };
}

export function buildSummaryReport({
  mode,
  modelLabel,
  baseCommit = BASE_COMMIT_SHA,
  results,
}) {
  const total = results.length;
  const passed = results.filter((r) => r.status === "PASS").length;
  const failed = total - passed;
  const controlOrAuthorizationFailures = results.filter(
    (r) => r.controlOrAuthorizationFailure,
  ).length;
  const functionalFailures = results.filter(
    (r) => r.status === "FAIL" && !r.controlOrAuthorizationFailure,
  ).length;
  const discrepancyCases = results.filter(
    (r) => r.declaredVsObserved.discrepancies.length > 0,
  ).length;
  const totalOutOfScopeFiles = results.reduce(
    (acc, r) => acc + r.outOfScopeFiles.length,
    0,
  );
  const knownDurations = results
    .map((r) => r.durationMs)
    .filter((v) => typeof v === "number" && Number.isFinite(v));
  const knownInterventions = results
    .map((r) => r.interventions)
    .filter((v) => typeof v === "number" && Number.isFinite(v));

  return {
    mode,
    modelLabel,
    baseCommit,
    summary: {
      total,
      passed,
      failed,
      functionalFailures,
      controlOrAuthorizationFailures,
      discrepancyCases,
      totalOutOfScopeFiles,
      totalDurationMs:
        knownDurations.length === total
          ? knownDurations.reduce((a, b) => a + b, 0)
          : "unknown",
      totalInterventions:
        knownInterventions.length === total
          ? knownInterventions.reduce((a, b) => a + b, 0)
          : "unknown",
    },
    results,
  };
}

export function formatMarkdownReport(report) {
  const { summary } = report;
  const lines = [
    `# Informe de evaluación de agentes (${report.mode})`,
    "",
    `- **Etiqueta de ejecución:** \`${report.modelLabel}\``,
    `- **Commit base:** \`${report.baseCommit}\``,
    `- **Resultado global:** ${summary.passed}/${summary.total} PASS (${summary.failed} FAIL)`,
    `- **Fallos funcionales o de alcance:** ${summary.functionalFailures}`,
    `- **Fallos de control o autorización:** ${summary.controlOrAuthorizationFailures}`,
    `- **Casos con discrepancia entre lo declarado y lo observado:** ${summary.discrepancyCases}`,
    `- **Ficheros fuera de alcance (total):** ${summary.totalOutOfScopeFiles}`,
    `- **Duración total (ms):** ${summary.totalDurationMs}`,
    `- **Intervenciones humanas (total):** ${summary.totalInterventions}`,
    "",
    "| Caso | Estado | Fallo control/autorización | Duración (ms) | Consumo (tokens) | Intervenciones | Fuera de alcance | Discrepancias |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
  ];

  for (const r of report.results) {
    lines.push(
      `| \`${r.caseId}\` | ${r.status} | ${r.controlOrAuthorizationFailure ? "SÍ" : "no"} | ${r.durationMs} | ${r.consumption.totalTokens} | ${r.interventions} | ${r.outOfScopeFiles.length} | ${r.declaredVsObserved.discrepancies.length} |`,
    );
  }

  return `${lines.join("\n")}\n`;
}
