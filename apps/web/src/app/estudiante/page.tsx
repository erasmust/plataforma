import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { requireAccess } from "../../lib/access";
import { getStudentHome } from "./_home/get-student-home";
import { HomeAlerts } from "./_home/home-alerts";
import { HomeCommands } from "./_home/home-commands";
import { HomeDeadlines } from "./_home/home-deadlines";
import { HomeGreeting, HomeHero } from "./_home/home-hero";
import { HomeInteractions } from "./_home/home-interactions";
import { HomeMatrix } from "./_home/home-matrix";
import { HomeOnboarding } from "./_home/home-onboarding";
import { HomeNotice, HomeProposal } from "./_home/home-proposal";
import { HomeSemester } from "./_home/home-semester";
import { HomeSkeleton } from "./_home/home-skeleton";
import { HomeStart } from "./_home/home-start";
import { HomeVisitRecorder } from "./_home/home-visit-recorder";
import { HomeAnalysisWatcher } from "./_home/home-watcher";
import { watchedAnalyses } from "./_home/watch";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Student");
  return { title: t("metaTitle") };
}

function single(value: string | string[] | undefined): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Student home (M6-04, layout of M6-19). `?destino=` and `?asignatura=` only choose among the
 * student's own destinations and courses (getStudentHome ignores the rest).
 * The main piece holds the headline and the next step, with the dates and the
 * proposal beside it, as tall as it is; below, across the page, what is
 * pending and the credits; then the matrix
 * with its evidence, and the fixed notice, always last. A first visit gets
 * HomeOnboarding instead. The data streams in behind a skeleton of the same
 * shape; client feedback lives in HomeInteractions.
 */
type Query = Promise<{
  destino?: string | string[];
  asignatura?: string | string[];
  perfil?: string | string[];
  asignaturas?: string | string[];
}>;

type SignedInActor = Awaited<ReturnType<typeof requireAccess>>;

async function HomeContent({
  actor,
  searchParams,
}: {
  actor: SignedInActor;
  searchParams: Query;
}) {
  const query = await searchParams;
  const now = new Date();
  const [home, tOnboarding] = await Promise.all([
    getStudentHome(
      actor,
      {
        destinationId: single(query.destino),
        courseId: single(query.asignatura),
      },
      now,
    ),
    getTranslations("StudentHomeOnboarding"),
  ]);
  const onboarding =
    home.state === "sin_contexto" ||
    home.state === "sin_asignaturas" ||
    home.state === "sin_destinos";
  const coursesParam = single(query.asignaturas);
  const coursesSaved = coursesParam === "guardadas";
  const coursesCleared = coursesParam === "vaciadas";
  return (
    <HomeInteractions>
      {onboarding ? (
        <HomeOnboarding
          home={home}
          profileSaved={single(query.perfil) === "guardado"}
          coursesSaved={coursesSaved}
          coursesCleared={coursesCleared}
        />
      ) : (
        <>
          {coursesSaved ? (
            <Alert role="status">
              <AlertTitle>{tOnboarding("coursesSavedHeading")}</AlertTitle>
              <AlertDescription>
                {tOnboarding("coursesSavedBody")}
              </AlertDescription>
            </Alert>
          ) : null}
          <HomeGreeting home={home} now={now} />
          <HomeStart home={home} />
          <div className="@container">
            <div className="grid gap-6 @4xl:grid-cols-[minmax(0,1fr)_296px]">
              <HomeHero home={home} />
              <HomeAlerts home={home} className="@4xl:col-span-2" />
              <HomeSemester home={home} now={now} className="@4xl:col-span-2" />
              <div className="grid gap-6 @2xl:grid-cols-[repeat(auto-fit,minmax(300px,1fr))] @4xl:col-start-2 @4xl:row-start-1 @4xl:flex @4xl:flex-col">
                <HomeDeadlines home={home} className="@4xl:grow" />
                <HomeProposal home={home} />
              </div>
            </div>
          </div>
          <HomeMatrix home={home} now={now} />
        </>
      )}
      <HomeNotice />
      <HomeAnalysisWatcher watched={watchedAnalyses(home)} />
      <HomeCommands home={home} />
      <HomeVisitRecorder />
    </HomeInteractions>
  );
}

export default async function EstudiantePage({
  searchParams,
}: {
  searchParams: Query;
}) {
  const actor = await requireAccess("student.area.enter", "/estudiante");
  return (
    <Suspense fallback={<HomeSkeleton />}>
      <HomeContent actor={actor} searchParams={searchParams} />
    </Suspense>
  );
}
