import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button } from "../../../../components/ui/button";
import type { MotorRule } from "./blocks";
import type { MotorHeader } from "./header";
import { DoubtList, RuleList } from "./motor-blocks";

/**
 * States of the Motor around the blocks (M6-09, block 4; ficha section 5):
 * the skeleton while the page loads, the failed note and the checks that apply
 * to the whole proposal.
 */

function Bone({ className }: { className: string }) {
  return (
    <div
      className={`rounded-sm bg-stone motion-safe:animate-pulse ${className}`}
    />
  );
}

/** The question, its answer and the two guides, so nothing jumps on arrival. */
export function MotorSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-[26px]">
      <div className="flex flex-col gap-3">
        <Bone className="h-8 w-[min(100%,460px)]" />
        <Bone className="h-8 w-[min(80%,420px)]" />
      </div>
      <div className="flex flex-col gap-3">
        <Bone className="h-4 w-28" />
        <Bone className="h-9 w-[min(70%,360px)]" />
        <Bone className="h-4 w-[min(90%,560px)]" />
      </div>
      <div className="-mx-4 grid items-center gap-3.5 bg-background p-3.5 sm:mx-0 sm:rounded-xl sm:px-7 sm:py-[26px] lg:grid-cols-2 lg:gap-[150px]">
        <div className="h-56 rounded-md border bg-surface" />
        <div className="h-56 rounded-md border bg-surface" />
      </div>
    </div>
  );
}

export async function MotorFailed() {
  const t = await getTranslations("StudentMotorChanges");
  return (
    <p className="rounded-lg border border-status-unconfirmed-border bg-status-unconfirmed-bg px-5 py-4 text-sm text-pretty text-status-unconfirmed">
      {t("failed")}
    </p>
  );
}

const subtitle = "font-sans text-base font-semibold tracking-normal";

/** Rules and doubts that are not about one block but the whole proposal. */
export async function MotorProposalChecks({
  rules,
  doubts,
  proposal,
}: {
  rules: MotorRule[];
  doubts: { key: string; message: string; href: string | null }[];
  /** Takes the whole analysis to the proposal, or opens the one there is. */
  proposal: MotorHeader["proposal"];
}) {
  if (rules.length === 0 && doubts.length === 0 && !proposal) return null;
  const tm = await getTranslations("StudentMotor");
  const t = await getTranslations("StudentMotorChanges");
  return (
    <section
      aria-labelledby="propuesta-completa"
      className="flex flex-col gap-4 border-t pt-[22px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h2
          id="propuesta-completa"
          className="font-display text-[17px] font-bold text-foreground"
        >
          {t("proposalTitle")}
        </h2>
        {proposal ? (
          <Button
            asChild
            variant="outline"
            className="min-h-11 bg-surface md:pointer-fine:min-h-9"
          >
            <Link href={proposal.href}>
              {tm(
                proposal.kind === "abrir" ? "proposalOpen" : "proposalCreate",
              )}
            </Link>
          </Button>
        ) : null}
      </div>
      <div className="grid gap-x-12 gap-y-6 lg:grid-cols-2">
        {rules.length > 0 ? (
          <div className="flex flex-col gap-3">
            <h3 className={subtitle}>{t("proposalRules")}</h3>
            <RuleList rules={rules} />
          </div>
        ) : null}
        {doubts.length > 0 ? (
          <div className="flex flex-col gap-3">
            <h3 className={subtitle}>{t("generalDoubts")}</h3>
            <DoubtList doubts={doubts} />
          </div>
        ) : null}
      </div>
    </section>
  );
}
