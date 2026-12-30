import type { ProposalState } from "@ea/mobility";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { formatCredits } from "../../_home/hero";
import { formatCourseList } from "../../_home/missing-guides";
import { TEXT_ACTION } from "../proposal-ui";
import type { DraftCheck } from "./checks";
import type { ProposalFrame } from "./frame";
import { SaveVersionButton } from "./save-version-button";
import { stateText } from "./state";

/**
 * Frame of «Mis propuestas» (M6-21): one pill per destination, and where the
 * proposal stands with the one main action.
 */

const pill =
  "flex min-h-11 items-center gap-2 rounded-md px-3 text-sm md:pointer-fine:min-h-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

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

/**
 * What the student reads first (M6-21): where the proposal stands, how much of
 * what they chose is in it, and the one main action. On a phone it goes before
 * the document, so that the action is on the first screen.
 */
export async function ProposalSummary({
  frame,
  draftId,
  revision,
  state,
  selection,
  unmet,
  outsideListed,
}: {
  frame: ProposalFrame;
  draftId: string;
  revision: number;
  /** Of what its matches can say today. */
  state: ProposalState;
  selection: Extract<DraftCheck, { kind: "seleccion" }> | undefined;
  /** Checks that are not met, listed below. */
  unmet: number;
  /** «Todavía fuera de la propuesta» is on the page. */
  outsideListed: boolean;
}) {
  const t = await getTranslations("StudentProposalFrame");
  const { name, why } = stateText(
    await getTranslations("StudentProposalState"),
    state,
  );
  const link = `${TEXT_ACTION} self-start`;
  return (
    <section
      id="balance"
      aria-label={t("balanceLabel", { destination: frame.destination })}
      className="flex min-w-0 scroll-mt-24 flex-col gap-4 border-y bg-surface px-4 py-5 sm:px-7 @min-[980px]/page:col-start-2 @min-[980px]/page:row-span-2 @min-[980px]/page:row-start-1 @min-[980px]/page:border-y-0 @min-[980px]/page:border-l @min-[980px]/page:px-[26px] @min-[980px]/page:py-7"
    >
      <div className="flex flex-col gap-1.5">
        <h2 className="font-display text-[21px] leading-[1.25] font-semibold tracking-[-0.02em] text-pretty">
          {name}
        </h2>
        <p className="text-pretty">{why}</p>
        {state.written > 0 ? (
          <a href="#draft-doubts-heading" className={link}>
            {t("doubtsLink")}
          </a>
        ) : null}
        {selection ? (
          <p className="text-pretty text-muted-foreground">
            {selection.verdict === "no_se_puede_comprobar"
              ? t("joinedUnknown")
              : t("joined", {
                  joined: selection.verdict === "cumple" ? "all" : "some",
                  inBlocks: formatCredits(selection.inBlocks),
                  total: formatCredits(selection.total),
                  system: selection.system,
                })}{" "}
            {selection.changed && selection.system
              ? `${t("joinedOtherGuide", {
                  count: selection.changed.titles.length,
                  credits: formatCredits(selection.changed.credits),
                  system: selection.system,
                  courses: formatCourseList(selection.changed.titles),
                })} `
              : null}
            {selection.missing.length === 0 ? null : outsideListed ? (
              <a href="#fuera" className={TEXT_ACTION}>
                {t("leftOutLink")}
              </a>
            ) : (
              t("leftOut", {
                count: selection.missing.length,
                courses: formatCourseList(selection.missing),
              })
            )}
          </p>
        ) : null}
        {unmet > 0 ? (
          <p className="text-pretty text-muted-foreground">
            {t("unmet", { count: unmet })}{" "}
            <a href="#comprobaciones" className={TEXT_ACTION}>
              {t("unmetLink")}
            </a>
          </p>
        ) : null}
      </div>
      {/* The sheet already says that it is a draft and its last version. */}
      <p className="text-sm text-pretty text-muted-foreground">
        {frame.state.kind === "sin_guardar"
          ? t(frame.state.onlyStatuses ? "statusesChanged" : "basedOn", {
              number: frame.state.base,
            })
          : t("state", {
              kind: frame.state.kind,
              number: frame.lastVersion?.number ?? 0,
            })}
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
