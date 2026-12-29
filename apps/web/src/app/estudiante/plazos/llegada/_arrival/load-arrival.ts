import type { Actor } from "@ea/identity";
import { listInstitutionsByIds } from "@ea/institutions";
import {
  getStudentContext,
  listDestinationInterests,
  listProposalDrafts,
} from "@ea/mobility";
import {
  currentDestination,
  inSavedOrder,
} from "../../../shell/current-destination";
import { rememberedDestination } from "../../../shell/remembered-destination";
import { buildAgenda } from "../../agenda";
import { loadAgenda } from "../../load-agenda";
import {
  arrivalWindow,
  bookingToday,
  chooseSemester,
  housingDates,
  keyDates,
  matchDestination,
  nextDay,
} from "./arrival";
import { type ArrivalPeriod, arrivalData } from "./arrival-data";

/** An academic decision that is still open, from what the student has here. */
export type OpenDecision =
  | { kind: "application"; closes: string }
  | { kind: "admission" }
  | { kind: "noProposal" }
  | { kind: "openBlocks"; open: number; total: number };

/**
 * Everything «Tu llegada» shows, for one of the student's own destinations.
 * It reads the course and semester of the profile and the draft proposal; the
 * journey, the nationality and the health cover are neither asked nor stored.
 */
export async function loadArrival(
  actor: Extract<Actor, { kind: "user" }>,
  asked: { destination: string | null; semester: string | null },
  now = new Date(),
) {
  const agenda = await loadAgenda(actor, now);
  const { today } = agenda;
  if (agenda.state !== "agenda") return { state: agenda.state, today };
  const [profile, interests, drafts, remembered] = await Promise.all([
    getStudentContext(actor),
    listDestinationInterests(actor),
    listProposalDrafts(actor),
    rememberedDestination(actor.userId),
  ]);
  if (!profile.ok || !profile.context)
    throw new Error("Cannot read student context");
  if (!interests.ok) throw new Error("Cannot read studied destinations");
  if (!drafts.ok) throw new Error("Cannot read proposals");
  const { academicYear, period: planned } = profile.context;
  if (!academicYear) return { state: "profile" as const, today };

  const saved = inSavedOrder(interests.interests).map(
    (i) => i.destinationInstitutionId,
  );
  // An address may only choose among the student's own destinations.
  const id =
    saved.find((s) => s === asked.destination) ??
    currentDestination({ remembered, saved, latest: () => null });
  if (!id) return { state: "destinations" as const, today };
  const institutions = new Map(
    (await listInstitutionsByIds(saved)).map((i) => [i.id, i]),
  );
  const institution = institutions.get(id);
  if (!institution) throw new Error("Cannot read the destination");

  const period: ArrivalPeriod =
    asked.semester === "S1" || asked.semester === "S2"
      ? asked.semester
      : planned === "S2"
        ? "S2"
        : "S1";
  const application = buildAgenda(agenda.destinations, today, id).upcoming.find(
    (e) => e.application && e.end,
  )?.end;
  const draft = drafts.drafts
    .filter((d) => d.destinationInstitutionId === id)
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
  const total = draft?.blocks.length ?? 0;
  const open =
    draft?.blocks.filter((b) => b.status !== "recomendada").length ?? 0;
  const decisions: OpenDecision[] = [
    ...(application
      ? [{ kind: "application" as const, closes: application }]
      : []),
    { kind: "admission" },
    ...(total === 0
      ? [{ kind: "noProposal" as const }]
      : open > 0
        ? [{ kind: "openBlocks" as const, open, total }]
        : []),
  ];
  const base = {
    state: "arrival" as const,
    today,
    accountId: actor.userId,
    academicYear,
    period,
    /** Leaving in the first semester for the whole course. */
    wholeYear: planned === "anual" && period === "S1",
    periodUnknown: planned === "desconocido",
    institution: {
      id,
      name: institution.name,
      country: institution.country,
      website: institution.website,
    },
    options: saved.flatMap((s) => {
      const name = institutions.get(s)?.name;
      return name ? [{ id: s, name }] : [];
    }),
    decisions,
  };

  const destination = matchDestination(arrivalData, institution);
  if (!destination) return { ...base, destination: null };
  const choice = chooseSemester(destination, academicYear, period);
  const housing = housingDates(
    arrivalData,
    destination,
    academicYear,
    period,
    today,
  );
  return {
    ...base,
    destination,
    choice,
    dates:
      choice.state === "none"
        ? null
        : keyDates(arrivalData, choice.semester, today),
    window: arrivalWindow({
      choice,
      data: arrivalData,
      contractStart: housing.contract?.from ?? null,
      today,
    }),
    housing,
    booking: bookingToday(housing),
    next: nextDay({ choice, data: arrivalData, housing, today }),
  };
}

export type LoadedArrival = Extract<
  Awaited<ReturnType<typeof loadArrival>>,
  { state: "arrival" }
>;
export type KnownArrival = Extract<LoadedArrival, { choice: unknown }>;
