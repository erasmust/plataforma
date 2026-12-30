import { getStudentContext } from "@ea/mobility";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { requireAccess } from "../../lib/access";
import { FAILED_LINK_PATH } from "../../lib/failed-link";
import { DEFAULT_NEXT_PATH } from "../../lib/safe-redirect";
import { ErasmoChips } from "./_erasmo/erasmo-button";
import { homeSuggestions } from "./_erasmo/suggestions";
import { getStudentHome } from "./_home/get-student-home";
import { HomeActivity } from "./_home/home-activity";
import { HomeCommands } from "./_home/home-commands";
import { HomeDeadlines } from "./_home/home-deadlines";
import { HomeEvidence } from "./_home/home-evidence";
import { HomeHero } from "./_home/home-hero";
import { HomeInteractions } from "./_home/home-interactions";
import { HomeMonth } from "./_home/home-month";
import { HomeNews } from "./_home/home-news";
import { HomeOnboarding } from "./_home/home-onboarding";
import { HomePreferences } from "./_home/home-preferences";
import { HomeNotice, HomeProposal } from "./_home/home-proposal";
import { HomeSaved } from "./_home/home-saved";
import { HomeSemester } from "./_home/home-semester";
import { HomeSkeleton } from "./_home/home-skeleton";
import { HomeTodo } from "./_home/home-todo";
import { HomeVisitRecorder } from "./_home/home-visit-recorder";
import { HomeAnalysisWatcher } from "./_home/home-watcher";
import { deadlineMarks } from "./_home/proposal";
import { watchedAnalyses } from "./_home/watch";
import { StudentWelcome } from "./contexto/welcome/student-welcome";
import { CommandBar } from "./shell/command-palette";
import {
  RememberDestination,
  ShowDestination,
} from "./shell/remember-destination";
import { rememberedDestination } from "./shell/remembered-destination";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Student");
  return { title: t("metaTitle") };
}

function single(value: string | string[] | undefined): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Student home (M6-04, composition of M6-24). `?destino=` and `?asignatura=`
 * only choose among the student's own destinations and courses (getStudentHome
 * ignores the rest). The search and the preferences go first, then the main
 * piece with the result and the one next step, the semester beside what is
 * waiting, the saved destinations and the latest activity. The evidence of a
 * course opens over the page. The month, the dates and the proposal go in the
 * side column; on phones, the dates and the proposal follow the main piece. A
 * student without courses or destinations gets HomeOnboarding instead, and one
 * without a profile, the welcome (M6-26). The data streams in behind a
 * skeleton; client feedback lives in HomeInteractions.
 */
