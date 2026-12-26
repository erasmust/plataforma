import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { formatBalanceCredits } from "./destinations";
import { HomeEvidence } from "./home-evidence";
import { type CellView, type MatrixView, matrixView } from "./matrix";
import { MatrixGrid } from "./matrix-keyboard";
import {
  ProposalMark,
  STATUS_CELL,
  STATUS_TEXT,
  StatusIcon,
  TabBookmark,
} from "./status-icon";
import type { StudentHome } from "./types";

const listFormat = new Intl.ListFormat("es", {
  style: "long",
  type: "conjunction",
});
const countryNames = new Intl.DisplayNames("es", { type: "region" });

function countryName(code: string): string {
  try {
    return code ? (countryNames.of(code) ?? code) : "";
  } catch {
    return code;
  }
}

async function CellBody({
  cell,
  course,
  destination,
}: {
  cell: CellView;
  course: string;
  destination: string;
}) {
  const t = await getTranslations("StudentHomeMatrix");
  const b = cell.block;
  return (
    <>
      <span className="sr-only">
        {t("cellContext", { course, destination })}
      </span>
      <span
        className={`flex items-center gap-[5px] text-xs font-semibold ${STATUS_TEXT[cell.status]}`}
      >
        <StatusIcon status={cell.status} />
        {t("status", { value: cell.status })}
      </span>
      {cell.status === "analizando" ? (
        <span aria-hidden="true" className="flex w-full flex-col gap-1.5">
          <span className="block h-2.5 w-[85%] rounded-sm bg-stone motion-safe:animate-pulse" />
          <span className="block h-2.5 w-1/2 rounded-sm bg-stone motion-safe:animate-pulse" />
        </span>
      ) : null}
      {b ? (
        <>
          <span className="text-[13px] leading-[1.3] text-foreground">
            {b.titles.join(" + ")}
          </span>
          <span className="font-data text-xs text-muted-foreground [font-variant-numeric:tabular-nums]">
            {b.credits
              ? t("cellCredits", {
                  credits: formatBalanceCredits(b.credits),
                  system: b.system ?? "",
                })
              : null}
          </span>
          {b.siblingTitles.length > 0 ? (
            <span className="text-xs leading-[1.35] text-muted-foreground">
              {t("cellBlock", {
                index: b.index,
                courses: listFormat.format(b.siblingTitles),
              })}
            </span>
          ) : null}
          {b.inProposal || b.needsReview || b.doubts > 0 ? (
            <span className="flex flex-wrap gap-x-2.5 gap-y-1 text-xs">
              {b.inProposal ? (
                <span className="inline-flex items-center gap-1 font-medium text-accent-text">
                  <ProposalMark />
                  {t("inProposal")}
                </span>
              ) : null}
              {b.needsReview ? (
                <span className="font-medium text-status-needs-review">
                  {t("review")}
                </span>
              ) : null}
              {b.doubts > 0 ? (
                <span className="text-status-conditional">
                  {t("doubts", { count: b.doubts })}
                </span>
              ) : null}
            </span>
          ) : null}
        </>
      ) : null}
    </>
  );
}

function cellClass(cell: CellView) {
  return [
    "home-cell flex h-full min-h-[84px] w-full flex-col items-start gap-1 rounded-md border px-[11px] py-2.5 text-left transition-[transform,box-shadow] duration-200 ease-[cubic-bezier(.2,.7,.2,1)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:hover:-translate-y-px",
    STATUS_CELL[cell.status],
    cell.sibling
      ? "outline-[1.5px] outline-offset-2 outline-ring outline-dashed"
      : "",
  ].join(" ");
}

