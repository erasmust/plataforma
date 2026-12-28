import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { Button } from "../../../components/ui/button";
import { DestinationArt } from "./destination-art";
import {
  formatCredits,
  type Headline,
  headlineFor,
  nextStepView,
  resultDetails,
} from "./hero";
import { HomeDestinations } from "./home-destinations";
import { HomePhases } from "./home-phases";
import { formatCourseList } from "./missing-guides";
import type { StudentHome } from "./types";
import { BUTTON, CARD } from "./ui";

const listFormat = new Intl.ListFormat("es", {
  style: "long",
  type: "conjunction",
});
/** Figure inside the headline. */
function Figure({ children }: { children: ReactNode }) {
  return (
    <span className="[font-variant-numeric:lining-nums_tabular-nums]">
      {children}
    </span>
  );
}

async function HeadlineText({ headline }: { headline: Headline }) {
  const t = await getTranslations("StudentHomeHeadline");
  const num = (chunks: ReactNode) => <Figure>{chunks}</Figure>;
  const dest = (chunks: ReactNode) => chunks;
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
        sub: [
          t("parcialSub", {
            candidates: formatCredits(headline.notEvaluated),
          }),
        ],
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

/** The one primary button of the page; «Te toca» explains the step. */
async function NextStepButton({ home }: { home: StudentHome }) {
  const t = await getTranslations("StudentHomeNextStep");
  const { primary, primaryLabel } = nextStepView(home);
  if (!primary) return null;
  const cta = t(`${primaryLabel}Cta`);
  // The evidence is a bottom sheet on phones: the same marks as the courses
  // of «Tu semestre» open it, instead of jumping to a closed dialog.
  const sheet =
    primary.kind === "internal" && primary.href.endsWith("#evidencia")
      ? { "data-sheet": "", "data-select": "" }
      : {};
  return (
    <Button asChild className={BUTTON}>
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
  );
}

/**
 * Main piece of the student home (M6-24): the headline about the destination
 * in focus, the next action, the other destinations, the drawing of the city
 * and the phases of the mobility. It holds the only primary button.
 */
export async function HomeHero({ home }: { home: StudentHome }) {
  const [{ title, sub }, t] = await Promise.all([
    HeadlineText({ headline: headlineFor(home) }),
    getTranslations("StudentHomeDestinations"),
  ]);
  const focus = home.destinations.find(
    (d) => d.institutionId === home.focus.destinationId,
  );
  const next = nextStepView(home);
  // A deadline is read in its source, which «Te toca» links: here the button
  // follows what the headline says.
  const deadline = next.rule === "plazo_cercano";
  const nextHref = next.primary?.href;
  const analysisHref = focus?.analysis
    ? `/estudiante/analisis/${focus.analysis.id}`
    : null;
  return (
    <section
      aria-labelledby="titular"
      className={`flex flex-col overflow-hidden ${CARD}`}
    >
      <div className="grid min-h-[264px] @max-[600px]/home:min-h-0 @min-[600px]/home:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] @min-[1000px]/home:grid-cols-[minmax(0,1fr)_minmax(0,1.12fr)]">
        <div className="min-w-0 self-center px-7 py-[26px] @max-[1000px]/home:px-5 @max-[600px]/home:px-[18px] @max-[600px]/home:py-5">
          <h1
            id="titular"
            tabIndex={-1}
            className="font-display text-hero focus:outline-none font-bold text-balance wrap-break-word text-foreground [font-variant-numeric:lining-nums]"
          >
            {title}
          </h1>
          {sub.length > 0 ? (
            <p className="mt-2.5 text-base text-pretty text-muted-foreground">
              {sub.join(" ")}
            </p>
          ) : null}
          <div className="mt-5 flex flex-wrap gap-2">
            {!deadline ? (
              <NextStepButton home={home} />
            ) : focus && !focus.analysis ? (
              <Button asChild className={BUTTON}>
                <Link href="/estudiante/analisis">
                  {t("sin_analisisCta", { destination: focus.name })}
                </Link>
              </Button>
            ) : null}
            {analysisHref && analysisHref !== nextHref ? (
              <Button
                asChild
                variant={deadline ? "default" : "outline"}
                className={BUTTON}
              >
                <Link href={analysisHref}>{t("openAnalysis")}</Link>
              </Button>
            ) : null}
          </div>
          <HomeDestinations home={home} />
        </div>
        <div className="relative overflow-hidden @max-[600px]/home:hidden">
          <div className="absolute inset-0">
            <DestinationArt
              name={focus?.name ?? ""}
              fallback="/images/auth/bled.webp"
            />
          </div>
        </div>
      </div>
      <HomePhases home={home} />
    </section>
  );
}
