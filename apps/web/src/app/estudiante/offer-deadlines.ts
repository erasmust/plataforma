import type { DestinationOfferMetadata } from "@ea/engine";
import type { CallDeadline } from "@ea/institutions";

export type OfferCall = Pick<
  DestinationOfferMetadata,
  | "offerId"
  | "callId"
  | "callTitle"
  | "applicationOpensAt"
  | "applicationClosesAt"
  | "callSourceUrl"
  | "callSourceQuote"
  | "callDeadlines"
>;

/** A bookmark can refer to the institution alone. Never infer a preference from order. */
export function resolveOffer<T extends OfferCall>(
  offers: readonly T[],
  savedId: string | null,
) {
  const offer =
    savedId !== null
      ? offers.find((o) => o.offerId === savedId)
      : offers.length === 1
        ? offers[0]
        : undefined;
  const missingOffer = savedId !== null && !offer;
  return {
    offer,
    missingOffer,
    scoped: offer ? [offer] : missingOffer ? [] : offers,
  };
}

export type OfferDeadline = CallDeadline & {
  callTitle: string;
  conflict: boolean;
  applicationWindow?: boolean;
};

function isApplication(key: string) {
  return key === "solicitud" || key === "application";
}

/** Retain the identity of each event before applying any view-specific limit. */
function callEvidence(call: OfferCall) {
  const {
    applicationOpensAt: start,
    applicationClosesAt: end,
    callTitle,
  } = call;
  const events: (CallDeadline & { applicationWindow?: boolean })[] =
    call.callDeadlines.filter((d) => d.sourceQuote.trim());
  // An unrelated step can have the very same interval.
  const explicit = events.some(
    (d) => isApplication(d.key) && d.startsAt === start && d.endsAt === end,
  );
  if (
    (start || end) &&
    !explicit &&
    call.callSourceQuote?.trim() &&
    call.callSourceUrl?.trim()
  ) {
    events.unshift({
      key: "application",
      applicationWindow: true,
      label: callTitle,
      startsAt: start,
      endsAt: end,
      sourceUrl: call.callSourceUrl,
      sourceQuote: call.callSourceQuote,
    });
  }
  return events;
}

export type Evidence = ReturnType<typeof callEvidence>[number];

function distinctDate(evidence: Evidence[], field: "startsAt" | "endsAt") {
  return new Set(evidence.flatMap((d) => (d[field] ? [d[field]] : [])));
}

export function callSteps(call: OfferCall) {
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
  const steps = [];
  for (const [step, evidence] of byStep) {
    const first = evidence[0];
    if (!first) continue;
    const starts = distinctDate(evidence, "startsAt");
    const ends = distinctDate(evidence, "endsAt");
    const start = starts.values().next().value ?? null;
    const end = ends.values().next().value ?? null;
    const conflict =
      starts.size > 1 || ends.size > 1 || Boolean(start && end && start > end);
    steps.push({ step, first, evidence, start, end, conflict });
  }
  return steps;
}

/** Calls can be shared across agreements and destinations. Keep each event's own evidence. */
export function offerDeadlines(
  offers: readonly OfferCall[],
  mode: "evidence" | "summary" = "evidence",
): OfferDeadline[] {
  const calls = new Map(offers.map((o) => [o.callId, o]));
  const result: OfferDeadline[] = [];
  for (const [callId, call] of calls) {
    for (const { evidence, first, conflict } of callSteps(call)) {
      // One sourced closure per step in Home. Never count down a disputed date.
      if (mode === "summary" && conflict) continue;
      const entries =
        mode === "summary"
          ? [evidence.find((d) => d.endsAt) ?? first]
          : evidence;
      for (const [index, d] of entries.entries()) {
        const key = d.applicationWindow
          ? `${callId}:window`
          : `${callId}:${d.key}:${d.startsAt ?? ""}:${d.endsAt ?? ""}${index ? `:${index}` : ""}`;
        result.push({ ...d, key, conflict, callTitle: call.callTitle });
      }
    }
  }
  return result;
}
