import { sumExactCredits } from "@ea/engine";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "../../../components/ui/alert";
import { Button } from "../../../components/ui/button";
import { formatAcademicYear, formatCredits } from "./hero";
import { CheckMark, HomeLazo } from "./home-lazo";
import type { StudentHome } from "./types";
import { BLOCK_TITLE, TEXT_LINK } from "./ui";

function ArrowIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="M3 8h10M9.5 4.5 13 8l-3.5 3.5" />
    </svg>
  );
}

/**
 * First-visit, post-profile and post-courses onboarding on `/estudiante`
 * (M6-12 #220 and M6-13 #221).
 *
 * - `sin_contexto`: «Construye tu perfil» with a single primary action
 *   («Completar mi perfil») that opens `/estudiante/contexto`, paired with the
 *   three-step route («Perfil», «Asignaturas», «Destinos»).
 * - `sin_asignaturas`: profile completed, with «Elegir asignaturas» opening
 *   `/estudiante/asignaturas` when accredited published editions exist for the
 *   student's degree/plan, or an honest availability explanation otherwise.
 * - `sin_destinos`: profile and origin courses saved, showing the verifiable
 *   selection summary, «Explorar destinos» (`/estudiante/comparar`) as primary
 *   action and «Editar selección» (`/estudiante/asignaturas`).
 */
