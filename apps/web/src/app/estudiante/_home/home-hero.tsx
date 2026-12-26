import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { Button } from "../../../components/ui/button";
import {
  formatCredits,
  greetingFor,
  type Headline,
  headlineFor,
  nextStepView,
  resultDetails,
} from "./hero";
import { HomeSince } from "./home-since";
import { formatCourseList } from "./missing-guides";
import type { StudentHome } from "./types";

const listFormat = new Intl.ListFormat("es", {
  style: "long",
  type: "conjunction",
});
const dateFormat = new Intl.DateTimeFormat("es", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

function formatDate(isoDate: string): string {
  const time = Date.parse(`${isoDate.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(time) ? isoDate : dateFormat.format(time);
}

/** Highlighted figure inside the headline (canvas: accent, tabular numbers). */
function Figure({ children }: { children: ReactNode }) {
  return (
    <span className="text-accent-text [font-variant-numeric:lining-nums_tabular-nums]">
      {children}
    </span>
  );
}

/** Destination in focus inside the headline (canvas Main: accent). */
function Place({ children }: { children: ReactNode }) {
  return <span className="text-accent-text">{children}</span>;
}

/** Bookmark of the brand on the next-step card (decorative). */
function Bookmark() {
  return (
    <svg
      width="22"
      height="30"
      viewBox="0 0 30 40"
      aria-hidden="true"
      className="absolute -top-px right-[22px]"
    >
      <path d="M0 0h28v39l-14-8.4L0 39z" style={{ fill: "var(--action)" }} />
      <path d="M20 0l8 8h-8z" style={{ fill: "var(--art)" }} />
    </svg>
  );
}

async function HeadlineText({ headline }: { headline: Headline }) {
  const t = await getTranslations("StudentHomeHeadline");
  const num = (chunks: ReactNode) => <Figure>{chunks}</Figure>;
  const dest = (chunks: ReactNode) => <Place>{chunks}</Place>;
  switch (headline.kind) {
    case "sin_contexto":
    case "sin_asignaturas":
    case "sin_destinos":
      // The three steps below («Empieza aquí») say what each one needs.
      return { title: t("primeraVisita"), sub: [t("primeraVisitaSub")] };
    case "sin_analisis":
      return {
        title: t("sin_analisis", { destination: headline.destination }),
        sub: [t("sin_analisisSub", { coverage: headline.coverage })],
      };
    case "sin_guias":
      return {
        title: t("sin_guias", {
          destination: headline.destination,
          courses: formatCourseList(headline.courses),
          count: headline.courses.length,
        }),
        sub: [t("sin_guiasSub", { count: headline.courses.length })],
      };
    case "analizando":
    case "fallido":
    case "fuera_plan":
    case "sin_comparar":
      return {
        title: t(headline.kind, { destination: headline.destination }),
        sub: [t(`${headline.kind}Sub`)],
      };
    case "parcial":
      return {
        title: t.rich("parcial", {
          destination: headline.destination,
          notEvaluated: formatCredits(headline.notEvaluated),
          total: formatCredits(headline.total),
          num,
          dest,
        }),
        sub: [t("parcialSub")],
      };
    case "resultado": {
      const details = resultDetails(headline);
      const values = {
        destination: headline.destination,
        recommended: formatCredits(headline.recommended),
        total: formatCredits(headline.total),
        num,
        dest,
      };
      if (headline.needsReview)
        return {
          title: t.rich("resultadoReview", values),
          sub: [t("resultadoReviewSub")],
        };
      // Canvas Main order: what is left to cover, then what is conditional.
      const sub: string[] = [];
      if (details.uncovered)
        sub.push(
          t("uncovered", {
            credits: formatCredits(headline.uncovered),
            courses: listFormat.format(headline.uncoveredTitles),
          }),
        );
      if (details.conditional)
        sub.push(
          t("conditional", { credits: formatCredits(headline.conditional) }),
        );
      if (details.notEvaluated)
        sub.push(
          t("notEvaluated", {
            credits: formatCredits(headline.notEvaluated),
          }),
        );
      if (sub.length === 0 && !details.noneRecommended)
        sub.push(t("allCovered"));
      return {
        title: details.noneRecommended
          ? t.rich("resultadoNone", {
              destination: headline.destination,
              dest,
            })
          : t.rich("resultado", values),
        sub,
      };
    }
  }
}

async function NextStepCard({ home }: { home: StudentHome }) {
  const t = await getTranslations("StudentHomeNextStep");
  const view = nextStepView(home);
  const values =
    view.rule === "plazo_cercano"
      ? { ...view.values, date: formatDate(String(view.values.date)) }
      : view.values;
  const cta = t(`${view.primaryLabel}Cta`);
  return (
    <aside
      aria-labelledby="proximo-paso"
      className="relative flex max-w-[440px] flex-[1_1_300px] flex-col gap-2 overflow-hidden rounded-lg border bg-surface px-[22px] pt-5 pb-[18px]"
    >
      <Bookmark />
      <p className="font-data text-xs tracking-[0.08em] text-label uppercase">
        {t("label")}
      </p>
      <h2
        id="proximo-paso"
        className="pr-8 font-display text-xl leading-tight font-semibold text-balance text-foreground [font-variant-numeric:lining-nums]"
      >
        {t(`${view.rule}Title`, values)}
      </h2>
      <p className="text-[13.5px] text-pretty text-muted-foreground">
        {t(`${view.rule}Body`, values)}
      </p>
      {view.primary ? (
        <div className="mt-1.5 flex flex-wrap gap-2">
          <Button asChild className="min-h-10 rounded-[9px] px-4">
            {view.primary.kind === "internal" ? (
              <Link href={view.primary.href}>{cta}</Link>
            ) : (
              <a
                href={view.primary.href}
                target="_blank"
                rel="noopener noreferrer"
              >
                {cta}
                <span className="sr-only"> {t("externalHint")}</span>
              </a>
            )}
          </Button>
        </div>
      ) : null}
    </aside>
  );
}

/**
 * Block 1 of the student home (M6-04): where the student is, the headline
 * about the destination in focus and the one next step (canvas InicioV2).
 */
export async function HomeHero({
  home,
  now,
}: {
  home: StudentHome;
  now: Date;
}) {
  const t = await getTranslations("StudentHome");
  const headline = headlineFor(home);
  const { title, sub } = await HeadlineText({ headline });
  return (
    <section
      aria-labelledby="titular"
      className="flex flex-wrap items-end gap-8"
    >
      <div className="flex min-w-0 flex-[999_1_480px] flex-col gap-3.5">
        <p className="text-[15px] text-muted-foreground">
          {t("greeting", { part: greetingFor(now) })}
        </p>
        <h1
          id="titular"
          className="max-w-[19em] font-display text-[clamp(30px,3.6vw,48px)] leading-[1.12] font-semibold tracking-[-0.01em] text-balance text-foreground [font-variant-numeric:lining-nums]"
        >
          {title}
        </h1>
        {sub.length > 0 ? (
          <p className="max-w-[34em] font-display text-[clamp(18px,1.6vw,22px)] leading-[1.4] text-pretty text-ink-2 [font-variant-numeric:lining-nums]">
            {sub.join(" ")}
          </p>
        ) : null}
        <HomeSince home={home} now={now} />
      </div>
      <NextStepCard home={home} />
    </section>
  );
}
