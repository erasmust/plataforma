import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { Button } from "../../../components/ui/button";
import { DestinationArt } from "./destination-art";
import { doneFacts, factMessage } from "./facts";
import {
  formatCredits,
  type Headline,
  headlineFor,
  type NextStepView,
  nextStepView,
  resultDetails,
} from "./hero";
import { HomeDestinations } from "./home-destinations";
import { HomePhases } from "./home-phases";
import { formatCourseList } from "./missing-guides";
import type { StudentHome } from "./types";
import { BUTTON, CARD, INLINE_LINK } from "./ui";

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
      return {
        title: t("analizando", { destination: headline.destination }),
        sub: [t("analizandoSub", { others: String(headline.others) })],
      };
    case "sin_comparar": {
      const outdated = String(headline.outdated);
      return {
        title: t("sin_comparar", {
          destination: headline.destination,
          outdated,
        }),
        sub: [t("sin_compararSub", { outdated })],
      };
    }
    case "fallido":
    case "fuera_plan":
    case "plan_desconocido":
      return {
        title: t(headline.kind, { destination: headline.destination }),
        sub: [t(`${headline.kind}Sub`)],
      };
    case "sin_candidatas":
      return {
        title: t("sin_candidatas", {
          destination: headline.destination,
          total: formatCredits(headline.total),
        }),
        sub: [
          t(headline.needsReview ? "resultadoReviewSub" : "sin_candidatasSub"),
        ],
      };
    case "sin_guias_destino":
      return {
        title: t(headline.kind, { destination: headline.destination }),
        sub: [
          t(
            headline.needsReview
              ? "resultadoReviewSub"
              : "sin_guias_destinoSub",
          ),
        ],
      };
    case "sistemas_distintos":
      return {
        title: t(headline.kind, { destination: headline.destination }),
        sub: [
          t(`${headline.kind}Sub`, { partial: String(headline.partial) }),
          ...(headline.needsReview ? [t("resultadoReviewSub")] : []),
        ],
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
            system: headline.system,
            courses: listFormat.format(headline.uncoveredTitles),
          }),
        );
      if (details.conditional)
        sub.push(
          t("conditional", {
            credits: formatCredits(headline.conditional),
            system: headline.system,
          }),
        );
      if (details.notEvaluated)
        sub.push(
          t("notEvaluated", {
            credits: formatCredits(headline.notEvaluated),
            system: headline.system,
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

/** What is already done with the destination, with its dates. */
async function Facts({ home }: { home: StudentHome }) {
  const facts = doneFacts(home);
  if (facts.length === 0) return null;
  const t = await getTranslations("StudentHomeFacts");
  return (
    <ul
      aria-label={t("label")}
      className="mt-3 text-sm text-pretty text-muted-foreground"
    >
      {facts.map((fact, index) => {
        const { key, values } = factMessage(fact);
        return (
          <li key={fact.kind} className="inline">
            {t(key, values)}
            {index < facts.length - 1 ? (
              <span aria-hidden="true"> · </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The next step, said once in the whole page. The link of its button covers
 * the box, so all of it leads to the exact place.
 */
async function NextStep({
  view,
  analysisHref,
}: {
  view: NextStepView;
  analysisHref: string | null;
}) {
  const [t, tDest] = await Promise.all([
    getTranslations("StudentHomeNextStep"),
    getTranslations("StudentHomeDestinations"),
  ]);
  const action = t(`${view.primaryLabel}Cta`);
  // The evidence is a bottom sheet on phones: the same marks as the courses
  // of «Tu semestre» open it, instead of jumping to a closed dialog.
  const sheet = view.href.endsWith("#evidencia")
    ? { "data-sheet": "", "data-select": "" }
    : {};
  // It can name a destination: long names take more lines, never a cut.
  return (
    <div className="relative mt-4 flex flex-col rounded-[8px] bg-soft p-3.5 transition-colors hover:bg-tint @max-[600px]/home:mt-3 @max-[600px]/home:p-3">
      <p className="text-xs font-semibold text-accent-text">{t("label")}</p>
      <h2 className="mt-0.5 text-body leading-[1.45] font-semibold wrap-break-word text-foreground">
        {t(`${view.rule}Title`, view.values)}
      </h2>
      {/* After the button on phones: whole, without pushing it off the screen. */}
      <p className="mt-1 text-sm text-pretty text-muted-foreground @max-[600px]/home:order-last @max-[600px]/home:mt-2.5">
        {t(`${view.rule}Body`, view.values)}
      </p>
      <div className="mt-3 flex flex-wrap gap-2 @max-[600px]/home:mt-2">
        <Button
          asChild
          className={`h-auto max-w-full py-1.5 text-center whitespace-normal wrap-anywhere after:absolute after:inset-0 after:rounded-[8px] ${BUTTON}`}
        >
          <Link href={view.href} {...sheet}>
            {view.elsewhere
              ? t("ctaElsewhere", {
                  action,
                  destination: view.values.destination ?? "",
                })
              : action}
          </Link>
        </Button>
        {analysisHref && analysisHref !== view.href ? (
          // Above the link that covers the box.
          <Button
            asChild
            variant="outline"
            className={`relative z-1 ${BUTTON}`}
          >
            <Link href={analysisHref}>{tDest("openAnalysis")}</Link>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Main piece of the student home (M6-24): the headline about the destination
 * in focus, the next step, what is done with it, the other destinations, the
 * drawing of the city and the phases. It holds the only primary button.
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
  const analysisHref = focus?.analysis
    ? `/estudiante/analisis/${focus.analysis.id}`
    : null;
  return (
    <section
      aria-labelledby="titular"
      className={`flex flex-col overflow-hidden ${CARD}`}
    >
      <div className="grid min-h-[264px] @max-[600px]/home:min-h-0 @min-[600px]/home:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] @min-[1000px]/home:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="min-w-0 self-center px-7 py-[26px] @max-[1000px]/home:px-5 @max-[600px]/home:px-[18px] @max-[600px]/home:py-4">
          {home.focusReason ? (
            <p className="mb-1.5 text-xs font-semibold text-accent-text">
              {t(`focus_${home.focusReason}`)}
            </p>
          ) : null}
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
          <NextStep view={next} analysisHref={analysisHref} />
          <Facts home={home} />
          {focus?.notSaved ? (
            <p className="mt-1.5 text-sm text-muted-foreground">
              {t("notSaved", { destination: focus.name })}{" "}
              <Link
                href={`/estudiante/comparar?${new URLSearchParams({ destino: focus.institutionId })}`}
                className={INLINE_LINK}
              >
                {t("saveIt")}
              </Link>
            </p>
          ) : null}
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
