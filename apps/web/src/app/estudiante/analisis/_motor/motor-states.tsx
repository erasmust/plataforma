import { getTranslations } from "next-intl/server";
import type { MotorRule } from "./blocks";
import { RuleList } from "./motor-blocks";

/**
 * States of the Motor around the blocks (M6-09, block 4; ficha section 5):
 * the skeleton while it analyses, the failed note and the checks that apply
 * to the whole proposal.
 */

function Bone({ className }: { className: string }) {
  return (
    <div
      className={`rounded-sm bg-stone motion-safe:animate-pulse ${className}`}
    />
  );
}

/** Steps and blocks in the same places, so nothing jumps when they arrive. */
export async function MotorSkeleton() {
  return (
    <div className="flex flex-col gap-7">
      <div aria-hidden="true" className="flex flex-col gap-7">
        <div className="flex gap-3 overflow-hidden sm:grid sm:grid-cols-5">
          {[0, 1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="flex w-[78%] shrink-0 flex-col gap-2.5 rounded-xl border bg-surface px-4 py-3.5 sm:w-auto"
            >
              <Bone className="h-6 w-5" />
              <Bone className="h-4 w-[70%]" />
              <Bone className="h-3 w-full" />
              <Bone className="h-3 w-[80%]" />
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-start gap-7">
          <div className="flex min-w-0 flex-[1_1_330px] flex-col gap-2.5">
            <Bone className="h-6 w-24" />
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="flex flex-col gap-2 rounded-xl border bg-surface px-4 py-3.5"
              >
                <Bone className="h-3 w-20" />
                <Bone className="h-4 w-[75%]" />
                <Bone className="h-3 w-[55%]" />
              </div>
            ))}
          </div>
          <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-4 rounded-[14px] border bg-surface p-6">
            <Bone className="h-3 w-20" />
            <Bone className="h-7 w-[70%]" />
            <div className="grid gap-3 sm:grid-cols-2">
              <Bone className="h-28 w-full rounded-xl" />
              <Bone className="h-28 w-full rounded-xl" />
            </div>
            <Bone className="h-24 w-full rounded-xl" />
          </div>
        </div>
      </div>
    </div>
  );
}

export async function MotorFailed() {
  const t = await getTranslations("StudentMotorChanges");
  return (
    <p className="rounded-xl border border-status-unconfirmed-border bg-status-unconfirmed-bg px-5 py-4 text-sm text-pretty text-status-unconfirmed">
      {t("failed")}
    </p>
  );
}

const eyebrow = "font-data text-xs tracking-[0.08em] text-label uppercase";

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
  const tb = await getTranslations("StudentMotorBlocks");
  const te = await getTranslations("StudentHomeEvidence");
  return (
    <section
      aria-labelledby="propuesta-completa"
      className="flex flex-col overflow-hidden rounded-xl border bg-surface"
    >
      <h2
        id="propuesta-completa"
        className={`bg-background px-5 py-2.5 ${eyebrow}`}
      >
        {t("proposalTitle")}
      </h2>
      {rules.length > 0 ? (
        <div className="grid gap-x-4 gap-y-1.5 border-t border-stone px-5 py-3 text-[13px] sm:grid-cols-[150px_minmax(0,1fr)]">
          <h3 className="font-sans text-[13px] font-semibold">
            {t("proposalRules")}
          </h3>
          <RuleList rules={rules} />
        </div>
      ) : null}
      {doubts.length > 0 ? (
        <div className="grid gap-x-4 gap-y-1.5 border-t border-stone px-5 py-3 text-[13px] sm:grid-cols-[150px_minmax(0,1fr)]">
          <h3 className="font-sans text-[13px] font-semibold">
            {t("generalDoubts")}
          </h3>
          <ul className="flex flex-col gap-1.5">
            {doubts.map((d) => (
              <li key={d.key} className="leading-normal text-foreground">
                {d.message}{" "}
                {d.href ? (
                  <a
                    href={d.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-sm font-medium text-accent-text underline underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {tb("sourceLink")}
                    <span className="sr-only"> {te("externalHint")}</span>
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
