import type { MobilityPeriod } from "@ea/mobility";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { formatBalanceCredits } from "../../_home/destinations";
import { formatAcademicYear, formatCredits } from "../../_home/hero";
import { ProposalExportButton } from "../proposal-export-button";
import type { DraftCheck } from "./checks";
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

export async function ProposalHeader({
  frame,
  period,
}: {
  frame: ProposalFrame;
  period: MobilityPeriod;
}) {
  const t = await getTranslations("StudentProposalFrame");
  return (
    <header className="flex flex-col gap-5">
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
      <div className="flex flex-col gap-2">
        <h1 className="max-w-[26em] font-display text-display font-semibold text-pretty wrap-anywhere text-foreground">
          {frame.title}
        </h1>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
          <span>{frame.destination}</span>
          {frame.academicYear ? (
            <span>{formatAcademicYear(frame.academicYear)}</span>
          ) : null}
          {period !== "desconocido" ? (
            <span>{t("period", { value: period })}</span>
          ) : null}
        </p>
      </div>
    </header>
  );
}

/** Credits of the student's selection with a block; nothing when unknown. */
async function Progress({
  check,
}: {
  check: Extract<DraftCheck, { kind: "seleccion" }> | undefined;
}) {
  if (!check || check.verdict === "no_se_puede_comprobar") return null;
  const t = await getTranslations("StudentProposalFrame");
  const total = Number(check.total);
  const share = total > 0 ? Math.min(1, Number(check.inBlocks) / total) : 0;
  return (
    <div className="flex flex-col gap-2">
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-display text-[26px] leading-tight font-semibold text-foreground">
          {t("progress", {
            inBlocks: formatCredits(check.inBlocks),
            total: formatCredits(check.total),
            system: check.system,
          })}
        </span>
        <span className="text-sm text-muted-foreground">
          {t("progressLabel")}
        </span>
      </p>
      <div
        aria-hidden="true"
        className="h-2 overflow-hidden rounded-full border border-border-strong bg-stone"
      >
        <div
          className="h-full bg-accent-text"
          style={{ width: `${share * 100}%` }}
        />
      </div>
    </div>
  );
}

export async function ProposalSummary({
  frame,
  checks,
  draftId,
  revision,
}: {
  frame: ProposalFrame;
  checks: readonly DraftCheck[];
  draftId: string;
  revision: number;
}) {
  const t = await getTranslations("StudentProposalFrame");
  const tp = await getTranslations("StudentProposals");
  const b = frame.balance;
  const figure = "font-data font-semibold whitespace-nowrap";
  return (
    <section
      id="balance"
      aria-label={t("balanceLabel", { destination: frame.destination })}
      className="@container rounded-lg border bg-surface p-5"
    >
      <div className="grid gap-5 @xl:grid-cols-[minmax(0,1fr)_auto] @xl:gap-x-10">
        <div className="flex min-w-0 flex-col gap-4">
          <Progress check={checks.find((c) => c.kind === "seleccion")} />
          {b.kind === "exacto" ? (
            <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm [font-variant-numeric:tabular-nums]">
              <div>
                <dt className="text-muted-foreground">{t("origin")}</dt>
                <dd className={figure}>
                  {t("credits", {
                    value: formatBalanceCredits(b.origin),
                    system: b.system,
                  })}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("destination")}</dt>
                <dd className={figure}>
                  {t("credits", {
                    value: formatBalanceCredits(b.destination),
                    system: b.system,
                  })}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("difference")}</dt>
                <dd
                  className={`${figure} ${DIFFERENCE_TEXT[b.difference.sign]}`}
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
            <p className="text-sm text-pretty text-ink-2">
              {t(b.kind === "vacio" ? "balanceEmpty" : "balanceMixed")}
            </p>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-3 border-t pt-5 @xl:w-64 @xl:border-t-0 @xl:pt-0">
          <p className="text-sm text-pretty">
            <span className="font-semibold text-foreground">
              {t("state", {
                kind: frame.state.kind,
                number:
                  frame.state.kind === "guardado" ? frame.state.version : 0,
              })}
            </span>
            {frame.state.kind === "sin_guardar" ? (
              <span className="block text-muted-foreground">
                {t("basedOn", { number: frame.state.base })}
              </span>
            ) : null}
          </p>
          <div className="grid gap-2 [&_button]:w-full">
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
              <p className="text-sm text-pretty text-muted-foreground">
                {t("pdfNeedsVersion")}
              </p>
            )}
          </div>
        </div>
        <p className="border-t pt-4 text-xs text-pretty text-muted-foreground @xl:col-span-2">
          <span className="font-semibold text-foreground">
            {tp("unofficialMark")}
          </span>{" "}
          · {tp("unofficialNote")}
        </p>
      </div>
    </section>
  );
}
