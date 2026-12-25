import { listReviewCoverage } from "@ea/catalog";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireAccess } from "../../../lib/access";
import { formatCompactPlanValidity } from "../plan-validity";

const metrics = [
  "expected",
  "downloaded",
  "inReview",
  "rejected",
  "published",
] as const;
type CoverageRow = { id: string; label: string } & Record<
  (typeof metrics)[number],
  number
>;

export async function generateMetadata() {
  const t = await getTranslations("ReviewCoverage");
  return { title: t("title") };
}

async function CoverageTable({
  rows,
  scope,
}: {
  rows: CoverageRow[];
  scope: "institutions" | "plans";
}) {
  const [t, format] = await Promise.all([
    getTranslations("ReviewCoverage"),
    getFormatter(),
  ]);
  return (
    <div className="space-y-3">
      <h2 id={scope} className="text-xl font-semibold">
        {t(scope)}
      </h2>
      <p className="text-sm text-muted-foreground">
        {t(scope === "plans" ? "planMethod" : "institutionMethod")}
      </p>
      {rows.length ? (
        <section
          className="overflow-x-auto rounded-md border"
          aria-labelledby={scope}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users can scroll wide tables.
          tabIndex={0}
        >
          <table
            className="w-full border-collapse text-sm"
            aria-labelledby={scope}
          >
            <thead className="border-b bg-muted">
              <tr>
                <th scope="col" className="p-3 text-start">
                  {t(scope === "plans" ? "plan" : "institution")}
                </th>
                {metrics.map((metric) => (
                  <th key={metric} scope="col" className="p-3 text-end">
                    {t(metric)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((row) => (
                <tr key={row.id}>
                  <th scope="row" className="p-3 text-start font-medium">
                    {row.label}
                  </th>
                  {metrics.map((metric) => (
                    <td key={metric} className="p-3 text-end tabular-nums">
                      {format.number(row[metric])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : (
        <p>{t("empty")}</p>
      )}
    </div>
  );
}

export default async function CoveragePage() {
  await requireAccess("team.sources.read", "/equipo/cobertura");
  const [{ institutions, plans }, t, common] = await Promise.all([
    listReviewCoverage(),
    getTranslations("ReviewCoverage"),
    getTranslations("ReviewCommon"),
  ]);
  const names = new Map(institutions.map(({ id, name }) => [id, name]));

  return (
    <div className="space-y-6">
      <Link href="/equipo" className="text-sm underline">
        {common("backToTeam")}
      </Link>
      <h1 className="text-3xl font-bold">{t("title")}</h1>
      <CoverageTable
        scope="institutions"
        rows={institutions.map((item) => ({ ...item, label: item.name }))}
      />
      <CoverageTable
        scope="plans"
        rows={plans.map((item) => ({
          ...item,
          label: t("planRow", {
            institution:
              names.get(item.institutionId) ?? common("unknownInstitution"),
            degree: item.degreeName,
            code: item.code,
            validity: formatCompactPlanValidity(item, {
              academicYear: (academicYear) =>
                t("planValidityAcademicYear", { academicYear }),
              unknown: common("unknown"),
            }),
          }),
        }))}
      />
    </div>
  );
}
