import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireAccess } from "../../../../lib/access";
import { artFor } from "../../_home/art";
import { DestinationArt } from "../../_home/destination-art";
import { formatCredits } from "../../_home/hero";
import { HomeNotice } from "../../_home/home-proposal";
import { Icon } from "../../_home/icons";
import {
  currentRows,
  type ExplorerRow,
  finalistIds,
  MAX_COMPARED,
  MIN_COMPARED,
  parseExplorerQuery,
} from "../_explorer/explorer";
import { ViewTitle } from "../_explorer/explorer-keys";
import {
  buttonClass,
  primaryButton,
  UnreadNotice,
} from "../_explorer/explorer-parts";
import { type Pending, pendingOf } from "../_explorer/fit";
import { loadExplorer } from "../_explorer/load-explorer";
import { NoContext } from "../_explorer/no-context";
import { PAGE } from "../_explorer/page-class";
import { EXPLORER_PATH, FACE_PATH, SAVED_PATH } from "../_explorer/paths";
import {
  DestinationNote,
  FinalistButton,
  SavedBoard,
  SavedBookmark,
  SavedHandle,
  type SavedItem,
  SavedZone,
} from "../_explorer/saved-board";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentSaved");
  return { title: t("metaTitle") };
}

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const H2 =
  "mb-3.5 text-[19px] leading-tight font-semibold tracking-[-0.02em] text-foreground";
const SUGGESTED = 4;

const itemOf = (row: ExplorerRow): SavedItem => ({
  id: row.id,
  name: row.name,
  interestId: row.interestId,
  // Undoing a removal brings back what was saved, not the offer on screen.
  offerId: row.inStudy ? row.savedOfferId : row.offerId,
  priority: row.priority,
  notes: row.notes,
});

/** One of the three figures of a finalist; a dash is not a zero. */
function Stat({
  value,
  label,
  unknown,
}: {
  value: string | null;
  label: string;
  unknown: string;
}) {
  return (
    <div className="flex min-w-0 flex-col-reverse justify-end">
      <dt className="text-[13px] text-pretty text-muted-foreground">{label}</dt>
      <dd className="text-[23px] leading-[1.2] font-semibold tracking-[-0.03em] text-foreground [font-variant-numeric:tabular-nums]">
        {value ?? (
          <>
            <span aria-hidden="true">–</span>
            <span className="sr-only">{unknown}</span>
          </>
        )}
      </dd>
    </div>
  );
}

