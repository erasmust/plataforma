import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button } from "../../../../components/ui/button";
import { clashText } from "../../_fit/fit-text";
import { DestinationArt } from "../../_home/destination-art";
import { formatAcademicYear, formatCredits } from "../../_home/hero";
import { BlockList } from "../../analisis/_motor/block-list-keys";
import { joinCourses, Option } from "../../analisis/_motor/motor-header";
import { itemFromCurrentEdition } from "../../propuestas/proposal-seed";
import { SentencePart } from "../../shell/sentence-part";
import { STATUS_BAR } from "./join";
import type { LoadedPlan } from "./load-plan";
import { creditsUnknownReason } from "./plan";
import { JoinButton, PlanActions } from "./plan-actions";
import { PlanAside } from "./plan-aside";
import { PlanTable } from "./plan-table";

const PARTS = [
  "recomendada",
  "condicional",
  "sin_evaluar",
  "desactualizada",
  "otherGuide",
] as const;

/** «Tu semestre en …»: the table, what it adds up to and why. */
export async function PlanScreen({
  plan,
  defaultTitle,
}: {
  plan: LoadedPlan;
  defaultTitle: string;
}) {
  const t = await getTranslations("StudentPlan");
  const tf = await getTranslations("StudentFit");
  const { view, draft, context, destination } = plan;
  const year = draft?.academicYear ?? context.academicYear;
  const open = (draft?.blocks ?? []).filter(
    (b) => b.status !== "recomendada" || view.outdated.includes(b.id),
  ).length;
  const credits = view.credits;
  return (
    <PlanActions
      key={destination.id}
      draft={
        draft
          ? {
              id: draft.id,
              revision: draft.revision,
              title: draft.title,
              academicYear: draft.academicYear,
              period: draft.period,
              blocks: draft.blocks,
              doubts: draft.doubts,
            }
          : null
      }
      empty={{
        destinationInstitutionId: destination.id,
        title: defaultTitle,
        academicYear: context.academicYear,
        period: context.period,
      }}
      saved={destination.saved}
      analysisId={plan.analysis?.id ?? null}
      selected={view.origins.find((o) => o.selected)?.key ?? null}
      origins={plan.originEditions.map(itemFromCurrentEdition)}
      destinations={plan.destinationEditions.map(itemFromCurrentEdition)}
    >
      <div className="@container/page">
        <div className="min-h-[calc(100dvh-52px)] bg-surface @min-[980px]/page:grid @min-[980px]/page:grid-cols-[minmax(0,1fr)_372px] lg:min-h-dvh">
          <div className="@container/plan flex min-w-0 flex-col px-4 pt-5 sm:px-7 lg:px-9 lg:pt-7">
            <header className="flex flex-wrap items-center gap-x-[18px] gap-y-3">
              <span className="hidden h-[62px] w-[78px] shrink-0 overflow-hidden rounded-lg @min-[620px]/plan:block">
                <DestinationArt name={destination.name} />
              </span>
              <div className="min-w-0 flex-[1_1_300px]">
                {/* The panel holds a list, which an <h1> cannot. */}
                {/* biome-ignore lint/a11y/useSemanticElements: see above */}
                <div
                  role="heading"
                  aria-level={1}
                  className="font-display text-[24px] leading-[1.22] font-semibold tracking-[-0.03em] wrap-break-word text-foreground md:text-[28px]"
                >
                  {t.rich("title", {
                    place: () => (
                      <SentencePart
                        label={t("destinationPanel")}
                        value={destination.name}
                        closeOn={destination.id}
                        className="w-[320px]"
                      >
                        <BlockList
                          label={t("destinationPanel")}
                          className="flex flex-col"
                        >
                          {plan.destinations.map((d) => (
                            <Option
                              key={d.id}
                              href={d.href}
                              current={d.current}
                              title={d.name}
                              detail={t("destinationBlocks", {
                                count: d.blocks,
                              })}
                            />
                          ))}
                        </BlockList>
                      </SentencePart>
                    ),
                  })}
                </div>
                <p className="text-pretty text-muted-foreground">
                  {t("facts", {
                    period: draft?.period ?? context.period,
                    year: year ? formatAcademicYear(year) : "no",
                  })}{" "}
                  <Link
                    href="/estudiante/asignaturas"
                    className="rounded-sm underline underline-offset-4 hover:text-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {t("changeCourses")}
                  </Link>
                </p>
              </div>
              <p className="flex flex-col text-sm text-muted-foreground @min-[620px]/plan:items-end">
                {credits ? (
                  <>
                    <span className="text-base">
                      <span className="mr-1 font-display text-[30px] leading-none font-semibold tracking-[-0.045em] text-foreground tabular-nums md:text-[40px]">
                        {formatCredits(credits.joined)}
                      </span>{" "}
                      {t("ofCredits", {
                        total: formatCredits(credits.total),
                        system: credits.system,
                      })}
                    </span>
                    <span>
                      {PARTS.filter((s) => credits[s] !== "0")
                        .map((s) =>
                          t(`credits_${s}`, {
                            credits: formatCredits(credits[s]),
                          }),
                        )
                        .join(" · ") || t("credits_none")}
                    </span>
                  </>
                ) : (
                  <span className="max-w-[24ch] text-pretty">
                    {t("creditsUnknown", {
                      reason: creditsUnknownReason(view.origins),
                    })}
                  </span>
                )}
              </p>
            </header>
            <div
              aria-hidden="true"
              className="mt-[18px] grid auto-cols-fr grid-flow-col gap-1"
            >
              {view.origins
                .filter((o) => !o.outside && !o.otherEdition)
                .map((o) => (
                  <span
                    key={o.key}
                    className={`h-[7px] rounded-[2px] ${o.status ? STATUS_BAR[o.status] : "bg-stone"}`}
                  />
                ))}
            </div>
            <div className="flex flex-1 flex-col pt-6">
              <PlanTable
                view={view}
                origin={plan.originName}
                destination={destination.name}
              />
            </div>
            <footer className="-mx-4 mt-[22px] flex flex-wrap items-center gap-2.5 border-t bg-surface px-4 py-3.5 sm:-mx-7 sm:px-7 lg:-mx-9 lg:pr-40 lg:pl-9 @min-[980px]/page:sticky @min-[980px]/page:bottom-0 @min-[980px]/page:z-10">
              <p className="flex-[1_1_260px] text-pretty text-muted-foreground">
                {[
                  t("left", { count: view.loose }),
                  open > 0 ? t("open", { count: open }) : null,
                  view.destinationCredits === "repetida"
                    ? t("destinationRepeated")
                    : view.destinationCredits
                      ? t("destinationSum", {
                          credits: formatCredits(
                            view.destinationCredits.amount,
                          ),
                          system: view.destinationCredits.system,
                        })
                      : null,
                ]
                  .filter(Boolean)
                  .join(" ")}
              </p>
              {view.leftOut.length > 0 ? (
                <p className="basis-full text-sm text-pretty wrap-break-word">
                  {t("leftOut", {
                    button: String(view.completion.length > 0),
                    count: view.leftOut.length,
                    courses: joinCourses(
                      view.leftOut.map(
                        (b) =>
                          `${joinCourses(b.titles)} (${clashText(b.clashes, b.stay, tf).join(", ")})`,
                      ),
                    ),
                  })}
                </p>
              ) : null}
              {view.completion.length > 0 ? (
                <JoinButton
                  blockIds={view.completion}
                  courses=""
                  variant={draft ? "outline" : "default"}
                >
                  {t("complete")}
                </JoinButton>
              ) : null}
              {draft ? (
                <Button
                  asChild
                  className="h-auto min-h-11 md:pointer-fine:min-h-9"
                >
                  <Link href={`/estudiante/propuestas/${draft.id}`}>
                    {t("seeProposal")}
                  </Link>
                </Button>
              ) : null}
            </footer>
          </div>
          <PlanAside plan={plan} />
        </div>
      </div>
    </PlanActions>
  );
}