async function Grid({ view, label }: { view: MatrixView; label: string }) {
  const t = await getTranslations("StudentHomeMatrix");
  const n = view.columns.length;
  return (
    <MatrixGrid
      label={label}
      className="w-full table-fixed border-separate border-spacing-1.5"
      minWidth={166 + n * 128}
    >
      <colgroup>
        <col className="w-[160px]" />
        {view.columns.map((c) => (
          <col key={c.id} />
        ))}
      </colgroup>
      <thead>
        <tr>
          <th
            scope="col"
            className="sticky left-0 z-10 bg-surface px-2 py-1.5 text-left align-bottom font-data text-xs font-normal tracking-[0.06em] text-label uppercase"
          >
            {t("originHeader")}
          </th>
          {view.columns.map((c, i) => (
            <th
              key={c.id}
              scope="col"
              aria-current={c.current ? "true" : undefined}
              data-link-col={i}
              className="home-col-head p-0 text-left align-bottom font-normal"
            >
              <Link
                href={c.href}
                scroll={false}
                tabIndex={-1}
                data-select=""
                className={`flex flex-col items-start gap-0.5 rounded-md px-2.5 pt-2.5 pb-3 hover:bg-background ${c.current ? "bg-background shadow-[inset_0_-2px_0_var(--action)]" : ""}`}
              >
                <span className="flex items-center gap-1.5 text-sm leading-[1.3] font-semibold text-foreground">
                  <TabBookmark on={c.current} size={10} />
                  {c.name}
                </span>
                {c.country ? (
                  <span className="text-xs leading-[1.3] text-muted-foreground">
                    {countryName(c.country)}
                  </span>
                ) : null}
                <span className="font-data text-xs text-muted-foreground">
                  {t("coverage", { value: c.coverage ?? "desconocida" })}
                </span>
              </Link>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {view.rows.map((row, r) => (
          <tr key={row.courseId}>
            <th
              scope="row"
              data-link-row={r}
              className="home-row-head sticky left-0 z-10 border-t border-stone bg-surface px-2 py-2.5 text-left align-middle font-normal transition-colors"
            >
              <span className="block text-sm leading-[1.3] font-medium text-foreground">
                {row.title}
              </span>
              <span className="block font-data text-xs text-muted-foreground">
                {t("courseMeta", {
                  code: row.code,
                  credits: row.credits ? formatBalanceCredits(row.credits) : "",
                  system: row.system ?? "",
                })}
              </span>
            </th>
            {row.cells.map((cell, c) => (
              <td key={cell.destinationId} className="h-px p-0 align-top">
                <Link
                  href={cell.href}
                  scroll={false}
                  data-cell=""
                  data-select=""
                  data-link-row={r}
                  data-row={r}
                  data-col={c}
                  data-cols={n}
                  aria-current={cell.selected ? "true" : undefined}
                  className={cellClass(cell)}
                >
                  <CellBody
                    cell={cell}
                    course={row.title}
                    destination={view.columns[c]?.name ?? ""}
                  />
                </Link>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </MatrixGrid>
  );
}

/** On small screens: the courses of the destination in focus as a list. */
async function MobileList({ view }: { view: MatrixView }) {
  const t = await getTranslations("StudentHomeMatrix");
  const col = view.columns.findIndex((c) => c.current);
  const destination = view.columns[col]?.name ?? "";
  return (
    <div className="flex flex-col gap-2 md:hidden">
      <p className="text-[13px] text-muted-foreground">
        {t("mobileHint", { destination })}
      </p>
      <ul className="flex flex-col gap-2">
        {view.rows.map((row) => {
          const cell = row.cells[col];
          if (!cell) return null;
          return (
            <li key={row.courseId}>
              <Link
                href={`${cell.href}#evidencia`}
                data-select=""
                data-sheet=""
                aria-current={cell.selected ? "true" : undefined}
                className={cellClass(cell)}
              >
                <span className="text-sm font-medium text-foreground">
                  {row.title}
                </span>
                <CellBody
                  cell={cell}
                  course={row.title}
                  destination={destination}
                />
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Block 4 of the student home (M6-04): every origin course against every
 * destination in study, and the evidence of the selected cell beside it.
 */
export async function HomeMatrix({
  home,
  now,
}: {
  home: StudentHome;
  now: Date;
}) {
  if (
    home.state !== "en_marcha" ||
    home.matrix.length === 0 ||
    home.destinations.length === 0
  )
    return null;
  const t = await getTranslations("StudentHomeMatrix");
  const view = matrixView(home);
  const focus = home.destinations.find(
    (d) => d.institutionId === home.focus.destinationId,
  );
  const engineHref = focus?.analysis
    ? `/estudiante/analisis/${focus.analysis.id}`
    : "/estudiante/analisis";
  return (
    <section
      aria-labelledby="matriz"
      className="flex flex-wrap items-start gap-7"
    >
      <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-3.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5">
          <div>
            <h2
              id="matriz"
              className="font-display text-[26px] leading-tight font-semibold text-foreground"
            >
              {t("title")}
            </h2>
            <p className="mt-0.5 text-[13.5px] text-muted-foreground">
              {t("subtitle", {
                courses: view.rows.length,
                destinations: view.columns.length,
              })}
            </p>
          </div>
          <Link
            href={engineHref}
            className="inline-flex min-h-6 items-center rounded-sm text-[13.5px] font-medium text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("openEngine")}
          </Link>
        </div>
        <div className="hidden overflow-x-auto rounded-lg border bg-surface p-1 md:block">
          <Grid view={view} label={t("gridLabel")} />
        </div>
        <MobileList view={view} />
      </div>
      <HomeEvidence home={home} now={now} />
    </section>
  );
}
