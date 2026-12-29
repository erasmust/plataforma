import { httpUrl } from "./alerts";
import type { StudentHome } from "./types";

/**
 * View model of block 5 of the student home (M6-04, ficha 5.6 and 5.7):
 * the proposal of the destination in focus and the next sourced deadlines.
 * Texts live in messages/es.json (StudentHomeProposal, StudentHomeDeadlines).
 */

/** How many version marks fit in the card; older ones are summed up. */
export const VISIBLE_VERSIONS = 4;

export type ProposalView =
  | {
      kind: "propuesta";
      destination: string;
      title: string;
      href: string;
      /** The last few versions, oldest first; the last one is the current. */
      versions: { id: string; number: number }[];
      /** Versions left out before the visible ones. */
      earlier: number;
      latest: { id: string; number: number; createdAt: string } | null;
      unsaved: boolean;
      empty: boolean;
    }
  | {
      kind: "sin_propuesta";
      destination: string;
      createHref: string;
      /** How many other destinations have one. */
      others: number;
    };

export function proposalView(home: StudentHome): ProposalView | null {
  if (home.state !== "en_marcha") return null;
  const focus = home.destinations.find(
    (d) => d.institutionId === home.focus.destinationId,
  );
  if (!focus) return null;
  const p = home.proposal;
  if (!p)
    return {
      kind: "sin_propuesta",
      destination: focus.name,
      createHref: focus.analysis
        ? `/estudiante/propuestas?${new URLSearchParams({ analysisId: focus.analysis.id })}`
        : "/estudiante/propuestas",
      others: home.otherProposals ?? 0,
    };
  const all = p.versions.map((v) => ({ id: v.id, number: v.versionNumber }));
  const last = p.versions.at(-1);
  return {
    kind: "propuesta",
    destination: focus.name,
    title: p.title,
    href: `/estudiante/propuestas/${p.draftId}`,
    versions: all.slice(-VISIBLE_VERSIONS),
    earlier: Math.max(0, all.length - VISIBLE_VERSIONS),
    latest: last
      ? { id: last.id, number: last.versionNumber, createdAt: last.createdAt }
      : null,
    unsaved: p.hasUnversionedChanges,
    empty: p.blockCount === 0,
  };
}

export type DeadlineWhen =
  | { kind: "fecha"; date: string; daysLeft: number }
  | { kind: "desde"; date: string }
  | { kind: "sin_fecha" };

export type DeadlineView = {
  callTitle?: string;
  applicationWindow?: boolean;
  key: string;
  label: string;
  when: DeadlineWhen;
  quote: string;
  href: string | null;
};

export function deadlinesView(home: StudentHome): DeadlineView[] {
  return home.deadlines.map((d) => ({
    key: d.key,
    label: d.label,
    callTitle: d.callTitle,
    applicationWindow: d.applicationWindow,
    when:
      d.endsAt && d.daysLeft !== null
        ? { kind: "fecha", date: d.endsAt, daysLeft: d.daysLeft }
        : d.startsAt
          ? { kind: "desde", date: d.startsAt }
          : { kind: "sin_fecha" },
    quote: d.sourceQuote,
    href: httpUrl(d.sourceUrl),
  }));
}

/** Days to mark in the small calendar, with the name of each deadline. */
export function deadlineMarks(
  home: StudentHome,
): { date: string; label: string }[] {
  return home.deadlines.flatMap((d) =>
    d.endsAt ? [{ date: d.endsAt.slice(0, 10), label: d.label }] : [],
  );
}
