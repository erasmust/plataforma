import { type Actor, authorize, GLOBAL_RESOURCE } from "@ea/identity";
import { getPublicDegree, listInstitutionsByIds } from "@ea/institutions";
import { getStudentContext } from "@ea/mobility";
import { type ReactNode, Suspense } from "react";
import { PublicFrame } from "../../../components/public-frame";
import { SessionGuard } from "../../../components/session-guard";
import { ErasmoFloat } from "../_erasmo/erasmo-button";
import { ErasmoPanel } from "../_erasmo/erasmo-panel";
import { CommandPaletteProvider } from "./command-palette";
import {
  type StudentContextSummary,
  summarizeStudentContext,
} from "./context-summary";
import { studentNavigation } from "./navigation";
import { loadSidebarLive } from "./sidebar-live";
import { StudentMain } from "./student-main";
import { StudentSidebar } from "./student-sidebar";

/**
 * Reads the context shown in the sidebar. Access to each page is still
 * decided by `requireAccess` in its page.tsx (layouts do not re-run on
 * client navigation); here a visitor or a user without permission simply
 * gets no summary.
 */
async function loadContextSummary(
  actor: Actor,
): Promise<StudentContextSummary | null> {
  if (actor.kind !== "user") return null;
  const result = await getStudentContext(actor);
  if (!result.ok || !result.context) return null;
  const { context } = result;
  const [institutions, degree] = await Promise.all([
    listInstitutionsByIds([context.institutionId]),
    getPublicDegree(context.institutionId, context.degreeId),
  ]);
  return summarizeStudentContext(context, institutions[0], degree);
}

const accountIdOf = (actor: Actor) =>
  actor.kind === "user" ? actor.userId : null;

/** Menu, search and main landmark of the student area. */
export async function StudentFrame({
  actor,
  isPublic = false,
  children,
}: {
  actor: Actor;
  /** Whether the page can also be read without an account. */
  isPublic?: boolean;
  children: ReactNode;
}) {
  // Not awaited: the menu paints first and its foot streams in.
  const live = loadSidebarLive(actor);
  const context = await loadContextSummary(actor);
  const navigation = studentNavigation(context?.degreePath);
  return (
    <SessionGuard accountId={accountIdOf(actor)} isPublic={isPublic}>
      <CommandPaletteProvider navigation={navigation} live={live}>
        <div className="group/frame min-h-screen lg:flex">
          {/* The welcome has no menu, only its own way out (M6-26). */}
          <div className="contents group-has-[[data-welcome]]/frame:hidden">
            <StudentSidebar
              context={context}
              navigation={navigation}
              live={live}
            />
          </div>
          <StudentMain>{children}</StudentMain>
          {actor.kind === "user" ? (
            <div className="contents group-has-[[data-welcome]]/frame:hidden">
              <ErasmoFloat />
              <Suspense fallback={null}>
                <ErasmoPanel accountId={actor.userId} />
              </Suspense>
            </div>
          ) : null}
        </div>
      </CommandPaletteProvider>
    </SessionGuard>
  );
}

/**
 * Frame of the pages students share with other people: students keep their
 * menu; visitors and people who are not students get the public header. It
 * only chooses the frame: the page still checks its own access. Each page draws
 * it with the actor of its request, not a layout: a layout stays as it was on
 * client navigation, with the menu of a session that may have ended elsewhere.
 */
export function SharedPageFrame({
  actor,
  isPublic = false,
  children,
}: {
  actor: Actor;
  /** Whether the page can also be read without an account. */
  isPublic?: boolean;
  children: ReactNode;
}) {
  return authorize(actor, "student.area.enter", GLOBAL_RESOURCE).allowed ? (
    <StudentFrame actor={actor} isPublic={isPublic}>
      {children}
    </StudentFrame>
  ) : (
    <SessionGuard accountId={accountIdOf(actor)} isPublic={isPublic}>
      <PublicFrame>{children}</PublicFrame>
    </SessionGuard>
  );
}
