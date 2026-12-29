import type { Actor } from "@ea/identity";
import { getTranslations } from "next-intl/server";
import { type AlertView, alertsView } from "../_home/alerts";
import { artFor } from "../_home/art";
import { getStudentHome } from "../_home/get-student-home";
import { type SinceItem, sinceLastVisit } from "../_home/since";
import type { StudentHome } from "../_home/types";
import type { SearchIndex } from "./commands";
import { rememberedDestination } from "./remembered-destination";
import { searchIndex } from "./search-index";

export type SidebarProposal = {
  destination: string;
  href: string;
  image: string | null;
  /** `changes`: the draft has something no version keeps yet. */
  state: "draft" | "changes" | "saved";
  version: number;
};

/** The proposal in focus and the notices, at the foot of the sidebar (M6-24). */
export type SidebarLive = {
  accountId: string;
  /** The destination in focus when the menu was drawn. */
  current: string | null;
  /** That of each saved destination, or null for the ones without it. */
  proposals: Record<string, SidebarProposal | null>;
  /** Destinations saved and, among them, the finalists. */
  saved: number;
  finalists: number;
  /** What asks for something, whatever the next step of the home is. */
  now: AlertView[];
  /** News since the previous visit that ask for nothing. */
  news: SinceItem[];
};

export function sidebarLive(home: StudentHome, accountId: string): SidebarLive {
  const proposalOf = ({
    institutionId,
    name,
  }: StudentHome["destinations"][number]): SidebarProposal | null => {
    const own = home.proposals?.find((p) => p.destinationId === institutionId);
    return own
      ? {
          destination: name,
          href: `/estudiante/propuestas/${own.draftId}`,
          image: artFor(name),
          state: !own.version
            ? "draft"
            : own.hasUnversionedChanges
              ? "changes"
              : "saved",
          version: own.version ?? 0,
        }
      : null;
  };
  return {
    accountId,
    current: home.focus.destinationId,
    proposals: Object.fromEntries(
      home.destinations.map((d) => [d.institutionId, proposalOf(d)]),
    ),
    saved: home.destinations.length,
    finalists: home.destinations.filter((d) => d.finalist).length,
    // The home leaves out the alert that is its next step; here nothing is.
    now: alertsView({ ...home, nextStep: { rule: "anadir_destinos" } }),
    // Changed guides and near dates are already above.
    news: (sinceLastVisit(home)?.items ?? []).filter(
      (item) => item.kind === "analizado" || item.kind === "fallido",
    ),
  };
}

/** What the frame of every page has from one single read of the home. */
export type FrameLive = SidebarLive & { search: SearchIndex };

/** Never breaks the frame: without data the foot simply has none. */
export async function loadSidebarLive(actor: Actor): Promise<FrameLive | null> {
  if (actor.kind !== "user") return null;
  try {
    const [home, t, status] = await Promise.all([
      rememberedDestination(actor.userId).then((remembered) =>
        getStudentHome(actor, { remembered }),
      ),
      getTranslations("StudentCommands"),
      getTranslations("StudentHomeEvidence"),
    ]);
    return {
      ...sidebarLive(home, actor.userId),
      search: searchIndex(home, t, status),
    };
  } catch (error) {
    console.error(
      "Sidebar data could not be loaded",
      error instanceof Error ? error.name : "unknown",
    );
    return null;
  }
}