async function FinalistCard({
  row,
  pending,
}: {
  row: ExplorerRow;
  pending: Pending | null;
}) {
  const t = await getTranslations("StudentSaved");
  const te = await getTranslations("StudentExplorer");
  const a = row.analysis;
  const item = itemOf(row);
  const unknown = te("unknown");
  // White over a drawing, on its shade; over the plain cover, ink is enough.
  const drawn = artFor(row.name) !== null;
  return (
    <li
      data-saved={row.id}
      className="flex min-w-0 flex-col overflow-hidden rounded-[10px] border bg-surface transition-[border-color,box-shadow] hover:border-border-strong hover:shadow-[0_12px_32px_rgb(14_24_30/0.12)]"
    >
      <SavedHandle item={item}>
        <Link
          href={row.href}
          draggable={false}
          className="relative block h-[156px] overflow-hidden focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-ring lg:h-[196px]"
        >
          <DestinationArt name={row.name} className={drawn ? "" : "pb-16"} />
          <span
            className={`absolute inset-x-0 bottom-0 flex flex-col px-[18px] pt-10 pb-3.5 ${drawn ? "bg-linear-to-t from-black/70 via-black/50 via-55% to-transparent text-white" : "text-foreground"}`}
          >
            <span className="text-[23px] leading-[1.2] font-semibold tracking-[-0.03em] [overflow-wrap:anywhere] lg:text-[27px]">
              {row.name}
            </span>
            <span className="text-sm">{row.country}</span>
          </span>
        </Link>
      </SavedHandle>
      <dl className="grid grid-cols-[repeat(3,auto)] justify-between gap-2.5 px-[18px] pt-4 pb-3">
        <Stat
          value={a.kind === "resultado" ? formatCredits(a.recommended) : null}
          label={
            a.kind === "resultado"
              ? te("figureOf", {
                  total: formatCredits(a.total),
                  system: a.system,
                })
              : te("analysis", { kind: a.kind })
          }
          unknown={unknown}
        />
        <Stat
          value={row.status === "sin_oferta" ? null : String(row.places)}
          label={te("placesWord", {
            count: row.status === "sin_oferta" ? 0 : row.places,
          })}
          unknown={te("noOfferShort")}
        />
        <Stat
          value={pending ? String(pending.total) : null}
          label={t("toCheck")}
          unknown={unknown}
        />
      </dl>
      <DestinationNote item={item} className="mx-[18px] border-t" />
      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 px-[18px] pt-1 pb-3.5">
        {a.kind === "sin_analisis" ? (
          <Link
            href={row.href}
            className={`inline-flex min-h-11 items-center rounded-sm text-sm text-muted-foreground underline decoration-border-strong underline-offset-4 hover:text-accent-text md:min-h-8 ${FOCUS}`}
          >
            {t("open")}
            <span className="sr-only">: {row.name}</span>
          </Link>
        ) : (
          <Link
            href={a.href}
            className={`inline-flex min-h-11 items-center rounded-sm text-sm text-muted-foreground underline decoration-border-strong underline-offset-4 hover:text-accent-text md:min-h-8 ${FOCUS}`}
          >
            {t("openAnalysis")}
            <span className="sr-only">: {row.name}</span>
          </Link>
        )}
        <FinalistButton item={item} finalist />
      </div>
    </li>
  );
}

async function SmallCard({
  row,
  canPromote,
}: {
  row: ExplorerRow;
  canPromote: boolean;
}) {
  const te = await getTranslations("StudentExplorer");
  const a = row.analysis;
  const item = itemOf(row);
  const art = (
    <span className="block h-[150px] overflow-hidden rounded-[8px]">
      <DestinationArt name={row.name} />
    </span>
  );
  return (
    <li data-saved={row.id} className="relative flex min-w-0 flex-col">
      <Link
        href={row.href}
        draggable={false}
        className={`group flex flex-col rounded-[8px] ${FOCUS}`}
      >
        {row.interestId ? <SavedHandle item={item}>{art}</SavedHandle> : art}
        <span className="mt-2.5 text-[15px] leading-[1.4] font-semibold [overflow-wrap:anywhere] text-foreground underline-offset-[3px] group-hover:underline">
          {row.name}
        </span>{" "}
        <span className="text-[13px] leading-[1.4] text-muted-foreground">
          {[
            a.kind === "resultado"
              ? te("figureShort", {
                  recommended: formatCredits(a.recommended),
                  total: formatCredits(a.total),
                  system: a.system,
                })
              : te("analysis", { kind: a.kind }),
            row.country,
          ].join(", ")}
        </span>
      </Link>
      <SavedBookmark item={item} />
      {canPromote ? (
        <span className="mt-1">
          <FinalistButton item={item} finalist={false} />
        </span>
      ) : null}
    </li>
  );
}

const SMALL_GRID =
  "grid grid-cols-1 gap-5 min-[480px]:grid-cols-2 md:grid-cols-[repeat(auto-fill,minmax(236px,1fr))]";

/**
 * The saved destinations (M6-25): up to three finalists, which are the ones
 * «Comparar» opens, the rest, and others with recommended credits that are not
 * saved yet.
 */
