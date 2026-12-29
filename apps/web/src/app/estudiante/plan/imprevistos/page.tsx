import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Button } from "../../../../components/ui/button";
import { requireAccess } from "../../../../lib/access";
import { pageAddress } from "../../../../lib/return-path";
import { PAGE } from "../../comparar/_explorer/page-class";
import { planHref } from "../_plan/join";
import { FallbackScreen } from "./_fallback/fallback-screen";
import { FALLBACK_PATH } from "./_fallback/href";
import { loadFallback } from "./_fallback/load-fallback";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentFallback");
  return { title: t("title") };
}

type FallbackPageProps = {
  searchParams: Promise<{
    destino?: string | string[];
    cae?: string | string[];
    con?: string | string[];
  }>;
};

export default async function StudentFallbackPage({
  searchParams,
}: FallbackPageProps) {
  const actor = await requireAccess(
    "student.area.enter",
    pageAddress(FALLBACK_PATH, await searchParams),
  );
  const t = await getTranslations("StudentFallback");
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
            <div className="h-[430px] rounded-lg bg-soft" />
          </div>
        </div>
      }
    >
      <Fallback actor={actor} searchParams={searchParams} />
    </Suspense>
  );
}

const EMPTY = {
  sin_contexto: "/estudiante/contexto",
  sin_destino: "/estudiante/comparar",
  sin_asignaturas: "/estudiante/asignaturas",
} as const;

async function Fallback({
  actor,
  searchParams,
}: {
  actor: Awaited<ReturnType<typeof requireAccess>>;
  searchParams: FallbackPageProps["searchParams"];
}) {
  const { destino, cae, con } = await searchParams;
  const one = (value: typeof cae) => (typeof value === "string" ? value : null);
  const loaded = await loadFallback(actor, {
    destination: one(destino),
    course: one(cae),
    alternative: one(con),
  });
  if (loaded.kind === "imprevistos") return <FallbackScreen loaded={loaded} />;
  const t = await getTranslations("StudentFallback");
  const tp = await getTranslations("StudentPlan");
  const empty =
    loaded.kind === "sin_uniones"
      ? {
          title: t("emptyTitle"),
          body: t("emptyBody", { destination: loaded.destination.name }),
          action: t("emptyAction"),
          href: planHref(loaded.destination.id),
        }
      : {
          title: tp(`${loaded.kind}Title`),
          body: tp(`${loaded.kind}Body`),
          action: tp(`${loaded.kind}Action`),
          href: EMPTY[loaded.kind],
        };
  return (
    <div className={PAGE}>
      <h1 className="font-display text-[24px] leading-[1.22] font-semibold tracking-[-0.03em] text-foreground md:text-[28px]">
        {t("title")}
      </h1>
      <section className="flex flex-col items-start gap-3 rounded-lg border bg-surface p-5 sm:p-7">
        <h2 className="font-display text-lg font-semibold">{empty.title}</h2>
        <p className="max-w-[60ch] text-pretty text-muted-foreground">
          {empty.body}
        </p>
        <Button asChild>
          <Link href={empty.href}>{empty.action}</Link>
        </Button>
      </section>
    </div>
  );
}