type Query = Promise<{
  destino?: string | string[];
  asignatura?: string | string[];
  perfil?: string | string[];
  asignaturas?: string | string[];
  /** Added by a confirmation link that did not work. */
  error?: string | string[];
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
  const asked = single(query.destino);
  const [home, tOnboarding] = await Promise.all([
    getStudentHome(
      actor,
      {
        destinationId: asked,
        courseId: single(query.asignatura),
        remembered: await rememberedDestination(actor.userId),
        // The menu and Erasmo only know the saved ones.
        unsaved: true,
      },
      now,
    ),
    getTranslations("StudentHomeOnboarding"),
  ]);
  // Deleted in another tab after the page checked it.
  if (home.state === "sin_contexto")
    return <FirstVisit accountId={actor.userId} />;
  const focusSaved = !home.destinations.some((d) => d.notSaved);
  const onboarding =
    home.state === "sin_asignaturas" || home.state === "sin_destinos";
  const coursesParam = single(query.asignaturas);
  const coursesSaved = coursesParam === "guardadas";
  const coursesCleared = coursesParam === "vaciadas";
  return (
    <HomeInteractions
      className={
        onboarding
          ? "mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-4 pt-6 pb-28 sm:px-7 lg:pt-[22px] lg:pb-24"
          : "@container/home"
      }
    >
      {onboarding ? (
        <HomeOnboarding
          home={home}
          profileSaved={single(query.perfil) === "guardado"}
          coursesSaved={coursesSaved}
          coursesCleared={coursesCleared}
        />
      ) : (
        <div className="grid min-h-screen @min-[820px]/home:grid-rows-[auto_auto_1fr] @min-[820px]/home:grid-cols-[minmax(0,1fr)_276px] @min-[1000px]/home:grid-cols-[minmax(0,1fr)_316px] beside-erasmo:grid-cols-1 beside-erasmo:grid-rows-none">
          <div className="mx-auto flex w-full max-w-[1240px] min-w-0 flex-col gap-5 px-4 pt-4 max-sm:gap-4 sm:px-5 sm:pt-[22px] @min-[1000px]/home:px-7">
            {coursesSaved ? (
              <Alert role="status">
                <AlertTitle>{tOnboarding("coursesSavedHeading")}</AlertTitle>
                <AlertDescription>
                  {tOnboarding("coursesSavedBody")}
                </AlertDescription>
              </Alert>
            ) : null}
            <CommandBar />
            {/* Erasmo would answer about another destination. */}
            {focusSaved ? <ErasmoChips items={homeSuggestions(home)} /> : null}
            <HomePreferences home={home} />
            <HomeNews home={home} />
            <HomeHero home={home} />
          </div>
          {/* On phones the dates and the proposal go right after the main piece. */}
          <div className="grid content-start gap-[30px] border-y bg-surface px-4 sm:px-5 pt-[26px] pb-8 max-sm:mt-4 max-sm:gap-4 max-sm:py-4 @min-[600px]/home:@max-[820px]/home:mt-5 @min-[820px]/home:row-span-3 @min-[600px]/home:grid-cols-2 @min-[820px]/home:grid-cols-1 @min-[820px]/home:border-y-0 @min-[820px]/home:border-l @min-[1000px]/home:px-[22px] beside-erasmo:row-span-1 beside-erasmo:grid-cols-2 beside-erasmo:grid-rows-[auto_1fr] @min-[600px]/home:@max-[820px]/home:grid-rows-[auto_1fr] beside-erasmo:mt-5 beside-erasmo:border-y beside-erasmo:border-l-0 lg:pb-10">
            <HomeMonth today={home.asOf} marks={deadlineMarks(home)} />
            <HomeDeadlines home={home} />
            <HomeProposal home={home} />
          </div>
          <div className="mx-auto flex w-full max-w-[1240px] min-w-0 flex-col gap-5 px-4 pt-5 pb-5 max-sm:gap-4 max-sm:pt-4 max-sm:pb-0 sm:px-5 @min-[1000px]/home:px-7">
            <div className="grid gap-5 @min-[1130px]/home:grid-cols-[minmax(0,1.32fr)_minmax(0,1fr)]">
              <HomeSemester home={home} now={now} />
              <HomeTodo home={home} />
            </div>
            <HomeSaved home={home} />
            <HomeActivity home={home} />
            <HomeEvidence home={home} now={now} />
          </div>
          <div className="mx-auto w-full max-w-[1240px] px-4 pt-4 pb-28 sm:px-5 lg:pb-24 @min-[1000px]/home:px-7">
            <HomeNotice />
          </div>
        </div>
      )}
      {onboarding ? <HomeNotice /> : null}
      <HomeAnalysisWatcher
        watched={watchedAnalyses(home)}
        destinationId={home.focus.destinationId}
      />
      {asked && asked === home.focus.destinationId ? (
        <RememberDestination accountId={actor.userId} destinationId={asked} />
      ) : home.focus.destinationId ? (
        <ShowDestination
          accountId={actor.userId}
          destinationId={home.focus.destinationId}
        />
      ) : null}
      <HomeCommands home={home} />
      <HomeVisitRecorder />
    </HomeInteractions>
  );
}

function FirstVisit({ accountId }: { accountId: string }) {
  return (
    <div className="mx-auto w-full max-w-[1240px] px-4 pt-5 pb-28 sm:px-7 lg:pt-7 lg:pb-24">
      <StudentWelcome accountId={accountId} />
      <HomeVisitRecorder />
    </div>
  );
}

export default async function EstudiantePage({
  searchParams,
}: {
  searchParams: Query;
}) {
  const { error } = await searchParams;
  const actor = await requireAccess(
    "student.area.enter",
    error === undefined ? DEFAULT_NEXT_PATH : FAILED_LINK_PATH,
  );
  // Before the skeleton: a first visit never sees the home it does not have.
  const profile = await getStudentContext(actor);
  if (profile.ok && !profile.context)
    return <FirstVisit accountId={actor.userId} />;
  return (
    <Suspense fallback={<HomeSkeleton />}>
      <HomeContent actor={actor} searchParams={searchParams} />
    </Suspense>
  );
}
