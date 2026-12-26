import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { formatBalanceCredits } from "../../_home/destinations";
import { TabBookmark } from "../../_home/status-icon";
import { ProposalExportButton } from "../proposal-export-button";
import type { ProposalFrame } from "./frame";
import { MobileBalance } from "./mobile-balance";
import { SaveVersionButton } from "./save-version-button";

/**
 * Frame of «Mis propuestas» (M6-11, block 1; canvas Propuestas): route,
 * title, the tabs per destination, and the bar with where the draft stands,
 * the exact balance and the two actions on versions.
 */

const SIGN = { positive: "+", negative: "−", zero: "" } as const;

const DIFFERENCE_TEXT = {
  positive: "text-status-recommended",
  negative: "text-status-conditional",
  zero: "text-foreground",
} as const;

export async function ProposalFrameView({
  frame,
  draftId,
  revision,
}: {
  frame: ProposalFrame;
  draftId: string;
  revision: number;
}) {
  const t = await getTranslations("StudentProposalFrame");
  const tp = await getTranslations("StudentProposals");
  const b = frame.balance;
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-4">
        <p className="font-mono text-xs tracking-[0.08em] text-gold-text uppercase">
          <span className="sr-only">{t("routeLabel")}: </span>
          {t("routeRoot")}
          {frame.academicYear ? (
            <>
              {" "}
              <span aria-hidden="true">·</span>{" "}
              {t("routeDocument", { year: frame.academicYear })}
            </>
          ) : null}
        </p>
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
          <h1 className="font-serif text-[clamp(30px,3.2vw,42px)] leading-[1.12] font-semibold text-balance text-foreground">
            {frame.title}
          </h1>
          <nav aria-label={t("tabsLabel")} className="-mb-px max-w-full">
            <ul className="flex gap-1 overflow-x-auto pb-1">
              {frame.tabs.map((tab) => (
                <li key={tab.draftId} className="flex shrink-0">
                  <Link
                    href={tab.href}
                    aria-current={tab.current ? "page" : undefined}
                    className="flex min-h-10 items-center gap-2 rounded-[9px] border border-transparent px-3.5 text-[14px] whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-[current=page]:border-border aria-[current=page]:bg-surface aria-[current=page]:font-semibold aria-[current=page]:text-foreground"
                  >
                    <TabBookmark on={tab.current} />
                    {tab.destination}
                    <span className="font-mono text-xs font-normal text-muted-foreground">
                      {t("tabVersions", { count: tab.latestVersionNumber })}
                    </span>
                  </Link>
                </li>
              ))}
              <li className="flex shrink-0">
                <Link
                  href="/estudiante/propuestas?nueva=1"
                  className="flex min-h-10 items-center rounded-[9px] border border-dashed border-border-strong px-3.5 text-[14px] whitespace-nowrap text-accent-text hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {t("newProposal")}
                </Link>
              </li>
              {frame.deletedVersions > 0 ? (
                <li className="flex shrink-0">
                  <Link
                    href="/estudiante/propuestas?borradas=1"
                    className="flex min-h-10 items-center rounded-[9px] px-3.5 text-[13.5px] whitespace-nowrap text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {t("deletedVersions", { count: frame.deletedVersions })}
                  </Link>
                </li>
              ) : null}
            </ul>
          </nav>
        </div>
      </header>

      <section
        id="balance"
        aria-label={t("balanceLabel", { destination: frame.destination })}
        className="flex flex-wrap items-center gap-x-8 gap-y-4 rounded-[14px] border bg-surface px-5 py-4"
      >
        <div className="flex min-w-0 flex-[1_1_220px] flex-col gap-1">
          <span className="font-mono text-xs tracking-[0.08em] text-gold-text uppercase">
            {t("state", {
              kind: frame.state.kind,
              number: frame.state.kind === "guardado" ? frame.state.version : 0,
            })}
          </span>
          {frame.state.kind === "sin_guardar" ? (
            <span className="text-[13px] text-muted-foreground">
              {t("basedOn", { number: frame.state.base })}
            </span>
          ) : null}
        </div>

        {b.kind === "exacto" ? (
          <dl className="flex flex-[1_1_300px] gap-5 [font-variant-numeric:tabular-nums] sm:gap-8">
            <div className="flex flex-col gap-0.5">
              <dt className="text-xs text-muted-foreground">{t("origin")}</dt>
              <dd className="font-mono text-[15px] whitespace-nowrap text-foreground sm:text-[17px]">
                {t("credits", {
                  value: formatBalanceCredits(b.origin),
                  system: b.system,
                })}
              </dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="text-xs text-muted-foreground">
                {t("destination")}
              </dt>
              <dd className="font-mono text-[15px] whitespace-nowrap text-foreground sm:text-[17px]">
                {t("credits", {
                  value: formatBalanceCredits(b.destination),
                  system: b.system,
                })}
              </dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="text-xs text-muted-foreground">
                {t("difference")}
              </dt>
              <dd
                className={`font-mono text-[15px] whitespace-nowrap sm:text-[17px] ${DIFFERENCE_TEXT[b.difference.sign]}`}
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
          <p className="flex-[1_1_300px] text-[13.5px] text-pretty text-ink-2">
            {t(b.kind === "vacio" ? "balanceEmpty" : "balanceMixed")}
          </p>
        )}

        <div className="flex flex-wrap items-start gap-2">
          <SaveVersionButton
            key={draftId}
            draftId={draftId}
            revision={revision}
            unchangedSince={
              frame.state.kind === "guardado" ? frame.state.version : null
            }
          />
          {frame.lastVersion ? (
            <ProposalExportButton
              versionId={frame.lastVersion.id}
              versionNumber={frame.lastVersion.number}
              filename={frame.lastVersion.filename}
              appearance="home"
            />
          ) : (
            <p className="max-w-[16em] pt-2.5 text-xs text-pretty text-muted-foreground">
              {t("pdfNeedsVersion")}
            </p>
          )}
        </div>
        <p className="basis-full border-t border-stone pt-3 text-xs text-pretty text-muted-foreground">
          <span className="font-mono tracking-[0.06em] text-accent-text">
            {tp("unofficialMark")}
          </span>{" "}
          · {tp("unofficialNote")}
        </p>
      </section>
      {b.kind === "exacto" ? (
        <MobileBalance
          barId="balance"
          summary={t("mobileSummary", {
            origin: formatBalanceCredits(b.origin),
            destination: formatBalanceCredits(b.destination),
            sign: SIGN[b.difference.sign],
            difference: formatBalanceCredits(b.difference.value),
            system: b.system,
          })}
          label={t("mobileSee")}
        />
      ) : null}
    </div>
  );
}