export async function HomeOnboarding({
  home,
  profileSaved,
  coursesSaved = false,
  coursesCleared = false,
}: {
  home: StudentHome;
  profileSaved: boolean;
  coursesSaved?: boolean;
  coursesCleared?: boolean;
}) {
  if (
    home.state !== "sin_contexto" &&
    home.state !== "sin_asignaturas" &&
    home.state !== "sin_destinos"
  ) {
    return null;
  }

  const t = await getTranslations("StudentHomeOnboarding");
  const isProfileStep = home.state === "sin_contexto";
  const isCoursesStep = home.state === "sin_asignaturas";
  const isDestinationsStep = home.state === "sin_destinos";
  const catalogAvailable = home.originCatalogAvailable !== false;
  const activeStepIndex = isProfileStep ? 0 : isCoursesStep ? 1 : 2;

  const profileSummary = home.context
    ? [
        home.context.institutionName,
        home.context.degreeName,
        home.context.academicYear
          ? formatAcademicYear(home.context.academicYear)
          : null,
        t("period", { value: home.context.period }),
      ]
        .filter((part): part is string => Boolean(part))
        .join(" · ")
    : "";

  const originCourses = home.origin?.courses ?? [];
  const originCreditsText = (() => {
    if (!isDestinationsStep || originCourses.length === 0) return null;
    const bySystem = new Map<string, string[]>();
    let missingCount = 0;
    for (const course of originCourses) {
      if (course.credits !== null && course.creditsSystem !== null) {
        const list = bySystem.get(course.creditsSystem) ?? [];
        list.push(course.credits);
        bySystem.set(course.creditsSystem, list);
      } else {
        missingCount += 1;
      }
    }
    const parts = [...bySystem.entries()]
      .sort(([left], [right]) => {
        if (left === right) return 0;
        if (left === "ECTS") return -1;
        if (right === "ECTS") return 1;
        return left.localeCompare(right, "es");
      })
      .map(([system, values]) =>
        t("destinationsCreditsAmount", {
          value: formatCredits(sumExactCredits(values)),
          system,
        }),
      );
    if (missingCount > 0) {
      parts.push(t("destinationsMissingCredits", { count: missingCount }));
    }
    return parts.length > 0 ? parts.join(" · ") : null;
  })();

  const routeSteps = [
    {
      key: "profile",
      title: t("routeStep1Title"),
      desc: t("routeStep1Desc"),
      gain: t("routeStep1Gain"),
    },
    {
      key: "courses",
      title: t("routeStep2Title"),
      desc: t("routeStep2Desc"),
      gain: t("routeStep2Gain"),
    },
    {
      key: "destinations",
      title: t("routeStep3Title"),
      desc: t("routeStep3Desc"),
      gain: t("routeStep3Gain"),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      {!isProfileStep && profileSaved ? (
        <Alert role="status">
          <AlertTitle>{t("profileSavedHeading")}</AlertTitle>
          <AlertDescription>{t("profileSavedBody")}</AlertDescription>
        </Alert>
      ) : null}

      {isDestinationsStep && coursesSaved ? (
        <Alert role="status">
          <AlertTitle>{t("coursesSavedHeading")}</AlertTitle>
          <AlertDescription>{t("coursesSavedBody")}</AlertDescription>
        </Alert>
      ) : null}

      {isCoursesStep && coursesCleared ? (
        <Alert role="status">
          <AlertTitle>{t("coursesClearedHeading")}</AlertTitle>
          <AlertDescription>{t("coursesClearedBody")}</AlertDescription>
        </Alert>
      ) : null}

      <section
        aria-labelledby="titular"
        className="profile-stage-enter grid grid-cols-1 overflow-hidden rounded-lg border bg-surface md:grid-cols-[1.35fr_1fr]"
      >
        <div className="flex min-w-0 flex-col justify-center p-5 sm:p-8 lg:p-10">
          <p className="text-xs font-semibold text-accent-text">
            {isProfileStep
              ? t("firstKicker")
              : isCoursesStep
                ? t("coursesKicker")
                : t("destinationsKicker")}
          </p>

          {isProfileStep ? (
            <>
              <h1
                id="titular"
                className="mt-2 font-display text-display font-semibold text-balance text-foreground"
              >
                {t("firstTitle")}
              </h1>
              <p className="mt-3 max-w-[46ch] text-base text-pretty text-muted-foreground">
                {t("firstBody")}
              </p>
              <div className="mt-7 flex flex-wrap items-center gap-4">
                <Button asChild className="min-h-11 px-5">
                  <Link href="/estudiante/contexto">
                    <span>{t("firstCta")}</span>
                    <ArrowIcon />
                  </Link>
                </Button>
              </div>
            </>
          ) : isDestinationsStep ? (
            <>
              <h1
                id="titular"
                className="mt-2 font-display text-display font-semibold text-balance text-foreground"
              >
                {t("destinationsTitle")}
              </h1>
              <p className="mt-3 max-w-[50ch] text-base text-pretty text-muted-foreground">
                {originCreditsText
                  ? t("destinationsBodyWithCredits", {
                      count: originCourses.length,
                      credits: originCreditsText,
                    })
                  : t("destinationsBodyCountOnly", {
                      count: originCourses.length,
                    })}
              </p>
              {profileSummary ? (
                <p className="mt-3 text-sm text-ink-2">{profileSummary}</p>
              ) : null}
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Button asChild className="min-h-11 px-5">
                  <Link href="/estudiante/comparar">
                    <span>{t("destinationsCta")}</span>
                    <ArrowIcon />
                  </Link>
                </Button>
                <Button asChild variant="outline" className="min-h-11 px-5">
                  <Link href="/estudiante/asignaturas">
                    {t("editSelectionCta")}
                  </Link>
                </Button>
                <Link href="/estudiante/contexto" className={TEXT_LINK}>
                  {t("profileLink")}
                </Link>
              </div>
            </>
          ) : catalogAvailable ? (
            <>
              <h1
                id="titular"
                className="mt-2 font-display text-display font-semibold text-balance text-foreground"
              >
                {t("coursesTitle")}
              </h1>
              <p className="mt-3 max-w-[46ch] text-base text-pretty text-muted-foreground">
                {t("coursesBody")}
              </p>
              {profileSummary ? (
                <p className="mt-3 text-sm text-ink-2">{profileSummary}</p>
              ) : null}
              <div className="mt-7 flex flex-wrap items-center gap-4">
                <Button asChild className="min-h-11 px-5">
                  <Link href="/estudiante/asignaturas">
                    <span>{t("coursesCta")}</span>
                    <ArrowIcon />
                  </Link>
                </Button>
                <Link href="/estudiante/contexto" className={TEXT_LINK}>
                  {t("profileLink")}
                </Link>
              </div>
            </>
          ) : (
            <>
              <h1
                id="titular"
                className="mt-2 font-display text-display font-semibold text-balance text-foreground"
              >
                {t("unavailableTitle")}
              </h1>
              {profileSummary ? (
                <p className="mt-3 text-base text-ink-2">{profileSummary}</p>
              ) : null}
              <div className="mt-5 max-w-[60ch] border-t pt-4">
                <h2 className="font-display text-lg font-semibold text-foreground">
                  {t("unavailableHeading")}
                </h2>
                <p className="mt-1.5 text-sm text-pretty text-muted-foreground">
                  {t("unavailableBody")}
                </p>
              </div>
              <div className="mt-6 flex flex-wrap items-center gap-4">
                <Button asChild variant="outline" className="min-h-11 px-5">
                  <Link href="/estudiante/contexto">{t("profileLink")}</Link>
                </Button>
                <Link href="/estudiante/asignaturas" className={TEXT_LINK}>
                  {t("unavailableCoursesLink")}
                </Link>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-center bg-accent-soft px-6 py-7 sm:p-8">
          <HomeLazo current={activeStepIndex} />
        </div>

        <aside
          aria-labelledby="recorrido"
          className="border-t p-5 sm:p-8 md:col-span-2 lg:px-10"
        >
          <h2 id="recorrido" className={BLOCK_TITLE}>
            {t("routeHeading")}
          </h2>
          <ol className="mt-5 grid gap-x-10 gap-y-6 md:grid-cols-3">
            {routeSteps.map((step, index) => {
              const isDone = index < activeStepIndex;
              const isCurrent = index === activeStepIndex;
              return (
                <li
                  key={step.key}
                  aria-current={isCurrent ? "step" : undefined}
                  className="flex items-start gap-3.5"
                >
                  <span
                    aria-hidden="true"
                    className={`flex size-8 shrink-0 items-center justify-center rounded-full border font-data text-sm font-semibold ${
                      isCurrent
                        ? "border-action bg-action text-on-action"
                        : "border-border-strong bg-surface text-accent-text"
                    }`}
                  >
                    {isDone ? (
                      <svg
                        aria-hidden="true"
                        width="16"
                        height="16"
                        viewBox="0 0 16 16"
                      >
                        <CheckMark />
                      </svg>
                    ) : (
                      index + 1
                    )}
                  </span>
                  <div className="min-w-0">
                    <span className="block font-semibold text-foreground">
                      {step.title}
                      {isDone ? (
                        <span className="sr-only"> {t("routeStepDoneSr")}</span>
                      ) : null}
                    </span>
                    <span className="block text-sm text-muted-foreground">
                      {step.desc}
                    </span>
                    <p className="mt-2 text-sm text-pretty text-foreground">
                      {step.gain}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        </aside>
      </section>
    </div>
  );
}
