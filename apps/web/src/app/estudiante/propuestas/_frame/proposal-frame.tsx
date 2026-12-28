import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { formatBalanceCredits } from "../../_home/destinations";
import type { ProposalFrame } from "./frame";
import { SaveVersionButton } from "./save-version-button";

/**
 * Frame of «Mis propuestas» (M6-21): one pill per destination, the title, and
 * the card with the credits, where the draft stands and the one main action.
 */

const SIGN = { positive: "+", negative: "−", zero: "" } as const;

const DIFFERENCE_TEXT = {
  positive: "text-status-recommended",
  negative: "text-status-conditional",
  zero: "text-foreground",
} as const;

const pill =
  "flex min-h-11 items-center gap-2 rounded-md px-3 text-sm md:min-h-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export async function ProposalTabs({ frame }: { frame: ProposalFrame }) {
  const t = await getTranslations("StudentProposalFrame");
  return (
    <nav aria-label={t("tabsLabel")}>
      <ul className="flex flex-wrap items-center gap-2">
        {frame.tabs.map((tab) => (
          <li key={tab.draftId} className="min-w-0">
            <Link
              href={tab.href}
              aria-current={tab.current ? "page" : undefined}
              className={`${pill} border bg-surface text-foreground hover:border-border-strong aria-[current=page]:border-border-strong aria-[current=page]:bg-accent-soft aria-[current=page]:font-semibold`}
            >
              <span className="min-w-0 wrap-anywhere">{tab.destination}</span>
              <span className="font-data font-normal whitespace-nowrap text-muted-foreground">
                {t("tabVersions", { count: tab.latestVersionNumber })}
              </span>
            </Link>
          </li>
        ))}
        <li>
          <Link
            href="/estudiante/propuestas?nueva=1"
            className={`${pill} font-medium text-accent-text underline underline-offset-4 hover:text-accent-hover`}
          >
            {t("newProposal")}
          </Link>
        </li>
        {frame.deletedVersions > 0 ? (
          <li>
            <Link
              href="/estudiante/propuestas?borradas=1"
              className={`${pill} text-muted-foreground underline underline-offset-4 hover:text-foreground`}
            >
              {t("deletedVersions", { count: frame.deletedVersions })}
            </Link>
          </li>
        ) : null}
      </ul>
    </nav>
  );
}

/** «El PDF»: what the draft adds up to, where it stands and its versions. */
export async function ProposalSummary({
  frame,
  draftId,
  revision,
  openDoubts,
}: {
  frame: ProposalFrame;
  draftId: string;
  revision: number;
  openDoubts: number;
}) {
  const t = await getTranslations("StudentProposalFrame");
  const b = frame.balance;
  const row = "flex items-baseline justify-between gap-4 py-2";
  return (
    <section
      id="balance"
      aria-label={t("balanceLabel", { destination: frame.destination })}
      className="flex scroll-mt-24 flex-col gap-3 border-t pt-6"
    >
      <h2 className="text-base font-semibold">{t("pdfTitle")}</h2>
      <p className="-mt-2 text-pretty text-muted-foreground">
        {t("pdfBody", { doubts: openDoubts })}
      </p>
      {b.kind === "exacto" ? (
        <dl className="flex flex-col divide-y border-y text-sm tabular-nums">
          <div className={row}>
            <dt className="text-muted-foreground">{t("origin")}</dt>
            <dd className="font-semibold">
              {t("credits", {
                value: formatBalanceCredits(b.origin),
                system: b.system,
              })}
            </dd>
          </div>
          <div className={row}>
            <dt className="text-muted-foreground">{t("destination")}</dt>
            <dd className="font-semibold">
              {t("credits", {
                value: formatBalanceCredits(b.destination),
                system: b.system,
              })}
            </dd>
          </div>
          <div className={row}>
            <dt className="text-muted-foreground">{t("difference")}</dt>
            <dd
              className={`font-semibold ${DIFFERENCE_TEXT[b.difference.sign]}`}
            >
              {SIGN[b.difference.sign]}
              {t("credits", {
                value: formatBalanceCredits(b.difference.value),
                system: b.system,
              })}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="text-sm text-pretty">
          {t(b.kind === "vacio" ? "balanceEmpty" : "balanceMixed")}
        </p>
      )}
      <p className="text-sm text-pretty">
        <span className="font-semibold">
          {t("state", {
            kind: frame.state.kind,
            number: frame.state.kind === "guardado" ? frame.state.version : 0,
          })}
        </span>
        {frame.state.kind === "sin_guardar" ? (
          <span className="block text-muted-foreground">
            {t(frame.state.onlyStatuses ? "statusesChanged" : "basedOn", {
              number: frame.state.base,
            })}
          </span>
        ) : null}
      </p>
      <SaveVersionButton
        key={draftId}
        draftId={draftId}
        revision={revision}
        unchangedSince={
          frame.state.kind === "guardado" ? frame.state.version : null
        }
        lastVersion={frame.lastVersion}
      />
    </section>
  );
}
