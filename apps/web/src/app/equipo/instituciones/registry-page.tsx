import { randomUUID } from "node:crypto";
import { type EntryKind, entryRevision, listEntries } from "@ea/institutions";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Button } from "../../../components/ui/button";
import { formatCompactPlanValidity } from "../plan-validity";
import { EntryForm } from "./entry-form";
import { type EntryOptions, entryKinds, fields, sectionPath } from "./sections";

export type SearchParams = Record<string, string | string[] | undefined>;

async function loadOptions(kind: EntryKind): Promise<EntryOptions> {
  const t = await getTranslations("Institutions");
  if (kind === "institution") return {};

  const institutions = await listEntries("institution");
  const institutionNames = new Map(
    institutions.map(({ id, name }) => [id, name]),
  );
  const options: EntryOptions = {
    institution: institutions.map(({ id, name }) => ({
      id,
      label: name ?? id,
    })),
  };

  if (kind === "degree") {
    options.centre = (await listEntries("centre")).map(
      ({ id, name, institutionId }) => ({
        id,
        institutionId,
        label: name ?? id,
      }),
    );
  }

  if (kind === "studyPlan" || kind === "planCohort") {
    options.degree = (await listEntries("degree")).map(
      ({ id, name, institutionId }) => ({
        id,
        label: t("relatedLabel", {
          name: name ?? id,
          parent: institutionNames.get(institutionId ?? "") ?? "",
        }),
      }),
    );
  }

  if (kind === "planCohort") {
    const degreeNames = new Map(
      options.degree?.map(({ id, label }) => [id, label]),
    );
    const plans = await listEntries("studyPlan");
    const previousIds = new Set(plans.map(({ previousId }) => previousId));
    options.studyPlan = plans.map(
      ({ id, code, degreeId, validFrom, validUntil, validAcademicYear }) => ({
        id,
        degreeId,
        label: t("planOption", {
          code: code ?? id,
          degree: degreeNames.get(degreeId ?? "") ?? "",
          validity: formatCompactPlanValidity(
            { validFrom, validUntil, validAcademicYear },
            {
              academicYear: (academicYear) =>
                t("planValidityAcademicYear", { academicYear }),
              unknown: t("planValidityUnknown"),
            },
          ),
          status: t(previousIds.has(id) ? "previousVersion" : "latestVersion"),
        }),
      }),
    );
  }

  for (const choices of Object.values(options)) {
    choices.sort((a, b) => a.label.localeCompare(b.label, "es"));
  }
  return options;
}

export async function RegistryPage({
  kind,
  query,
}: {
  kind: EntryKind;
  query: SearchParams;
}) {
  const t = await getTranslations("Institutions");
  const section = await getTranslations("InstitutionSections");
  const fieldLabel = await getTranslations("InstitutionFields");
  const [records, options] = await Promise.all([
    listEntries(kind),
    loadOptions(kind),
  ]);
  const path = sectionPath(kind);
  const previousIds = new Set(records.map(({ previousId }) => previousId));
  const record = records.find(({ id }) => query.editar === id);
  if (query.editar !== undefined && (!record || previousIds.has(record.id)))
    notFound();

  const displayKey = {
    institution: "name",
    centre: "name",
    degree: "name",
    studyPlan: "code",
    planCohort: "academicYear",
    vocabularyTerm: "label",
  } as const;
  const key = displayKey[kind];
  records.sort((a, b) => (a[key] ?? "").localeCompare(b[key] ?? "", "es"));

  return (
    <div className="space-y-6">
      <Link href="/equipo" className="text-sm underline">
        {t("backToTeam")}
      </Link>
      <h1 className="text-3xl font-bold">{section(kind)}</h1>
      <nav aria-label={t("navigation")} className="flex flex-wrap gap-2">
        {entryKinds.map((entryKind) => (
          <Button
            key={entryKind}
            asChild
            variant={entryKind === kind ? "secondary" : "outline"}
          >
            <Link
              href={sectionPath(entryKind)}
              aria-current={entryKind === kind ? "page" : undefined}
            >
              {section(entryKind)}
            </Link>
          </Button>
        ))}
      </nav>
      {record || query.crear === "1" ? (
        <EntryForm
          key={record?.id ?? kind}
          kind={kind}
          record={record}
          revision={
            record && kind !== "studyPlan" ? entryRevision(record) : undefined
          }
          newId={record ? undefined : randomUUID()}
          options={options}
        />
      ) : (
        <>
          <Button asChild>
            <Link href={`${path}?crear=1`}>{t("create")}</Link>
          </Button>
          {query.guardado === "1" && <p role="status">{t("saved")}</p>}
          {records.length === 0 ? (
            <p className="text-muted-foreground">{t("empty")}</p>
          ) : (
            <ul className="space-y-3">
              {records.map((item) => {
                const previous = previousIds.has(item.id);
                return (
                  <li key={item.id} className="space-y-3 rounded-lg border p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h2 className="min-w-0 break-words text-lg font-semibold">
                        {item[key]}
                      </h2>
                      {previous ? (
                        <span className="text-sm text-muted-foreground">
                          {t("previousVersion")}
                        </span>
                      ) : (
                        <Link
                          className="text-sm underline"
                          href={`${path}?editar=${item.id}`}
                          aria-label={t("editNamed", { name: item[key] ?? "" })}
                        >
                          {t("edit")}
                        </Link>
                      )}
                    </div>
                    <dl className="grid gap-x-4 gap-y-2 break-words text-sm sm:grid-cols-2">
                      {fields[kind]
                        .filter(({ name }) => name !== key && item[name])
                        .map(({ name, relation }) => (
                          <div key={name} className="min-w-0">
                            <dt className="text-muted-foreground">
                              {fieldLabel(name)}
                            </dt>
                            <dd>
                              {relation
                                ? options[relation]?.find(
                                    ({ id }) => id === item[name],
                                  )?.label
                                : item[name]}
                            </dd>
                          </div>
                        ))}
                    </dl>
                    <blockquote className="whitespace-pre-wrap break-words border-s-2 ps-3 text-sm">
                      {item.sourceQuote}
                    </blockquote>
                    <a
                      href={item.sourceUrl ?? undefined}
                      className="text-sm underline"
                    >
                      {t("openSource")}
                    </a>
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
