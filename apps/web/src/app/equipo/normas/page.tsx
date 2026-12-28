import { randomUUID } from "node:crypto";
import { listEntries, listRules, ruleTypes } from "@ea/institutions";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Button } from "../../../components/ui/button";
import { Label } from "../../../components/ui/label";
import { requireAccess } from "../../../lib/access";
import { formatCompactPlanValidity } from "../plan-validity";
import { RuleForm, type ScopeChoices } from "./rule-form";

const path = "/equipo/normas";
const scopeFields = [
  "institutionId",
  "centreId",
  "degreeId",
  "studyPlanId",
] as const;
const selectClass =
  "rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Rules");
  return { title: t("title") };
}

async function scopeChoices(): Promise<ScopeChoices> {
  const [institutions, centres, degrees, plans, t, shared] = await Promise.all([
    listEntries("institution"),
    listEntries("centre"),
    listEntries("degree"),
    listEntries("studyPlan"),
    getTranslations("Rules"),
    getTranslations("Institutions"),
  ]);
  const previousIds = new Set(plans.map(({ previousId }) => previousId));
  const degreeById = new Map(degrees.map((degree) => [degree.id, degree]));
  return {
    institutionId: institutions
      .map(({ id, name }) => ({ id, label: name ?? id }))
      .sort((a, b) => a.label.localeCompare(b.label, "es")),
    centreId: centres.map(({ id, name, institutionId }) => ({
      id,
      label: name ?? id,
      institutionId: institutionId ?? null,
    })),
    degreeId: degrees.map(({ id, name, institutionId, centreId }) => ({
      id,
      label: name ?? id,
      institutionId: institutionId ?? null,
      centreId: centreId ?? null,
    })),
    studyPlanId: plans.map(
      ({ id, code, degreeId, validFrom, validUntil, validAcademicYear }) => {
        const degree = degreeById.get(degreeId ?? "");
        const values = {
          code: code ?? id,
          degree: degree?.name ?? "",
          validity: formatCompactPlanValidity(
            { validFrom, validUntil, validAcademicYear },
            {
              academicYear: (academicYear) =>
                t("planValidityAcademicYear", { academicYear }),
              unknown: t("planValidityUnknown"),
            },
          ),
        };
        return {
          id,
          degreeId: degreeId ?? null,
          institutionId: degree?.institutionId ?? null,
          centreId: degree?.centreId ?? null,
          // A rule may still belong to an earlier version, clearly marked.
          label: previousIds.has(id)
            ? shared("planOption", {
                ...values,
                status: shared("previousVersion"),
              })
            : t("planLabel", values),
        };
      },
    ),
  };
}

export default async function RulesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAccess("team.rules.manage", path);
  const [query, rules, choices, t, shared, labels, scopeLabel, typeLabel] =
    await Promise.all([
      searchParams,
      listRules(),
      scopeChoices(),
      getTranslations("Rules"),
      getTranslations("Institutions"),
      getTranslations("InstitutionFields"),
      getTranslations("RuleScopes"),
      getTranslations("RuleTypes"),
    ]);
  const previousIds = new Set(rules.map(({ previousId }) => previousId));
  const record = rules.find(({ id }) => id === query.version);
  if (query.version !== undefined && (!record || previousIds.has(record.id)))
    notFound();
  const institutionFilter = choices.institutionId.find(
    ({ id }) => id === query.institucion,
  )?.id;
  const scopeFilter = scopeFields.find((field) => field === query.ambito);
  const visible = rules.filter((rule) => {
    const scope = rule.studyPlanId
      ? "studyPlanId"
      : rule.degreeId
        ? "degreeId"
        : rule.centreId
          ? "centreId"
          : "institutionId";
    return (
      (!institutionFilter || rule.institutionId === institutionFilter) &&
      (!scopeFilter || scope === scopeFilter)
    );
  });

  return (
    <div className="space-y-6">
      <Link href="/equipo" className="text-sm underline">
        {shared("backToTeam")}
      </Link>
      <h1 className="text-3xl font-bold">{t("title")}</h1>
      {record || query.crear === "1" ? (
        <RuleForm
          key={record?.id ?? "create"}
          record={record}
          newId={randomUUID()}
          choices={choices}
          types={ruleTypes}
        />
      ) : (
        <>
          <Button asChild>
            <Link href={`${path}?crear=1`}>{t("create")}</Link>
          </Button>
          {query.guardado === "1" && <p role="status">{t("saved")}</p>}
          <form
            action={path}
            method="get"
            className="flex flex-wrap items-end gap-3"
          >
            <div className="grid gap-2">
              <Label htmlFor="filter-institution">
                {labels("institutionId")}
              </Label>
              <select
                id="filter-institution"
                name="institucion"
                className={selectClass}
                defaultValue={institutionFilter ?? ""}
              >
                <option value="">{t("allInstitutions")}</option>
                {choices.institutionId.map(({ id, label }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="filter-scope">{t("scope")}</Label>
              <select
                id="filter-scope"
                name="ambito"
                className={selectClass}
                defaultValue={scopeFilter ?? ""}
              >
                <option value="">{t("allScopes")}</option>
                {scopeFields.map((field) => (
                  <option key={field} value={field}>
                    {scopeLabel(field)}
                  </option>
                ))}
              </select>
            </div>
            <Button type="submit" variant="outline">
              {t("filter")}
            </Button>
          </form>
          {visible.length === 0 ? (
            <p className="text-muted-foreground">{t("empty")}</p>
          ) : (
            <ul className="space-y-3">
              {visible.map((rule) => {
                const title = typeLabel(rule.type);
                return (
                  <li key={rule.id} className="space-y-3 rounded-lg border p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h2 className="text-lg font-semibold">{title}</h2>
                      {previousIds.has(rule.id) ? (
                        <span className="text-sm">
                          {shared("previousVersion")}
                        </span>
                      ) : (
                        <Link
                          className="text-sm underline"
                          href={`${path}?version=${rule.id}`}
                          aria-label={t("newVersionNamed", { name: title })}
                        >
                          {t("newVersion")}
                        </Link>
                      )}
                    </div>
                    <dl className="grid gap-x-4 gap-y-2 break-words text-sm sm:grid-cols-2">
                      {scopeFields
                        .filter((field) => rule[field] !== null)
                        .map((field) => (
                          <div key={field}>
                            <dt className="text-muted-foreground">
                              {scopeLabel(field)}
                            </dt>
                            <dd>
                              {
                                choices[field].find(
                                  ({ id }) => id === rule[field],
                                )?.label
                              }
                            </dd>
                          </div>
                        ))}
                      <div>
                        <dt className="text-muted-foreground">{t("status")}</dt>
                        <dd>{t(rule.status)}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">
                          {t("validity")}
                        </dt>
                        <dd>
                          {rule.validUntil
                            ? t("boundedValidity", {
                                from: rule.validFrom,
                                until: rule.validUntil,
                              })
                            : t("openValidity", { from: rule.validFrom })}
                        </dd>
                      </div>
                    </dl>
                    <blockquote className="whitespace-pre-wrap break-words border-s-2 ps-3 text-sm">
                      {rule.sourceQuote}
                    </blockquote>
                    <a
                      href={rule.sourceUrl}
                      className="inline-block py-1 text-sm underline"
                    >
                      {shared("openSource")}
                    </a>
                    <details className="space-y-2 text-sm">
                      <summary className="py-1">{t("parameters")}</summary>
                      <pre className="whitespace-pre-wrap break-words">
                        {JSON.stringify(rule.params, null, 2)}
                      </pre>
                    </details>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
