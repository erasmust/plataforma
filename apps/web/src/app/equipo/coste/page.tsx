import { formatMicroEurToEur, getAiCostSummary } from "@ea/ai-port";
import type { Metadata } from "next";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "../../../components/ui/alert";
import { requireAccess } from "../../../lib/access";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("AiCost");
  return { title: t("metaTitle") };
}

export default async function AiCostPage() {
  await requireAccess("team.ai.cost.read", "/equipo/coste");
  const [summary, t, common, format] = await Promise.all([
    getAiCostSummary(),
    getTranslations("AiCost"),
    getTranslations("ReviewCommon"),
    getFormatter(),
  ]);

  const spentFormatted = formatMicroEurToEur(summary.spentMicroEur);
  const budgetFormatted = formatMicroEurToEur(summary.budgetMicroEur);
  const thresholdFormatted = formatMicroEurToEur(
    summary.warningThresholdMicroEur,
  );
  const warningPercent = Math.round(summary.warningRatio * 100);
  const cachePercent =
    summary.cacheHitRate !== null
      ? Math.round(summary.cacheHitRate * 100)
      : null;

  return (
    <div className="space-y-6">
      <Link href="/equipo" className="text-sm underline">
        {common("backToTeam")}
      </Link>

      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("description", { month: summary.monthUtc })}
        </p>
      </div>

      {summary.budgetExceeded ? (
        <Alert variant="destructive" role="alert">
          <AlertTitle>{t("exceededTitle")}</AlertTitle>
          <AlertDescription>
            {t("exceededBody", {
              spent: spentFormatted,
              budget: budgetFormatted,
            })}
          </AlertDescription>
        </Alert>
      ) : summary.warningReached ? (
        <Alert role="status">
          <AlertTitle>{t("warningTitle")}</AlertTitle>
          <AlertDescription>
            {t("warningBody", {
              spent: spentFormatted,
              threshold: thresholdFormatted,
              budget: budgetFormatted,
            })}
          </AlertDescription>
        </Alert>
      ) : null}

      <section aria-labelledby="ai-cost-summary" className="space-y-3">
        <h2 id="ai-cost-summary" className="text-xl font-semibold">
          {t("summaryHeading")}
        </h2>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-md border p-4">
            <dt className="text-sm font-medium text-muted-foreground">
              {t("killSwitchLabel")}
            </dt>
            <dd className="mt-1 text-2xl font-semibold">
              {summary.aiEnabled
                ? t("killSwitchEnabled")
                : t("killSwitchDisabled")}
            </dd>
            <dd className="mt-1 text-xs text-muted-foreground">
              {t("killSwitchHelp")}
            </dd>
          </div>

          <div className="rounded-md border p-4">
            <dt className="text-sm font-medium text-muted-foreground">
              {t("spentLabel")}
            </dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">
              {t("euroAmount", { amount: spentFormatted })}
            </dd>
          </div>

          <div className="rounded-md border p-4">
            <dt className="text-sm font-medium text-muted-foreground">
              {t("budgetLabel")}
            </dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">
              {t("euroAmount", { amount: budgetFormatted })}
            </dd>
            <dd className="mt-1 text-xs text-muted-foreground">
              {summary.budgetMicroEur === 0
                ? t("budgetZeroHelp")
                : t("warningThresholdHelp", {
                    percent: format.number(warningPercent),
                    amount: thresholdFormatted,
                  })}
            </dd>
          </div>

          <div className="rounded-md border p-4">
            <dt className="text-sm font-medium text-muted-foreground">
              {t("cacheHitRateLabel")}
            </dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums">
              {cachePercent !== null
                ? t("cacheHitRateValue", {
                    percent: format.number(cachePercent),
                    hits: summary.cacheHitsCount,
                    total: summary.succeededRunsCount,
                  })
                : t("cacheHitRateEmpty")}
            </dd>
          </div>

          <div className="rounded-md border p-4 sm:col-span-2">
            <dt className="text-sm font-medium text-muted-foreground">
              {t("runsCountLabel")}
            </dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">
              {format.number(summary.runsCount)}
            </dd>
            <dd className="mt-1 text-xs text-muted-foreground">
              {t("runsBreakdown", {
                succeeded: summary.succeededRunsCount,
                failed: summary.failedRunsCount,
                disabled: summary.disabledRunsCount,
                budgetExceeded: summary.budgetExceededRunsCount,
              })}
            </dd>
          </div>
        </dl>
      </section>

      <div className="space-y-3">
        <h2 id="ai-cost-breakdown" className="text-xl font-semibold">
          {t("breakdownHeading")}
        </h2>
        {summary.byModelAndOperation.length > 0 ? (
          <section
            className="overflow-x-auto rounded-md border"
            aria-labelledby="ai-cost-breakdown"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users can scroll wide tables.
            tabIndex={0}
          >
            <table
              className="w-full border-collapse text-sm"
              aria-labelledby="ai-cost-breakdown"
            >
              <thead className="border-b bg-muted">
                <tr>
                  <th scope="col" className="p-3 text-start">
                    {t("colOperation")}
                  </th>
                  <th scope="col" className="p-3 text-start">
                    {t("colProvider")}
                  </th>
                  <th scope="col" className="p-3 text-start">
                    {t("colModel")}
                  </th>
                  <th scope="col" className="p-3 text-end">
                    {t("colRuns")}
                  </th>
                  <th scope="col" className="p-3 text-end">
                    {t("colCacheHits")}
                  </th>
                  <th scope="col" className="p-3 text-end">
                    {t("colInputTokens")}
                  </th>
                  <th scope="col" className="p-3 text-end">
                    {t("colOutputTokens")}
                  </th>
                  <th scope="col" className="p-3 text-end">
                    {t("colCost")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {summary.byModelAndOperation.map((row) => (
                  <tr key={`${row.operation}:${row.provider}:${row.model}`}>
                    <th scope="row" className="p-3 text-start font-medium">
                      {t("operation", { value: row.operation })}
                    </th>
                    <td className="p-3">{row.provider}</td>
                    <td className="p-3 font-data text-xs">{row.model}</td>
                    <td className="p-3 text-end tabular-nums">
                      {format.number(row.runsCount)}
                    </td>
                    <td className="p-3 text-end tabular-nums">
                      {format.number(row.cacheHitsCount)}
                    </td>
                    <td className="p-3 text-end tabular-nums">
                      {format.number(row.inputTokens)}
                    </td>
                    <td className="p-3 text-end tabular-nums">
                      {format.number(row.outputTokens)}
                    </td>
                    <td className="p-3 text-end tabular-nums">
                      {t("euroAmount", {
                        amount: formatMicroEurToEur(row.costMicroEur),
                      })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ) : (
          <p className="text-sm text-muted-foreground">{t("breakdownEmpty")}</p>
        )}
      </div>

      <div className="space-y-3">
        <h2 id="ai-cost-runs" className="text-xl font-semibold">
          {t("runsHeading")}
        </h2>
        {summary.recentRuns.length > 0 ? (
          <section
            className="overflow-x-auto rounded-md border"
            aria-labelledby="ai-cost-runs"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users can scroll wide tables.
            tabIndex={0}
          >
            <table
              className="w-full border-collapse text-sm"
              aria-labelledby="ai-cost-runs"
            >
              <thead className="border-b bg-muted">
                <tr>
                  <th scope="col" className="p-3 text-start">
                    {t("colDate")}
                  </th>
                  <th scope="col" className="p-3 text-start">
                    {t("colOperation")}
                  </th>
                  <th scope="col" className="p-3 text-start">
                    {t("colProvider")}
                  </th>
                  <th scope="col" className="p-3 text-start">
                    {t("colModel")}
                  </th>
                  <th scope="col" className="p-3 text-start">
                    {t("colStatus")}
                  </th>
                  <th scope="col" className="p-3 text-start">
                    {t("colCache")}
                  </th>
                  <th scope="col" className="p-3 text-end">
                    {t("colTokens")}
                  </th>
                  <th scope="col" className="p-3 text-end">
                    {t("colCost")}
                  </th>
                  <th scope="col" className="p-3 text-end">
                    {t("colDuration")}
                  </th>
                  <th scope="col" className="p-3 text-start">
                    {t("colHash")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {summary.recentRuns.map((run) => (
                  <tr key={run.id}>
                    <th scope="row" className="p-3 text-start font-normal">
                      <time dateTime={run.createdAt.toISOString()}>
                        {format.dateTime(run.createdAt, {
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
                      </time>
                    </th>
                    <td className="p-3">
                      {t("operation", { value: run.operation })}
                    </td>
                    <td className="p-3">{run.provider}</td>
                    <td className="p-3 font-data text-xs">{run.model}</td>
                    <td className="p-3">
                      {t("status", { value: run.status })}
                    </td>
                    <td className="p-3">
                      {run.cacheHit ? t("cacheHitYes") : t("cacheHitNo")}
                    </td>
                    <td className="p-3 text-end tabular-nums">
                      {t("tokensPair", {
                        input: run.inputTokens,
                        output: run.outputTokens,
                      })}
                    </td>
                    <td className="p-3 text-end tabular-nums">
                      {t("euroAmount", {
                        amount: formatMicroEurToEur(run.costMicroEur),
                      })}
                    </td>
                    <td className="p-3 text-end tabular-nums">
                      {t("durationMs", { ms: run.durationMs })}
                    </td>
                    <td className="p-3 font-data text-xs">
                      <code>{run.inputHash.slice(0, 12)}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ) : (
          <p className="text-sm text-muted-foreground">{t("runsEmpty")}</p>
        )}
      </div>
    </div>
  );
}
