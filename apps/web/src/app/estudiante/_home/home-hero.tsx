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
import { HomeDestinations } from "./home-destinations";
import { HomeJourney } from "./home-journey";
import { HomeSince } from "./home-since";
import { formatCourseList } from "./missing-guides";
import type { StudentHome } from "./types";
import { BUTTON, CARD } from "./ui";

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
      if (
        !details.noneRecommended &&
        (details.uncovered || details.conditional || details.notEvaluated)
      )
        sub.push(t("recommendedNote"));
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

async function NextStepPanel({ home }: { home: StudentHome }) {
  const t = await getTranslations("StudentHomeNextStep");
  const view = nextStepView(home);
  const values =
    view.rule === "plazo_cercano"
      ? { ...view.values, date: formatDate(String(view.values.date)) }
      : view.values;
  const cta = t(`${view.primaryLabel}Cta`);
  const primary = view.primary;
  // The evidence is a bottom sheet on phones: the same marks as the courses
  // of «Tu semestre» open it, instead of jumping to a closed dialog.
  const sheet =
    primary?.kind === "internal" && primary.href.endsWith("#evidencia")
      ? { "data-sheet": "", "data-select": "" }
      : {};
  return (
    <aside
      aria-labelledby="proximo-paso"
      className="flex flex-col justify-center gap-2 bg-accent-soft p-5 sm:p-6"
    >
      <p className="text-xs font-semibold text-accent-text">{t("label")}</p>
      <h2
        id="proximo-paso"
        className="font-display text-lg font-semibold text-balance wrap-break-word text-foreground [font-variant-numeric:lining-nums]"
      >
        {t(`${view.rule}Title`, values)}
      </h2>
      <p className="text-sm text-pretty text-foreground">
        {t(`${view.rule}Body`, values)}
      </p>
      {primary ? (
        <Button asChild className={`mt-2 self-start ${BUTTON}`}>
          {primary.kind === "internal" ? (
            <Link href={primary.href} {...sheet}>
              {cta}
            </Link>
          ) : (
            <a href={primary.href} target="_blank" rel="noopener noreferrer">
              {cta}
              <span className="sr-only"> {t("externalHint")}</span>
            </a>
          )}
        </Button>
      ) : null}
    </aside>
  );
}

/** Greeting and what changed since the last visit, above the main piece. */
export async function HomeGreeting({
  home,
  now,
}: {
  home: StudentHome;
  now: Date;
}) {
  const t = await getTranslations("StudentHome");
  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm text-muted-foreground">
        {t("greeting", { part: greetingFor(now) })}
      </p>
      <HomeSince home={home} now={now} />
    </div>
  );
}

/**
 * Main piece of the student home (M6-19): the headline about the destination
 * in focus, the one next step, the other destinations and the route so far.
 * The next step holds the only primary button of the page.
 */
export async function HomeHero({ home }: { home: StudentHome }) {
  const { title, sub } = await HeadlineText({ headline: headlineFor(home) });
  return (
    <section
      aria-labelledby="titular"
      className={`@container overflow-hidden ${CARD}`}
    >
      <div className="grid @2xl:grid-cols-[minmax(0,1fr)_minmax(260px,36%)]">
        <div className="flex min-w-0 flex-col justify-center gap-3 p-5 sm:p-6 @2xl:p-7">
          <h1
            id="titular"
            className="font-display text-display font-semibold text-balance wrap-break-word text-foreground [font-variant-numeric:lining-nums]"
          >
            {title}
          </h1>
          {sub.length > 0 ? (
            <p className="max-w-[52ch] text-base text-pretty text-muted-foreground">
              {sub.join(" ")}
            </p>
          ) : null}
        </div>
        <NextStepPanel home={home} />
      </div>
      <div className="border-t px-5 py-4 sm:px-6 @2xl:px-7">
        <HomeDestinations home={home} />
      </div>
      <HomeJourney home={home} />
    </section>
  );
}
