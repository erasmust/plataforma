import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Button } from "../../../components/ui/button";
import { requireAccess } from "../../../lib/access";
import { pageAddress } from "../../../lib/return-path";
import { HomeAnalysisWatcher } from "../_home/home-watcher";
import { PAGE } from "../comparar/_explorer/page-class";
import { RememberDestination } from "../shell/remember-destination";
import { OPTIONS_PARAM } from "./_plan/join";
import { loadBalance } from "./_plan/load-balance";
import { loadPlan, PLAN_PATH } from "./_plan/load-plan";
import { PlanScreen } from "./_plan/plan-screen";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentPlan");
  return { title: t("metaTitle") };
}

type PlanPageProps = {
  searchParams: Promise<{
    destino?: string | string[];
    asignatura?: string | string[];
    [OPTIONS_PARAM]?: string | string[];
  }>;
};

export default async function StudentPlanPage({ searchParams }: PlanPageProps) {
  const actor = await requireAccess(
    "student.area.enter",
    pageAddress(PLAN_PATH, await searchParams),
  );
  const t = await getTranslations("StudentPlan");
  return (
    <Suspense
      fallback={
        <div role="status" className={PAGE}>
          <span className="sr-only">{t("loading")}</span>
          <div
            aria-hidden="true"
            className="flex animate-pulse flex-col gap-4 motion-reduce:animate-none"
          >
            <div className="h-[62px] max-w-[460px] rounded-lg bg-stone" />
            <div className="h-2 rounded-sm bg-stone" />
            <div className="h-[430px] rounded-lg bg-soft" />
          </div>
        </div>
      }
    >
      <Plan actor={actor} searchParams={searchParams} />
    </Suspense>
  );
}

const EMPTY = {
  sin_contexto: "/estudiante/contexto",
  sin_destino: "/estudiante/comparar",
  sin_asignaturas: "/estudiante/asignaturas",
} as const;

async function Plan({
  actor,
  searchParams,
}: {
  actor: Awaited<ReturnType<typeof requireAccess>>;
  searchParams: PlanPageProps["searchParams"];
}) {
  const { destino, asignatura, [OPTIONS_PARAM]: options } = await searchParams;
  const plan = await loadPlan(actor, {
    destination: typeof destino === "string" ? destino : null,
    course: typeof asignatura === "string" ? asignatura : null,
  });
  const t = await getTranslations("StudentPlan");
  if (plan.kind !== "plan")
    return (
      <div className={PAGE}>
        <h1 className="font-display text-[24px] leading-[1.22] font-semibold tracking-[-0.03em] text-foreground md:text-[28px]">
          {t("metaTitle")}
        </h1>
        <section className="flex flex-col items-start gap-3 rounded-lg border bg-surface p-5 sm:p-7">
          <h2 className="font-display text-lg font-semibold">
            {t(`${plan.kind}Title`)}
          </h2>
          <p className="max-w-[60ch] text-pretty text-muted-foreground">
            {t(`${plan.kind}Body`)}
          </p>
          <Button asChild>
            <Link href={EMPTY[plan.kind]}>{t(`${plan.kind}Action`)}</Link>
          </Button>
        </section>
      </div>
    );
  const tp = await getTranslations("StudentProposals");
  return (
    <>
      <PlanScreen
        plan={plan}
        balance={await loadBalance(plan)}
        showOptions={options === "1"}
        defaultTitle={tp("defaultTitle", {
          destination: plan.destination.name,
        })}
      />
      <HomeAnalysisWatcher
        watched={plan.watched}
        destinationId={plan.destination.saved ? plan.destination.id : null}
      />
      {/* Also without `destino`: a new or failed analysis must not take the
          student to another semester when the page is drawn again. */}
      {plan.destination.saved ? (
        <RememberDestination
          accountId={actor.userId}
          destinationId={plan.destination.id}
        />
      ) : null}
    </>
  );
}
