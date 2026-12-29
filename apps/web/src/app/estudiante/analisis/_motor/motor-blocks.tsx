import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AlternativeLine } from "../../_fit/alternative-line";
import { FitLine } from "../../_fit/fit-line";
import { AddToProposal } from "../../_home/add-to-proposal";
import { DestinationArt } from "../../_home/destination-art";
import { formatCredits as credits } from "../../_home/hero";
import { HomeInteractions } from "../../_home/home-interactions";
import { Icon } from "../../_home/icons";
import { VERDICT_TEXT, VerdictIcon } from "../../_home/status-icon";
import { languageNames } from "../../languages";
import { DETAIL_HEADING_ID, DetailFocus } from "./block-list-keys";
import {
  groupRules,
  type MotorBlocks,
  type MotorCitation,
  type MotorDetail,
  type MotorRule,
  type MotorSide,
  shownStatus,
} from "./blocks";
import { CitationThreads } from "./citation-threads";
import {
  joinCourses,
  type MotorDestination,
  MotorQuestion,
  StatusDot,
} from "./motor-header";
import { BlockTimeline } from "./motor-review";

/**
 * The answer of the Motor (M6-09, M6-25): what to take instead of the chosen
 * course, its two guides face to face with a thread to every literal quote,
 * and below them the rules that apply and what is still open.
 */

const KNOWN_REASONS = new Set([
  "no_applicable_sourced_rule",
  "condition_unknown",
  "missing_data",
  "exception_met",
  "credits_system_mismatch",
]);

const linkClass =
  "rounded-sm font-medium text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** A link on its own line: a full touch target on a phone. */
const lineLinkClass = `inline-flex min-h-11 items-center text-sm md:pointer-fine:min-h-6 ${linkClass}`;

async function ExternalLink({
  href,
  inline = false,
  children,
}: {
  href: string;
  /** Inside a sentence, not on its own line. */
  inline?: boolean;
  children: React.ReactNode;
}) {
  const t = await getTranslations("StudentHomeEvidence");
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={inline ? linkClass : lineLinkClass}
    >
      {children}
      <span className="sr-only"> {t("externalHint")}</span>
    </a>
  );
}

const sectionTitle = "font-display text-[17px] font-bold text-foreground";

/** What a guide says of a course; what it does not say, said as unknown. */
async function Datum({
  known,
  children,
}: {
  known: boolean;
  children: string;
}) {
  return (
    <span className="inline-flex min-h-8 items-center gap-2 text-sm">
      <span
        aria-hidden="true"
        data-swatch=""
        className={`size-2 shrink-0 rounded-full ${known ? "bg-status-recommended-bar" : "border-[1.5px] border-muted-foreground"}`}
      />
      <span className={known ? "" : "text-muted-foreground"}>{children}</span>
    </span>
  );
}

async function QuoteRow({
  citation,
  rationale,
  lang,
}: {
  citation: MotorCitation;
  rationale: string | null;
  lang: "origen" | "destino" | null;
}) {
  const t = await getTranslations("StudentMotorBlocks");
  return (
    <li
      data-thread-to={lang === "destino" ? citation.n : undefined}
      className="flex min-h-[46px] flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t px-3.5 py-2.5 sm:px-[22px]"
    >
      <span className="flex min-w-0 flex-[1_1_14rem] flex-col gap-0.5">
        <q className="leading-snug font-medium wrap-break-word text-foreground [quotes:'«'_'»']">
          {citation.quotedText}
        </q>
        {rationale ? (
          <span className="text-sm text-pretty wrap-break-word text-muted-foreground">
            {rationale}
          </span>
        ) : null}
      </span>
      {citation.href ? (
        <ExternalLink href={citation.href}>{t("sourceLink")}</ExternalLink>
      ) : null}
    </li>
  );
}

