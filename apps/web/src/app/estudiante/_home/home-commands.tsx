import { getTranslations } from "next-intl/server";
import { RegisterCommands } from "../shell/command-palette";
import { type Command, cellCommands } from "../shell/commands";
import { searchIndex } from "../shell/search-index";
import type { StudentHome } from "./types";

/**
 * What the student home adds to the command palette (M6-07): its actions,
 * destinations, courses and each course in each destination. Built from the
 * same `StudentHome` the page shows, so the palette never reads anything
 * else; every command is a link the page already has.
 */
export async function HomeCommands({ home }: { home: StudentHome }) {
  const t = await getTranslations("StudentCommands");
  if (home.state === "sin_contexto") {
    return (
      <RegisterCommands
        commands={[
          {
            id: "action:complete-profile",
            group: "acciones",
            label: t("completeProfile"),
            href: "/estudiante/contexto",
          },
        ]}
      />
    );
  }
  if (home.state === "sin_asignaturas") {
    const commands: Command[] = [];
    if (home.originCatalogAvailable !== false) {
      commands.push({
        id: "action:choose-courses",
        group: "acciones",
        label: t("chooseCourses"),
        href: "/estudiante/asignaturas",
      });
    }
    return <RegisterCommands commands={commands} />;
  }
  if (home.state === "sin_destinos") {
    return (
      <RegisterCommands
        commands={[
          {
            id: "action:explore",
            group: "acciones",
            label: t("exploreDestinations"),
            href: "/estudiante/comparar",
          },
          {
            id: "action:edit-courses",
            group: "acciones",
            label: t("editCourses"),
            href: "/estudiante/asignaturas",
          },
        ]}
      />
    );
  }
  const status = await getTranslations("StudentHomeEvidence");
  const focus = home.destinations.find(
    (d) => d.institutionId === home.focus.destinationId,
  );
  const commands: Command[] = [];

  if (home.proposal && focus)
    commands.push({
      id: "action:draft",
      group: "acciones",
      label: t("openDraft", { destination: focus.name }),
      href: `/estudiante/propuestas/${home.proposal.draftId}`,
    });
  for (const d of home.destinations)
    if (!d.analysis)
      commands.push({
        id: `action:analyze:${d.institutionId}`,
        group: "acciones",
        label: t("analyze", { destination: d.name }),
        href: "/estudiante/analisis",
      });

  const own = searchIndex(home, t, status);
  commands.push(
    ...own.commands,
    ...cellCommands(own, (names) => t("cell", names)),
  );

  return <RegisterCommands commands={commands} />;
}
