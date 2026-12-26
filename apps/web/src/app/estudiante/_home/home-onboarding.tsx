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
import type { StudentHome } from "./types";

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

function CheckIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3.5 8.4l3 3 6-6.4" />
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
    },
    {
      key: "courses",
      title: t("routeStep2Title"),
      desc: t("routeStep2Desc"),
    },
    {
      key: "destinations",
      title: t("routeStep3Title"),
      desc: t("routeStep3Desc"),
    },
  ];

  const linkClass =
    "rounded-sm text-sm font-semibold text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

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
        className="profile-stage-enter grid grid-cols-1 overflow-hidden rounded-[14px] border border-border-strong bg-surface md:grid-cols-[1.38fr_1fr]"
      >
        <div className="flex flex-col justify-center self-center p-6 sm:p-10 lg:p-14">
          <p className="font-data text-xs font-semibold tracking-[0.12em] text-accent-text uppercase">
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
                className="mt-3 font-display text-[clamp(34px,4.2vw,54px)] leading-[1.12] font-medium tracking-[-0.03em] text-balance text-foreground"
              >
                {t("firstTitle")}
              </h1>
              <p className="mt-4 max-w-[46ch] text-base leading-relaxed text-pretty text-muted-foreground">
                {t("firstBody")}
              </p>
              <div className="mt-7 flex flex-wrap items-center gap-4">
                <Button
                  asChild
                  className="min-h-11 rounded-[8px] px-5 text-[15px] font-semibold"
                >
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
                className="mt-3 font-display text-[clamp(34px,4.2vw,54px)] leading-[1.12] font-medium tracking-[-0.03em] text-balance text-foreground"
              >
                {t("destinationsTitle")}
              </h1>
              <p className="mt-4 max-w-[50ch] text-base leading-relaxed text-pretty text-muted-foreground">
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
                <Button
                  asChild
                  className="min-h-11 rounded-[8px] px-5 text-[15px] font-semibold"
                >
                  <Link href="/estudiante/comparar">
                    <span>{t("destinationsCta")}</span>
                    <ArrowIcon />
                  </Link>
                </Button>
                <Button
                  asChild
                  variant="outline"
                  className="min-h-11 rounded-[8px] px-4 text-[15px]"
                >
                  <Link href="/estudiante/asignaturas">
                    {t("editSelectionCta")}
                  </Link>
                </Button>
                <Link href="/estudiante/contexto" className={linkClass}>
                  {t("profileLink")}
                </Link>
              </div>
            </>
          ) : catalogAvailable ? (
            <>
              <h1
                id="titular"
                className="mt-3 font-display text-[clamp(34px,4.2vw,54px)] leading-[1.12] font-medium tracking-[-0.03em] text-balance text-foreground"
              >
                {t("coursesTitle")}
              </h1>
              <p className="mt-4 max-w-[46ch] text-base leading-relaxed text-pretty text-muted-foreground">
                {t("coursesBody")}
              </p>
              {profileSummary ? (
                <p className="mt-3 text-sm text-ink-2">{profileSummary}</p>
              ) : null}
              <div className="mt-7 flex flex-wrap items-center gap-4">
                <Button
                  asChild
                  className="min-h-11 rounded-[8px] px-5 text-[15px] font-semibold"
                >
                  <Link href="/estudiante/asignaturas">
                    <span>{t("coursesCta")}</span>
                    <ArrowIcon />
                  </Link>
                </Button>
                <Link href="/estudiante/contexto" className={linkClass}>
                  {t("profileLink")}
                </Link>
              </div>
            </>
          ) : (
            <>
              <h1
                id="titular"
                className="mt-3 font-display text-[clamp(34px,4.2vw,54px)] leading-[1.12] font-medium tracking-[-0.03em] text-balance text-foreground"
              >
                {t("unavailableTitle")}
              </h1>
              {profileSummary ? (
                <p className="mt-3 text-base text-ink-2">{profileSummary}</p>
              ) : null}
              <div className="mt-5 rounded-[10px] border border-border-strong bg-background p-4">
                <h2 className="font-display text-lg font-medium text-foreground">
                  {t("unavailableHeading")}
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-pretty text-muted-foreground">
                  {t("unavailableBody")}
                </p>
              </div>
              <div className="mt-6 flex flex-wrap items-center gap-4">
                <Button
                  asChild
                  variant="outline"
                  className="min-h-10 rounded-[8px] px-4"
                >
                  <Link href="/estudiante/contexto">{t("profileLink")}</Link>
                </Button>
                <Link href="/estudiante/asignaturas" className={linkClass}>
                  {t("unavailableCoursesLink")}
                </Link>
              </div>
            </>
          )}
        </div>

        <aside
          aria-labelledby="recorrido"
          className="flex flex-col justify-center bg-action p-6 text-on-action sm:p-10 lg:p-12"
        >
          <h2
            id="recorrido"
            className="mb-6 font-display text-[clamp(22px,2.4vw,30px)] leading-[1.15] font-medium text-on-action"
          >
            {t("routeHeading")}
          </h2>
          <ol className="flex flex-col">
            {routeSteps.map((step, index) => {
              const isDone = index < activeStepIndex;
              const isCurrent = index === activeStepIndex;
              const isLast = index === routeSteps.length - 1;
              return (
                <li
                  key={step.key}
                  aria-current={isCurrent ? "step" : undefined}
                  className={`relative flex items-start gap-3.5 ${isLast ? "" : "pb-6"}`}
                >
                  {!isLast ? (
                    <span
                      aria-hidden="true"
                      className="absolute top-[31px] bottom-0 left-[15px] border-l border-art"
                    />
                  ) : null}
                  <span
                    aria-hidden="true"
                    className={`flex size-[31px] shrink-0 items-center justify-center rounded-full border font-data text-[13px] ${
                      isCurrent
                        ? "border-on-action bg-on-action font-semibold text-action"
                        : "border-coral text-on-action"
                    }`}
                  >
                    {isDone ? <CheckIcon /> : index + 1}
                  </span>
                  <div className="min-w-0 pt-0.5">
                    <span className="block font-medium text-on-action">
                      {step.title}
                      {isDone ? (
                        <span className="sr-only"> {t("routeStepDoneSr")}</span>
                      ) : null}
                    </span>
                    <span className="block text-[13px] text-on-action/85">
                      {step.desc}
                    </span>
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