async function Guide({
  side,
  institution,
  rationales,
  told,
  read,
}: {
  side: MotorSide;
  institution: string;
  rationales: ReadonlyMap<number, string>;
  /** Courses whose semester and language are already said in the answer. */
  told: ReadonlySet<string>;
  /** Without a reading no guide is quoted, and the answer already says so. */
  read: boolean;
}) {
  const t = await getTranslations("StudentMotorBlocks");
  return (
    <figure className="relative m-0 flex min-w-0 flex-col rounded-md bg-surface pt-5 pb-2 shadow-[0_0_0_1px_var(--border),0_6px_22px_rgb(14_24_30/0.06)]">
      <figcaption
        data-thread-from={side.side === "origen" ? "" : undefined}
        className="flex flex-col gap-3 px-3.5 pb-3.5 sm:px-[22px]"
      >
        <span className="text-sm wrap-anywhere text-muted-foreground">
          {t("side", {
            side: side.side,
            institution: institution || side.institution,
          })}
        </span>
        {side.courses.map((course) => (
          <span
            key={course.editionId}
            className="-mt-3 flex flex-wrap items-baseline justify-between gap-x-3 not-first-of-type:mt-0"
          >
            <span className="min-w-0 font-display text-lg leading-snug font-semibold tracking-[-0.02em] wrap-break-word text-foreground md:text-xl">
              {course.title}
            </span>
            <span className="shrink-0 text-sm text-muted-foreground">
              {t("creditsAlone", {
                origin: credits(course.credits),
                system: course.system,
              })}
            </span>
          </span>
        ))}
      </figcaption>
      {side.citations.length > 0 ? (
        <ol className="flex flex-col">
          {side.citations.map((c) => (
            <QuoteRow
              key={c.n}
              citation={c}
              rationale={rationales.get(c.n) ?? null}
              lang={side.side}
            />
          ))}
        </ol>
      ) : !read ? null : (
        <p className="flex min-h-[46px] items-center border-t px-3.5 py-2.5 text-muted-foreground sm:px-[22px]">
          {t("noQuote")}
        </p>
      )}
      <ul className="mt-auto flex flex-col border-t px-3.5 pt-2 pb-1 sm:px-[22px]">
        {side.courses.map((course, i) => {
          const guide = side.guides[i];
          return (
            <li
              key={course.editionId}
              className="flex min-h-8 flex-wrap items-center gap-x-5"
            >
              {side.courses.length > 1 ? (
                <span className="basis-full pt-1 text-xs text-muted-foreground">
                  {course.title}
                </span>
              ) : null}
              {told.has(course.editionId) ? null : (
                <>
                  <Datum known={course.languages.length > 0}>
                    {course.languages.length
                      ? languageNames(course.languages)
                      : t("languageUnknown")}
                  </Datum>
                  <Datum known={course.period !== "desconocido"}>
                    {t("period", { value: course.period })}
                  </Datum>
                </>
              )}
              {guide?.href ? (
                <span className="sm:ml-auto">
                  <ExternalLink href={guide.href}>
                    {t("guide", { year: guide.year })}
                  </ExternalLink>
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </figure>
  );
}

const rationalesOf = ({
  reading,
}: Extract<MotorDetail, { kind: "bloque" }>): ReadonlyMap<number, string> =>
  new Map(
    reading.kind === "activa"
      ? reading.items.map((item) => [item.n, item.rationale])
      : [],
  );

/** The two guides, with what the reading says of every quote beside it. */
async function FaceToFace({
  detail,
  institutions,
}: {
  detail: Extract<MotorDetail, { kind: "bloque" }>;
  institutions: { origen: string; destino: string };
}) {
  const t = await getTranslations("StudentMotorBlocks");
  const { reading } = detail;
  const rationales = rationalesOf(detail);
  const told = new Set(detail.fits.map((f) => f.editionId));
  return (
    <section aria-label={t("guidesLabel")} className="flex flex-col gap-3">
      <div className="@container -mx-4 bg-background p-3.5 sm:mx-0 sm:rounded-xl sm:px-7 sm:py-[26px]">
        <div className="relative grid items-stretch gap-3.5 @3xl:grid-cols-2 @3xl:gap-[clamp(70px,15cqi,190px)]">
          {detail.sides.map((side) => (
            <Guide
              key={side.side}
              side={side}
              institution={institutions[side.side]}
              rationales={rationales}
              told={told}
              read={reading.kind === "activa"}
            />
          ))}
          <CitationThreads />
        </div>
      </div>
      {reading.kind === "activa" ? (
        <p className="text-sm text-pretty text-muted-foreground">
          {t(reading.items.length > 0 ? "readingKind" : "readingNone")}
        </p>
      ) : null}
    </section>
  );
}

const typeList = new Intl.ListFormat("es", { type: "conjunction" });

/** Rules as rows: the verdict in view, its quote and source one tap away. */
export async function RuleList({ rules }: { rules: MotorRule[] }) {
  const t = await getTranslations("StudentMotorBlocks");
  const te = await getTranslations("StudentHomeEvidence");
  return (
    <ul className="flex flex-col">
      {groupRules(rules).map((r, i) => {
        const head = (
          <>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-semibold">
                {typeList.format(
                  r.types.map((value, at) => {
                    const name = te("ruleType", { value });
                    return at === 0 ? name : name.toLowerCase();
                  }),
                )}
              </span>
              <span className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
                <span
                  className={`inline-flex items-center gap-1.5 font-medium ${VERDICT_TEXT[r.verdict]}`}
                >
                  <VerdictIcon verdict={r.verdict} />
                  {te("ruleVerdict", { value: r.verdict })}
                </span>
                {r.reason && KNOWN_REASONS.has(r.reason) ? (
                  <span className="text-pretty">
                    {te("ruleReason", { value: r.reason })}
                  </span>
                ) : null}
              </span>
            </span>
          </>
        );
        const row = "flex min-h-16 items-center gap-3 py-2.5";
        return (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: verdicts have no id and keep their order
            key={`${r.types[0]}:${i}`}
            className="border-b last:border-b-0"
          >
            {r.quote || r.href ? (
              <details className="group/rule">
                <summary
                  className={`${row} cursor-pointer list-none rounded-sm hover:bg-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden`}
                >
                  {head}
                  <Icon
                    name="chevron"
                    size={18}
                    className="shrink-0 text-muted-foreground transition-transform group-open/rule:rotate-180 motion-reduce:transition-none"
                  />
                </summary>
                <div className="flex flex-col gap-1 pb-3 text-sm">
                  {r.quote ? (
                    <span className="wrap-break-word text-ink-quote">
                      {t("quote", { text: r.quote })}
                    </span>
                  ) : null}
                  {r.href ? (
                    <span>
                      <ExternalLink href={r.href}>
                        {te("ruleSourceLink")}
                      </ExternalLink>
                    </span>
                  ) : null}
                </div>
              </details>
            ) : (
              <div className={row}>{head}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Open doubts, each with its source when it has one. */
export async function DoubtList({
  doubts,
}: {
  doubts: { key: string; message: string; href: string | null }[];
}) {
  const t = await getTranslations("StudentMotorBlocks");
  return (
    <ul className="flex flex-col divide-y">
      {doubts.map((d) => (
        <li
          key={d.key}
          className="py-3 text-sm text-pretty wrap-break-word first:pt-0 last:pb-0"
        >
          {d.message}{" "}
          {d.href ? (
            <ExternalLink href={d.href} inline>
              {t("sourceLink")}
            </ExternalLink>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * The status and «A revisar» come before the heading that takes the focus, so
 * the heading is described by them and a screen reader does not skip them.
 */
const DETAIL_STATUS_ID = "detalle-estado";

async function Answer({
  detail,
  alternative,
}: {
  detail: MotorDetail;
  alternative: MotorAlternative | null;
}) {
  const t = await getTranslations("StudentMotorBlocks");
  const block = detail.kind === "bloque" ? detail : null;
  const v = block?.verdict;
  const status = shownStatus(detail);
  return (
    <div className="flex min-w-0 flex-[1_1_420px] flex-col">
      <p
        id={DETAIL_STATUS_ID}
        className="flex flex-wrap items-center gap-x-2 text-body font-medium text-foreground"
      >
        <StatusDot status={status} className="size-3" />
        {t("status", { value: status })}
        {block?.review ? (
          <span className="text-status-needs-review">· {t("review")}</span>
        ) : null}
      </p>
      <h2
        id={DETAIL_HEADING_ID}
        tabIndex={-1}
        aria-describedby={DETAIL_STATUS_ID}
        className="mt-2 scroll-mt-20 rounded-sm font-display text-[25px] leading-[1.15] font-semibold tracking-[-0.035em] text-balance wrap-break-word text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring md:text-[34px]"
      >
        {detail.kind === "bloque" ? (
          <>
            <span className="sr-only">
              {joinCourses(detail.origin)} {t("versus")}{" "}
            </span>
            {joinCourses(detail.destination)}
          </>
        ) : (
          t("noBlockTitle", {
            course: detail.course,
            destination: detail.destination,
          })
        )}
      </h2>
      <p className="mt-1.5 max-w-[62ch] text-[17px] leading-[1.5] text-pretty text-muted-foreground">
        {detail.kind === "sin_bloque"
          ? t("noBlockBody", {
              result: detail.result,
              unread: String(detail.unread),
              destination: detail.destination,
            })
          : v
            ? v.kind === "sin_evaluar_ia"
              ? t("readingOff")
              : t(`verdict_${v.kind}`, {
                  checks: "checks" in v ? v.checks : 0,
                  warnings: "warnings" in v ? v.warnings : 0,
                })
            : null}
      </p>
      {block?.cannotAdd ? (
        <p className="mt-1.5 max-w-[62ch] text-sm text-pretty text-muted-foreground">
          {t(`cannotAdd_${block.cannotAdd}`)}
        </p>
      ) : null}
      {block && block.fits.length > 0 ? (
        <div className="mt-2 flex max-w-[100ch] flex-col">
          {block.fits.map(({ editionId, title, fit }) => (
            <div key={editionId}>
              {block.fits.length > 1 ? (
                <p className="text-sm font-semibold wrap-break-word">{title}</p>
              ) : null}
              <FitLine fit={fit} course={title} />
            </div>
          ))}
          {alternative ? (
            <AlternativeLine
              found={alternative.found}
              link={
                alternative.href ? (
                  <Link href={alternative.href} className={linkClass}>
                    {alternative.label}
                  </Link>
                ) : null
              }
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Other destinations whose current analysis recommends something for it. */
async function Elsewhere({
  course,
  destinations,
}: {
  course: string;
  destinations: MotorElsewhere[];
}) {
  const t = await getTranslations("StudentMotorBlocks");
  return (
    <section aria-labelledby="otros-destinos" className="flex flex-col gap-3">
      <h2 id="otros-destinos" className={sectionTitle}>
        {t("elsewhere", { course })}
      </h2>
      <ul className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {destinations.map((d) => (
          <li key={d.id}>
            <Link
              href={d.href}
              className="group/city flex flex-col rounded-md leading-[1.4] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
            >
              <span className="mb-2.5 block aspect-4/3 overflow-hidden rounded-md">
                <DestinationArt name={d.name} />
              </span>
              <span className="font-semibold wrap-break-word text-foreground underline-offset-[3px] group-hover/city:underline">
                {d.name}
              </span>
              <span className="text-sm wrap-break-word text-muted-foreground">
                {joinCourses(d.titles)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Another course for the block in view, when its suggestion clashes. */
export type MotorAlternative = {
  found: Parameters<typeof AlternativeLine>[0]["found"];
  /** To join it by hand. */
  href: string | null;
  label: string;
};

export type MotorElsewhere = {
  id: string;
  name: string;
  href: string;
  titles: string[];
};

export async function MotorBlocksView({
  view,
  origin,
  destination,
  headline,
  destinations,
  elsewhere,
  alternative,
  notice,
}: {
  view: MotorBlocks;
  origin: string;
  destination: string;
  headline: Parameters<typeof MotorQuestion>[0]["headline"];
  destinations: MotorDestination[];
  elsewhere: MotorElsewhere[];
  /** Null when nothing clashes: it is not looked for. */
  alternative: MotorAlternative | null;
  /** What changed since the analysis, between the question and its answer. */
  notice?: React.ReactNode;
}) {
  const t = await getTranslations("StudentMotorBlocks");
  const te = await getTranslations("StudentHomeEvidence");
  const d = view.detail;
  const block = d?.kind === "bloque" ? d : null;
  const courses = !d ? [] : d.kind === "bloque" ? d.origin : [d.course];
  const selection = view.rows.find((r) => r.selected)?.key ?? "";
  return (
    <HomeInteractions className="flex flex-col gap-[26px]">
      <MotorQuestion
        headline={headline}
        blocks={view}
        courses={courses}
        destinations={destinations}
      />
      {notice}
      <DetailFocus selection={selection} />
      {d ? (
        <section
          key={selection}
          aria-labelledby={DETAIL_HEADING_ID}
          className="home-evidence flex flex-col gap-[26px]"
        >
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-5">
            <Answer detail={d} alternative={alternative} />
            <div className="flex flex-wrap items-end gap-2">
              {block ? (
                <AddToProposal
                  main
                  add={block.add}
                  inProposal={block.inProposal}
                  draftHref={block.draftHref}
                  destination={destination}
                  blockIndex={block.index}
                  originTitles={block.origin}
                >
                  <DataLink label={t("dataLink")} />
                </AddToProposal>
              ) : (
                <DataLink label={t("dataLink")} />
              )}
            </div>
          </div>

          {block ? (
            <>
              <FaceToFace
                detail={block}
                institutions={{ origen: origin, destino: destination }}
              />
              {block.otherCitations.length > 0 ? (
                <div className="flex flex-col gap-2">
                  <h3 className={sectionTitle}>{t("otherCitations")}</h3>
                  <ol className="rounded-md border border-t-0">
                    {block.otherCitations.map((c) => (
                      <QuoteRow
                        key={c.n}
                        citation={c}
                        rationale={rationalesOf(block).get(c.n) ?? null}
                        lang={null}
                      />
                    ))}
                  </ol>
                </div>
              ) : null}
              <div className="mt-2 grid gap-x-12 gap-y-7 lg:grid-cols-2">
                <section
                  aria-labelledby="normas"
                  className="flex min-w-0 flex-col gap-2"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <h3 id="normas" className={sectionTitle}>
                      {t("rulesLayer")}
                    </h3>
                    <span className="text-sm text-muted-foreground">
                      {t("rulesKind")}
                    </span>
                  </div>
                  {block.rules.length > 0 ? (
                    <RuleList rules={block.rules} />
                  ) : (
                    <p className="text-sm">{te("noRules")}</p>
                  )}
                </section>
                <div className="flex min-w-0 flex-col gap-7">
                  <section
                    aria-labelledby="dudas"
                    className="flex flex-col gap-2"
                  >
                    <h3 id="dudas" className={sectionTitle}>
                      {te("doubtsTitle")}
                    </h3>
                    {block.missing ? (
                      <p className="text-sm text-pretty text-muted-foreground">
                        {t("missing", { value: block.missing })}
                      </p>
                    ) : null}
                    {block.doubts.length > 0 ? (
                      <DoubtList doubts={block.doubts} />
                    ) : block.missing ? null : (
                      <p className="py-2.5 text-muted-foreground">
                        {t("noDoubts")}
                      </p>
                    )}
                  </section>
                  <BlockTimeline
                    entries={block.timeline}
                    destination={destination}
                  />
                </div>
              </div>
            </>
          ) : null}
          {elsewhere.length > 0 ? (
            <Elsewhere course={joinCourses(courses)} destinations={elsewhere} />
          ) : null}
        </section>
      ) : (
        <p className="text-muted-foreground">{t("empty")}</p>
      )}
    </HomeInteractions>
  );
}

/** To the sources of the result, at the foot of the page. */
function DataLink({ label }: { label: string }) {
  return (
    <a
      href="#datos"
      className="inline-flex min-h-11 items-center rounded-md border border-border-strong bg-surface px-3.5 text-sm font-semibold text-foreground transition-colors hover:bg-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:pointer-fine:min-h-9"
    >
      {label}
    </a>
  );
}
