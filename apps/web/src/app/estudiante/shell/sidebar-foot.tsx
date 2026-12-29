"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { type ReactNode, use } from "react";
import { cn } from "../../../lib/utils";
import type { AlertView } from "../_home/alerts";
import { formatShortDate } from "../_home/dates";
import { Icon } from "../_home/icons";
import type { SinceItem } from "../_home/since";
import { MenuPopover } from "./menu-popover";
import { useRememberedDestination } from "./remember-destination";
import type { SidebarLive } from "./sidebar-live";

type LiveProps = { live: Promise<SidebarLive | null> };

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/**
 * The proposal of the destination the student has in hand: its city, its name
 * and how it is. The menu stays as it was drawn while the pages change, so the
 * destination opened since then goes first.
 */
export function ProposalCard({
  live,
  slim,
  onNavigate,
}: LiveProps & { slim: boolean; onNavigate?: () => void }) {
  const t = useTranslations("StudentShell");
  const data = use(live);
  const opened = useRememberedDestination(data?.accountId ?? null);
  const id =
    opened && data && Object.hasOwn(data.proposals, opened)
      ? opened
      : data?.current;
  const proposal = id ? data?.proposals[id] : null;
  if (!proposal) return null;
  const state = t("proposalState", {
    state: proposal.state,
    version: proposal.version,
  });
  return (
    <Link
      href={proposal.href}
      onNavigate={onNavigate}
      title={slim ? `${proposal.destination} · ${state}` : undefined}
      className={cn(
        "mb-2 flex items-center gap-2.5 rounded-[8px] border bg-surface transition-colors hover:border-border-strong",
        slim ? "justify-center p-1" : "p-2",
        FOCUS,
      )}
    >
      {proposal.image ? (
        // biome-ignore lint/performance/noImgElement: static decorative drawing, already sized and compressed.
        <img
          src={proposal.image}
          alt=""
          className="size-9 shrink-0 rounded-md object-cover"
        />
      ) : (
        <span
          aria-hidden="true"
          className="flex size-9 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent-text"
        >
          <Icon name="pin" size={18} />
        </span>
      )}
      <span
        className={slim ? "sr-only" : "flex min-w-0 flex-col leading-[1.3]"}
      >
        <span className="sr-only">{t("proposalLabel")}</span>
        <span className="truncate text-sm font-semibold text-foreground">
          {proposal.destination}
        </span>{" "}
        <span className="text-xs text-muted-foreground">{state}</span>
      </span>
    </Link>
  );
}

/** How many analyses a changed guide leaves for review, beside the section. */
export function ReviewBadge({ live, slim }: LiveProps & { slim: boolean }) {
  const t = useTranslations("StudentShell");
  const count =
    use(live)?.now.filter((n) => n.kind === "guia_cambiada").length ?? 0;
  if (count === 0) return null;
  return <Count value={count} label={t("toReview", { count })} slim={slim} />;
}

/** How many destinations a page of Destinos holds. */
export function PageCount({
  live,
  page,
}: LiveProps & { page: "saved" | "compare" }) {
  const t = useTranslations("StudentShell");
  const data = use(live);
  const count = page === "saved" ? data?.saved : data?.finalists;
  // One alone cannot be put side by side.
  if (!count || (page === "compare" && count < 2)) return null;
  return (
    <span className="text-[13px] font-normal text-muted-foreground [font-variant-numeric:tabular-nums]">
      {count}
      <span className="sr-only">
        {" "}
        {t(page === "saved" ? "savedCount" : "compareCount", { count })}
      </span>
    </span>
  );
}

function Count({
  value,
  label,
  slim,
  strong = false,
}: {
  value: number;
  label: string;
  slim: boolean;
  strong?: boolean;
}) {
  return (
    <span
      className={cn(
        "h-5 min-w-5 shrink-0 rounded-full px-1.5 text-center text-[13px] leading-5 font-semibold",
        strong ? "bg-primary text-primary-foreground" : "bg-selected",
        !strong && "text-foreground",
        slim && "absolute -top-1 -right-1 scale-[0.85]",
      )}
    >
      {value}
      <span className="sr-only"> {label}</span>
    </span>
  );
}

const NOTICE =
  "group flex min-h-11 w-full items-start gap-2.5 rounded-[8px] px-3 py-2.5 leading-[1.35] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";

