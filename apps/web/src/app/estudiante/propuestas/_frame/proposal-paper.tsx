import type { MobilityPeriod } from "@ea/mobility";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { formatAcademicYear, formatCredits } from "../../_home/hero";
import { joinCourses, StatusDot } from "../../analisis/_motor/motor-header";
import { CopyTable } from "./copy-table";
import type { ProposalFrame } from "./frame";
import type { Paper, PaperCourse } from "./paper";
import type { CreditTotal } from "./state";

const day = new Intl.DateTimeFormat("es-ES", {
  timeZone: "Europe/Madrid",
  day: "numeric",
  month: "long",
  year: "numeric",
});

const guideLink =
  "rounded-sm underline decoration-border-strong underline-offset-4 hover:text-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** The heading of the column where the columns are stacked. */
function PhoneLabel({ children }: { children: string }) {
  return (
    <span
      aria-hidden="true"
      className="block text-xs text-muted-foreground sm:hidden"
    >
      {children}
    </span>
  );
}

/**
 * The proposal as the sheet the student takes to coordination (M6-25): what
 * the stored draft says, its sources and its open questions. «NO OFICIAL» is
 * always on it and it carries no personal name.
 */
export async function ProposalPaper({
  frame,
  paper,
  period,
  origin,
  destination,
  degree,
  erasmusCode,
  doubts,
  planHref,
}: {
  frame: ProposalFrame;
  paper: Paper;
  period: MobilityPeriod;
  origin: string;
  destination: string;
  degree: string | null;
  erasmusCode: string | null;
  /** Open questions of the draft, as the PDF will list them. */
  doubts: { id: string; text: string }[];
  planHref: string;
}) {
  const t = await getTranslations("StudentProposalPaper");
  const tf = await getTranslations("StudentProposalFrame");
  const tp = await getTranslations("StudentProposals");
  const newTab = <span className="sr-only"> {t("newTab")}</span>;
  const balance = frame.balance;
  const total = (value: CreditTotal | null) =>
    value
      ? `${formatCredits(value.value)} ${value.system}`
      : tf("creditsUnknown");
  const facts: [string, string][] = [
    ...(degree ? [[t("degree"), degree] as [string, string]] : []),
    [
      t("credits"),
      balance.kind === "vacio"
        ? tf("balanceEmpty")
        : tf("creditsTotal", {
            destination: total(balance.destination),
            origin: total(balance.origin),
          }),
    ],
    ...(erasmusCode
      ? [[t("erasmusCode"), erasmusCode] as [string, string]]
      : []),
    [
      t("year"),
      frame.academicYear
        ? formatAcademicYear(frame.academicYear)
        : t("unknown"),
    ],
    [t("periodLabel"), tf("period", { value: period })],
  ];
  const amount = (c: PaperCourse) => `${formatCredits(c.credits)} ${c.system}`;
  const text = [
    `${tp("unofficialMark")} · ${tp("unofficialNote")}`,
    `${frame.title} · ${destination}`,
    "",
    [
      t("originColumn"),
      t("destinationColumn"),
      t("creditsColumn"),
      t("status"),
    ].join("\t"),
    ...paper.rows.map((r) =>
      [
        r.origin.map((c) => `${c.title} (${amount(c)})`).join(" + "),
        r.destination.map((c) => c.title).join(" + "),
        r.destination.map(amount).join(" + "),
        r.outdated
          ? `${t("outdated")}. ${t("outdatedNote", { status: tp("blockStatus", { value: r.status }) })}`
          : tp("blockStatus", { value: r.status }),
      ].join("\t"),
    ),
  ].join("\n");

  return (
    <div className="flex flex-col gap-3.5">
      <article
        aria-label={t("label")}
        className="@container/paper rounded-[4px] bg-surface px-5 py-7 shadow-[0_0_0_1px_var(--border),0_12px_40px_rgb(14_24_30/0.08)] sm:px-7 md:px-[52px] md:pt-11 md:pb-12"
      >
        <header className="border-b pb-7">
          <p className="flex items-baseline justify-between gap-x-6 text-sm text-muted-foreground">
            <span>
              {t("kicker", {
                kind: frame.state.kind,
                number: frame.lastVersion?.number ?? 0,
              })}
            </span>
            <span className="shrink-0 font-semibold text-foreground">
              {tp("unofficialMark")}
            </span>
          </p>
          <h1 className="mt-1 font-display text-[25px] leading-[1.14] font-semibold tracking-[-0.035em] text-pretty wrap-anywhere text-foreground md:text-[31px]">
            {frame.title}
          </h1>
          <p className="mt-1.5 text-muted-foreground">{destination}</p>
        </header>

        <dl
          className={`grid grid-cols-2 gap-x-6 gap-y-5 py-7 wrap-break-word ${facts.length === 4 ? "@xl/paper:grid-cols-4" : "@xl/paper:grid-cols-3"}`}
        >
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="font-medium wrap-break-word">{value}</dd>
            </div>
          ))}
        </dl>

        {paper.rows.length === 0 ? (
          <p className="border-y py-6 text-pretty text-muted-foreground">
            {t("empty")}{" "}
            <Link href={planHref} className={guideLink}>
              {t("emptyLink")}
            </Link>
          </p>
        ) : (
          <table className="w-full border-collapse text-left">
            <caption className="sr-only">{t("caption")}</caption>
            <thead className="border-b text-sm text-muted-foreground max-sm:sr-only">
              <tr>
                <th scope="col" className="py-2.5 pr-4 font-normal">
                  {t("originColumnOf", { institution: origin })}
                </th>
                <th scope="col" className="py-2.5 pr-4 font-normal">
                  {t("destinationColumnOf", { institution: destination })}
                </th>
                <th scope="col" className="py-2.5 pr-6 text-right font-normal">
                  {t("creditsColumn")}
                </th>
                <th scope="col" className="py-2.5 font-normal">
                  {t("status")}
                </th>
              </tr>
            </thead>
            <tbody>
              {paper.rows.map((row) => (
                <tr
                  key={row.id}
                  id={`linea-${row.id}`}
                  className="scroll-mt-24 border-b align-top max-sm:grid max-sm:grid-cols-[1fr_auto] max-sm:gap-x-4 max-sm:gap-y-2 max-sm:py-3.5"
                >
                  <th
                    scope="row"
                    className="font-normal max-sm:col-span-2 sm:w-[36%] sm:py-3 sm:pr-4"
                  >
                    <PhoneLabel>{t("originColumn")}</PhoneLabel>
                    {row.origin.map((c) => (
                      <span key={c.key} className="block pb-2 last:pb-0">
                        <span className="block font-semibold wrap-break-word max-sm:font-normal">
                          {c.title}
                        </span>
                        <span className="block text-sm text-muted-foreground max-sm:hidden">
                          {amount(c)}
                        </span>
                      </span>
                    ))}
                  </th>
                  <td className="sm:py-3 sm:pr-4">
                    <PhoneLabel>{t("destinationColumn")}</PhoneLabel>
                    {row.destination.map((c) => (
                      <span
                        key={c.key}
                        className="block wrap-break-word max-sm:font-semibold"
                      >
                        {c.href ? (
                          <a
                            href={c.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={guideLink}
                          >
                            {c.title}
                            {newTab}
                          </a>
                        ) : (
                          c.title
                        )}
                      </span>
                    ))}
                  </td>
                  <td className="self-end text-right whitespace-nowrap tabular-nums sm:py-3 sm:pr-6">
                    {row.destination.map((c) => (
                      <span key={c.key} className="block">
                        {amount(c)}
                      </span>
                    ))}
                  </td>
                  <td className="text-sm max-sm:col-span-2 max-sm:pt-0.5 sm:py-3">
                    <span className="inline-flex items-center gap-2 whitespace-nowrap">
                      <StatusDot
                        status={row.outdated ? "sin_evaluar" : row.status}
                      />
                      {row.outdated
                        ? t("outdated")
                        : tp("blockStatus", { value: row.status })}
                    </span>
                    {row.outdated ? (
                      <span className="block text-pretty text-muted-foreground">
                        {t("outdatedNote", {
                          status: tp("blockStatus", { value: row.status }),
                        })}
                      </span>
                    ) : null}
                    {row.byHand ? (
                      <span className="block text-muted-foreground">
                        {t("byHand")}
                      </span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {paper.rows.length > 0 ? (
          <section aria-labelledby="de-donde-sale" className="mt-8">
            <h2 id="de-donde-sale" className="text-base font-semibold">
              {t("sources")}
            </h2>
            <div className="mt-1.5 flex flex-col gap-2 text-pretty text-muted-foreground">
              {paper.sources.map((s) => {
                const from = s.read ? day.format(new Date(s.read.from)) : null;
                const to = s.read ? day.format(new Date(s.read.to)) : null;
                return (
                  <p key={`${s.side}:${s.year}:${s.read !== null}`}>
                    {t("sourceLine", {
                      institution: s.side === "origen" ? origin : destination,
                      year: formatAcademicYear(s.year),
                      read:
                        from === null ? "no" : from === to ? "uno" : "varios",
                      from: from ?? "",
                      to: to ?? "",
                    })}{" "}
                    {s.guides.map((g, i) => (
                      <span key={g.href + g.title}>
                        {i > 0 ? ", " : ""}
                        <a
                          href={g.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={guideLink}
                        >
                          {g.title}
                          {newTab}
                        </a>
                      </span>
                    ))}
                    .
                  </p>
                );
              })}
              {paper.unsourced.length > 0 ? (
                <p>
                  {t("unsourced", { courses: joinCourses(paper.unsourced) })}
                </p>
              ) : null}
              {paper.otherYears.length > 0 && frame.academicYear ? (
                <p className="flex gap-3 text-foreground">
                  <span
                    aria-hidden="true"
                    className="mt-2 size-2 shrink-0 rotate-45 bg-status-conditional-bar"
                  />
                  {t("otherYears", {
                    year: formatAcademicYear(frame.academicYear),
                    guides: joinCourses(
                      paper.otherYears.map(formatAcademicYear),
                    ),
                  })}
                </p>
              ) : null}
            </div>
          </section>
        ) : null}

        {doubts.length > 0 ? (
          <section aria-labelledby="dudas-hoja" className="mt-8">
            <h2 id="dudas-hoja" className="text-base font-semibold">
              {t("doubts")}
            </h2>
            <ul className="mt-1.5 flex list-disc flex-col gap-1 pl-5 text-pretty marker:text-muted-foreground">
              {doubts.map((d) => (
                <li key={d.id} className="wrap-break-word">
                  {d.text}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </article>
      {paper.rows.length > 0 ? (
        <p className="text-sm text-pretty text-muted-foreground">
          {t("builtFrom")}{" "}
          <Link href={planHref} className={guideLink}>
            {t("openPlan")}
          </Link>
          {" · "}
          <CopyTable text={text} />
        </p>
      ) : null}
    </div>
  );
}
