import { getActor } from "@ea/identity";
import { getPublicDegree, listInstitutionsByIds } from "@ea/institutions";
import { getStudentContext } from "@ea/mobility";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { CommandPaletteProvider } from "./shell/command-palette";
import {
  type StudentContextSummary,
  summarizeStudentContext,
} from "./shell/context-summary";
import { studentNavigation } from "./shell/navigation";
import { StudentMain } from "./shell/student-main";
import { StudentSidebar } from "./shell/student-sidebar";

/**
 * Reads the context shown in the sidebar. Access to each page is still
 * decided by `requireAccess` in its page.tsx (layouts do not re-run on
 * client navigation); here a visitor or a user without permission simply
 * gets no summary.
 */
async function loadContextSummary(): Promise<StudentContextSummary | null> {
  const actor = await getActor(await headers());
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

export default async function StudentLayout({
  children,
}: {
  children: ReactNode;
}) {
  const context = await loadContextSummary();
  const navigation = studentNavigation(context?.degreePath);
  return (
    <CommandPaletteProvider navigation={navigation}>
      <div className="min-h-screen lg:flex">
        <StudentSidebar context={context} navigation={navigation} />
        <StudentMain
          course={
            context?.academicYear
              ? { academicYear: context.academicYear, period: context.period }
              : null
          }
        >
          {children}
        </StudentMain>
      </div>
    </CommandPaletteProvider>
  );
}