function NoticeText({
  title,
  detail,
  mark = false,
}: {
  title: ReactNode;
  detail?: ReactNode;
  mark?: boolean;
}) {
  return (
    <>
      <span
        aria-hidden="true"
        className={`mt-[7px] size-[7px] shrink-0 rounded-full ${mark ? "bg-accent-text" : "bg-border-strong"}`}
      />
      <span className="flex min-w-0 flex-col">
        <span className="text-sm font-semibold wrap-anywhere text-foreground">
          {title}
        </span>
        {detail ? (
          <span className="text-xs text-muted-foreground">{detail}</span>
        ) : null}
      </span>
    </>
  );
}

function NowNotice({
  alert,
  onNavigate,
}: {
  alert: AlertView;
  onNavigate: () => void;
}) {
  const t = useTranslations("StudentHomeTodo");
  const text =
    alert.kind === "plazo" ? (
      <NoticeText
        mark
        title={t("plazoTitle", { label: alert.label })}
        detail={t("plazoBody", {
          days: alert.days,
          date: formatShortDate(alert.date),
        })}
      />
    ) : alert.kind === "guia_cambiada" ? (
      <NoticeText
        mark
        title={t("guia_cambiadaTitle", { destination: alert.destination })}
        detail={t("guia_cambiadaBody")}
      />
    ) : (
      <NoticeText
        mark
        title={t("guias_incompletasTitle", { destination: alert.destination })}
        detail={t("guias_incompletasBody", { coverage: alert.coverage })}
      />
    );
  if (alert.href === null) return <div className={NOTICE}>{text}</div>;
  if (alert.kind === "plazo")
    return (
      <a
        href={alert.href}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(NOTICE, "hover:bg-soft")}
      >
        {text}
        <span className="sr-only"> {t("externalHint")}</span>
      </a>
    );
  return (
    <Link
      href={alert.href}
      onNavigate={onNavigate}
      className={cn(NOTICE, "hover:bg-soft")}
    >
      {text}
    </Link>
  );
}

function NewsNotice({
  item,
  onNavigate,
}: {
  item: SinceItem;
  onNavigate: () => void;
}) {
  const t = useTranslations("StudentHomeSince");
  if (item.kind !== "analizado" && item.kind !== "fallido") return null;
  return (
    <Link
      href={`/estudiante?${new URLSearchParams({ destino: item.destinationId })}`}
      onNavigate={onNavigate}
      className={cn(NOTICE, "hover:bg-soft")}
    >
      <NoticeText title={t(item.kind, { destination: item.destination })} />
    </Link>
  );
}

const BELL = (
  <svg
    width={18}
    height={18}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.6}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className="shrink-0"
  >
    <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4" />
  </svg>
);

/** «Avisos»: what asks for attention and, apart, what is only news. */
export function Notices({
  live,
  slim,
  rowClass,
  onNavigate,
}: LiveProps & {
  slim: boolean;
  rowClass: string;
  onNavigate?: () => void;
}) {
  const t = useTranslations("StudentShell");
  const data = use(live);
  const now = data?.now ?? [];
  const news = data?.news ?? [];
  return (
    <MenuPopover
      above
      label={t("notices")}
      title={slim ? t("notices") : undefined}
      buttonClassName={cn(rowClass, "relative")}
      className="w-[min(400px,calc(100vw-16px))]"
      button={
        <>
          {BELL}
          <span className={slim ? "sr-only" : "grow"}>{t("notices")}</span>
          {now.length > 0 ? (
            <Count
              strong
              value={now.length}
              label={t("noticesCount", { count: now.length })}
              slim={slim}
            />
          ) : null}
        </>
      }
    >
      {(close) => {
        const go = () => {
          close();
          onNavigate?.();
        };
        return (
          <>
            <h2 className="px-3 pt-2 pb-1 text-sm font-semibold">
              {t("notices")}
            </h2>
            {now.length > 0 ? (
              <>
                <h3 className="px-3 pt-2 pb-1 text-[13px] text-muted-foreground">
                  {t("noticesNow")}
                </h3>
                <ul>
                  {now.map((alert) => (
                    <li key={alert.key}>
                      <NowNotice alert={alert} onNavigate={go} />
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="px-3 py-2 text-sm text-muted-foreground">
                {data ? t("noticesEmpty") : t("noticesUnknown")}
              </p>
            )}
            {news.length > 0 ? (
              <>
                <h3 className="px-3 pt-3 pb-1 text-[13px] text-muted-foreground">
                  {t("noticesNews")}
                </h3>
                <ul>
                  {news.map((item) => (
                    <li
                      key={
                        item.kind === "plazo"
                          ? item.key
                          : `${item.kind}:${item.destinationId}`
                      }
                    >
                      <NewsNotice item={item} onNavigate={go} />
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </>
        );
      }}
    </MenuPopover>
  );
}
