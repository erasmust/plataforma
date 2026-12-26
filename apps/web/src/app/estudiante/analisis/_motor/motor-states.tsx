import { getTranslations } from "next-intl/server";
import type { MotorRule } from "./blocks";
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

/** The list and the detail in their places, so nothing jumps on arrival. */
export function MotorSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex flex-wrap items-start gap-x-10 gap-y-8"
    >
      <div className="flex min-w-0 flex-[1_1_270px] flex-col gap-3">
        <Bone className="h-6 w-36" />
        <Bone className="h-2 w-full" />
        <div className="flex flex-col divide-y rounded-lg border bg-surface">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex flex-col gap-2 px-4 py-3">
              <Bone className="h-3 w-[55%]" />
              <Bone className="h-4 w-[75%]" />
              <Bone className="h-3 w-[40%]" />
            </div>
          ))}
        </div>
      </div>
      <div className="hidden min-w-0 flex-[999_1_540px] flex-col gap-7 md:flex">
        <div className="flex flex-col gap-3">
          <Bone className="h-6 w-28" />
          <Bone className="h-8 w-[60%]" />
          <Bone className="h-4 w-[85%]" />
        </div>
        <div className="grid grid-cols-2 gap-10 rounded-lg border p-5">
          <Bone className="h-44 w-full" />
          <Bone className="h-44 w-full" />
        </div>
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
}: {
  rules: MotorRule[];
  doubts: { key: string; message: string; href: string | null }[];
}) {
  if (rules.length === 0 && doubts.length === 0) return null;
  const t = await getTranslations("StudentMotorChanges");
  return (
    <section
      aria-labelledby="propuesta-completa"
      className="flex flex-col gap-4 border-t pt-7"
    >
      <h2
        id="propuesta-completa"
        className="font-display text-lg font-semibold text-foreground"
      >
        {t("proposalTitle")}
      </h2>
      <div className="grid gap-x-10 gap-y-6 [grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr))]">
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
