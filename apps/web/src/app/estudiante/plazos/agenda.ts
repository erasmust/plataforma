import type { DestinationOfferMetadata } from "@ea/engine";
import {
  callEvidence,
  isApplication,
  type OfferCall,
  resolveOffer,
} from "../offer-deadlines";

type Route = OfferCall &
  Pick<
    DestinationOfferMetadata,
    | "academicYear"
    | "programmeName"
    | "agreementCode"
    | "destinationCentreName"
    | "sourceUrl"
    | "sourceQuote"
  >;
export type AgendaDestination = {
  id: string;
  name: string;
  savedId: string | null;
  offers: readonly Route[];
};
type Scope = {
  destination: string;
  id: string;
  offer: Route;
  alternative: boolean;
};

type Evidence = ReturnType<typeof callEvidence>[number];
export type AgendaEvent = {
  key: string;
  label: string;
  application: boolean;
  date: string | null;
  start: string | null;
  end: string | null;
  conflict: boolean;
  evidence: Evidence[];
  call: Route;
  scope: Scope[];
};

function distinctDate(evidence: Evidence[], field: "startsAt" | "endsAt") {
  return new Set(evidence.flatMap((d) => (d[field] ? [d[field]] : [])));
}

function eventsFor(call: Route, scope: Scope[], today: string): AgendaEvent[] {
  const byStep = new Map<string, Evidence[]>();
  for (const evidence of callEvidence(call)) {
    const step = isApplication(evidence.key) ? "application" : evidence.key;
    const entries = byStep.get(step) ?? [];
    if (
      !entries.some(
        (other) =>
          other.sourceUrl === evidence.sourceUrl &&
          other.sourceQuote === evidence.sourceQuote &&
          other.startsAt === evidence.startsAt &&
          other.endsAt === evidence.endsAt,
      )
    )
      entries.push(evidence);
    byStep.set(step, entries);
  }
  const events: AgendaEvent[] = [];
  for (const [step, evidence] of byStep) {
    const first = evidence[0];
    if (!first) continue;
    const starts = distinctDate(evidence, "startsAt");
    const ends = distinctDate(evidence, "endsAt");
    const start = starts.values().next().value ?? null;
    const end = ends.values().next().value ?? null;
    const conflict =
      starts.size > 1 || ends.size > 1 || Boolean(start && end && start > end);
    // An opening in the past does not establish a closing date.
    const date = conflict ? null : start && start >= today ? start : end;
    events.push({
      key: JSON.stringify([call.callId, step]),
      label: first.label,
      application: Boolean(first.applicationWindow),
      date,
      start: conflict ? null : start,
      end: conflict ? null : end,
      conflict,
      evidence,
      call,
      scope,
    });
  }
  return events;
}

/** Input is already restricted to the signed-in student's interests. A URL may only narrow it. */
export function buildAgenda(
  destinations: readonly AgendaDestination[],
  today: string,
  filter?: string,
) {
  const selected = destinations.find((d) => d.id === filter);
  const calls = new Map<string, Scope[]>();
  const issues: {
    id: string;
    name: string;
    reason: "missing" | "unavailable" | "noDates";
  }[] = [];
  for (const dest of selected ? [selected] : destinations) {
    const { scoped, missingOffer } = resolveOffer(dest.offers, dest.savedId);
    if (!scoped.length) {
      issues.push({
        id: dest.id,
        name: dest.name,
        reason: missingOffer ? "missing" : "unavailable",
      });
      continue;
    }
    const alternative = new Set(scoped.map((o) => o.callId)).size > 1;
    for (const offer of scoped) {
      const entries = calls.get(offer.callId) ?? [];
      entries.push({ destination: dest.name, id: dest.id, offer, alternative });
      calls.set(offer.callId, entries);
    }
  }
  const upcoming: AgendaEvent[] = [];
  const pending: AgendaEvent[] = [];
  const past: AgendaEvent[] = [];
  for (const scope of calls.values()) {
    const call = scope[0]?.offer;
    if (!call) continue;
    const events = eventsFor(call, scope, today);
    if (!events.length) {
      for (const [id, name] of new Map(
        scope.map((s) => [s.id, s.destination]),
      )) {
        issues.push({
          id,
          name: `${name} · ${call.callTitle}`,
          reason: "noDates",
        });
      }
    }
    for (const e of events) {
      if (!e.date) pending.push(e);
      else if (e.date < today) past.push(e);
      else upcoming.push(e);
    }
  }
  const order = (a: AgendaEvent, b: AgendaEvent) =>
    (a.date ?? "").localeCompare(b.date ?? "") ||
    a.label.localeCompare(b.label, "es") ||
    a.key.localeCompare(b.key);
  upcoming.sort(order);
  pending.sort(order);
  past.sort((a, b) => order(b, a));
  return { selected, issues, upcoming, pending, past };
}

/** Monday-first month. Use UTC for arithmetic on ISO calendar days only. */
export function monthGrid(month: string) {
  const start = new Date(`${month}-01T00:00:00Z`);
  const offset = (start.getUTCDay() + 6) % 7;
  const count = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0),
  ).getUTCDate();
  return Array.from({ length: Math.ceil((offset + count) / 7) }, (_, week) =>
    Array.from({ length: 7 }, (_, column) => {
      const day = week * 7 + column + 1 - offset;
      return day < 1 || day > count
        ? null
        : `${month}-${String(day).padStart(2, "0")}`;
    }),
  );
}