export default async function SavedPage() {
  const actor = await requireAccess("student.area.enter", SAVED_PATH);
  const [data, t] = await Promise.all([
    loadExplorer(actor),
    getTranslations("StudentSaved"),
  ]);
  if (!data) return <NoContext title={t("metaTitle")} />;

  const rows = currentRows(
    data.viewOf(parseExplorerQuery({})).rows,
    data.fit.outdated,
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const finalists = finalistIds(rows).flatMap((id) => byId.get(id) ?? []);
  const others = rows.filter(
    (r) => r.inStudy && !finalists.some((f) => f.id === r.id),
  );
  const suggested = rows
    .filter(
      (r) =>
        !r.inStudy &&
        r.analysis.kind === "resultado" &&
        Number(r.analysis.recommended) > 0,
    )
    .slice(0, SUGGESTED);
  const count = finalists.length + others.length;
  const full = finalists.length >= MAX_COMPARED;

  return (
    <SavedBoard className={`${PAGE} !gap-0`}>
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 lg:min-h-9">
        <ViewTitle
          view="saved"
          className="text-[24px] leading-[1.2] font-semibold tracking-[-0.03em] text-balance md:text-[26px]"
        >
          {count === 0
            ? t("title")
            : finalists.length
              ? t("titleFinalists", {
                  finalists: finalists.length,
                  others: others.length,
                })
              : t("titleNone", { count: others.length })}
        </ViewTitle>
        {finalists.length >= MIN_COMPARED ? (
          <Link
            href={FACE_PATH}
            className={`${buttonClass} ${primaryButton} font-semibold`}
          >
            {t("faceToFace")}
          </Link>
        ) : null}
      </header>

      {data.unread.offer || data.unread.own ? (
        <div className="mt-5">
          <UnreadNotice {...data.unread} />
        </div>
      ) : null}

      {count === 0 && !data.unread.own ? (
        <div className="flex max-w-[58ch] flex-col items-start gap-2 pt-10 pb-4">
          <h2 className="text-[19px] font-semibold text-foreground">
            {t("emptyTitle")}
          </h2>
          <p className="text-pretty text-muted-foreground">{t("emptyBody")}</p>
          <Link
            href={EXPLORER_PATH}
            className={`${buttonClass} ${primaryButton} mt-3`}
          >
            {t("seeDestinations")}
          </Link>
        </div>
      ) : null}

      {count > 0 ? (
        <div className="mt-[30px] flex flex-col gap-[30px]">
          <SavedZone finalists labelledBy="finalistas">
            <h2 id="finalistas" className={H2}>
              {t("finalists")}
            </h2>
            <ul className="grid gap-5 min-[600px]:grid-cols-2 xl:grid-cols-3">
              {finalists.map((row) => (
                <FinalistCard
                  key={row.id}
                  row={row}
                  pending={pendingOf(data.fit, row.id)}
                />
              ))}
              {full ? null : (
                <li className="flex min-h-[230px] flex-col items-center justify-center gap-1 rounded-[10px] border-[1.5px] border-dashed border-border-strong p-6 text-center text-[13px] text-muted-foreground group-data-over/zone:border-accent-text group-data-over/zone:text-accent-text">
                  <Icon name="plus" size={24} className="mb-1.5" />
                  <span className="text-[15px] font-semibold text-foreground">
                    {finalists.length ? t("slotMore") : t("slotFirst")}
                  </span>
                  <span className="text-pretty">{t("slotBody")}</span>
                </li>
              )}
            </ul>
          </SavedZone>
          <SavedZone finalists={false} labelledBy="interesan">
            <h2 id="interesan" className={H2}>
              {t("others")}
            </h2>
            {others.length ? (
              <>
                {full ? (
                  <p className="-mt-2 mb-3.5 text-sm text-muted-foreground">
                    {t("full")}
                  </p>
                ) : null}
                <ul className={SMALL_GRID}>
                  {others.map((row) => (
                    <SmallCard key={row.id} row={row} canPromote={!full} />
                  ))}
                </ul>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">{t("othersNone")}</p>
            )}
          </SavedZone>
        </div>
      ) : null}

      {suggested.length ? (
        <section aria-labelledby="sugeridos" className="mt-[30px]">
          <h2 id="sugeridos" className={H2}>
            {t("suggested")}
          </h2>
          <ul className={SMALL_GRID}>
            {suggested.map((row) => (
              <SmallCard key={row.id} row={row} canPromote={false} />
            ))}
          </ul>
        </section>
      ) : null}
      <div className="mt-10">
        <HomeNotice />
      </div>
    </SavedBoard>
  );
}
