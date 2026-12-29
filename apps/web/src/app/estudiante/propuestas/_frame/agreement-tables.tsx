import type { ProposalState } from "@ea/mobility";
import { getTranslations } from "next-intl/server";
import { formatAcademicYear, formatCredits } from "../../_home/hero";
import { Icon } from "../../_home/icons";
import { agreementTables, copiedTable } from "./agreement";
import { CopyTable } from "./copy-table";
import type { ProposalBalance } from "./frame";
import type { Paper, PaperCourse } from "./paper";
import { stateText } from "./state";

/** Tables A and B of the learning agreement, to copy into its form (M6-31). */
export async function AgreementTables({
  paper,
  academicYear,
  origin,
  destination,
  balance,
  state,
}: {
  paper: Paper;
  academicYear: string | null;
  balance: ProposalBalance;
  state: ProposalState;
  origin: string;
  destination: string;
}) {
  const t = await getTranslations("StudentAgreementTables");
  const tp = await getTranslations("StudentProposals");
  const tf = await getTranslations("StudentProposalFrame");
  const stands = stateText(
    await getTranslations("StudentProposalState"),
    state,
  );
  const stateLine = `${t("state")}: ${stands.name}. ${stands.why}`;
  const total = (side: "origin" | "destination") => {
    const value = balance.kind === "totales" ? balance[side] : null;
    return value
      ? `${formatCredits(value.value)} ${value.system}`
      : tf("creditsUnknown");
  };
  const { a, b, open } = agreementTables(paper);
  if (a.length === 0) return null;

  const header = [t("code"), t("course"), t("semester"), t("credits")];
  const cells = (c: PaperCourse) => [
    c.code,
    c.title,
    t("period", { value: c.period }),
    `${formatCredits(c.credits)} ${c.system}`,
  ];
  const openNotes = open.map((row) =>
    t("openRow", {
      origin: row.origin.map((c) => c.title).join(" + "),
      destination: row.destination.map((c) => c.title).join(" + "),
      status: row.outdated
        ? t("outdated")
        : tp("blockStatus", { value: row.status }),
    }),
  );
  const warnings = [
    ...(academicYear && paper.otherYears.length > 0
      ? [
          t("otherYears", {
            year: formatAcademicYear(academicYear),
            guides: paper.otherYears.map(formatAcademicYear).join(", "),
          }),
        ]
      : []),
  ];
  const tables = [
    {
      key: "a",
      title: t("titleA", { institution: destination }),
      courses: a,
      sum: total("destination"),
    },
    {
      key: "b",
      title: t("titleB", { institution: origin }),
      courses: b,
      sum: total("origin"),
    },
  ] as const;

  return (
    <details className="group/agreement rounded-lg border bg-surface">
      <summary className="flex min-h-16 cursor-pointer list-none items-center justify-between gap-4 rounded-lg px-5 py-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:px-7 [&::-webkit-details-marker]:hidden">
        <span className="flex flex-col">
          <span className="font-semibold">{t("label")}</span>
          <span className="text-sm text-pretty text-muted-foreground">
            {t("note")}
          </span>
        </span>
        <Icon
          name="chevron"
          size={18}
          className="shrink-0 text-muted-foreground transition-transform group-open/agreement:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div className="flex flex-col gap-8 border-t px-5 py-6 sm:px-7">
        <p className="text-sm text-pretty text-muted-foreground">
          <strong className="font-semibold text-foreground">
            {tp("unofficialMark")}
          </strong>
          {" · "}
          {t("decides")}
        </p>
        <p className="text-sm text-pretty">{stateLine}</p>
        {warnings.map((text) => (
          <p key={text} className="text-sm text-pretty">
            {text}
          </p>
        ))}
        {tables.map(({ key, title, courses, sum }) => {
          const copied = copiedTable({
            mark: `${tp("unofficialMark")} · ${t("decides")}`,
            title,
            header,
            rows: [...courses.map(cells), [t("total"), "", "", sum]],
            notes: [
              stateLine,
              ...warnings,
              ...(openNotes.length > 0
                ? [`${t("openTitle", { count: openNotes.length })}:`]
                : []),
              ...openNotes,
            ],
          });
          return (
            <section key={key} aria-labelledby={`acuerdo-${key}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                <h2
                  id={`acuerdo-${key}`}
                  className="font-semibold text-pretty wrap-anywhere"
                >
                  {title}
                </h2>
                <span className="text-sm text-muted-foreground">
                  <CopyTable
                    label={t("copy", { table: key.toUpperCase() })}
                    text={copied.text}
                    html={copied.html}
                  />
                </span>
              </div>
              <table
                aria-labelledby={`acuerdo-${key}`}
                className="mt-2 w-full border-collapse text-left"
              >
                <thead className="border-b text-sm text-muted-foreground max-sm:sr-only">
                  <tr>
                    {header.map((name, i) => (
                      <th
                        key={name}
                        scope="col"
                        className={`py-2 font-normal ${i === 3 ? "text-right" : "pr-4"}`}
                      >
                        {name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {courses.map((c) => {
                    const [code, name, period, credits] = cells(c);
                    return (
                      <tr
                        key={c.key}
                        className="border-b align-top max-sm:grid max-sm:grid-cols-[1fr_auto] max-sm:gap-x-4 max-sm:py-3"
                      >
                        <td className="text-sm wrap-anywhere text-muted-foreground max-sm:col-span-2 sm:w-[20%] sm:py-2.5 sm:pr-4">
                          {code}
                        </td>
                        <th
                          scope="row"
                          className="font-medium wrap-break-word max-sm:col-span-2 sm:py-2.5 sm:pr-4"
                        >
                          {name}
                        </th>
                        <td className="text-sm sm:w-[24%] sm:py-2.5 sm:pr-4">
                          <span className="text-muted-foreground sm:hidden">
                            {t("semester")}:{" "}
                          </span>
                          {period}
                        </td>
                        <td className="text-right text-sm whitespace-nowrap tabular-nums sm:py-2.5">
                          {credits}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="font-semibold max-sm:flex max-sm:justify-between max-sm:gap-4 max-sm:py-3">
                    <th
                      scope="row"
                      colSpan={3}
                      className="font-semibold sm:py-2.5"
                    >
                      {t("total")}
                    </th>
                    <td className="text-right text-sm tabular-nums sm:py-2.5">
                      {sum}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </section>
          );
        })}
        {openNotes.length > 0 ? (
          <section aria-labelledby="acuerdo-dudas">
            <h2 id="acuerdo-dudas" className="font-semibold">
              {t("openTitle", { count: openNotes.length })}
            </h2>
            <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-5 text-sm text-pretty">
              {open.map((row, i) => (
                <li key={row.id} className="wrap-break-word">
                  {openNotes[i]}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </details>
  );
}
