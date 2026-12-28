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
  /** It dates the application, as the call window or as its own milestone. */
  application?: true;
};

function isApplication(key: string) {
  return key === "solicitud" || key === "application";
}

type EvidenceIdentity = Pick<
  CallDeadline,
  "sourceUrl" | "sourceQuote" | "startsAt" | "endsAt"
>;

function sameEvidence(a: EvidenceIdentity, b: EvidenceIdentity) {
  return (
    a.sourceUrl === b.sourceUrl &&
    a.sourceQuote === b.sourceQuote &&
    a.startsAt === b.startsAt &&
    a.endsAt === b.endsAt
  );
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
  if (
    (start || end) &&
    call.callSourceQuote?.trim() &&
    call.callSourceUrl?.trim()
  ) {
    const window: CallDeadline & { applicationWindow?: boolean } = {
      key: "application",
      applicationWindow: true,
      label: callTitle,
      startsAt: start,
      endsAt: end,
      sourceUrl: call.callSourceUrl,
      sourceQuote: call.callSourceQuote,
    };
    if (!events.some((d) => isApplication(d.key) && sameEvidence(d, window)))
      events.unshift(window);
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
    if (!entries.some((other) => sameEvidence(other, evidence)))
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
    for (const { step, evidence, conflict } of callSteps(call)) {
      // One sourced closure per step in Home. Never count down a disputed date.
      if (mode === "summary" && conflict) continue;
      // When an explicit application milestone matches the call window without
      // conflict, prefer it in summarised views instead of repeating the window.
      const explicit =
        step === "application" &&
        !conflict &&
        evidence.some(
          (d) =>
            !d.applicationWindow &&
            d.startsAt === call.applicationOpensAt &&
            d.endsAt === call.applicationClosesAt,
        );
      const scoped = explicit
        ? evidence.filter((d) => !d.applicationWindow)
        : evidence;
      const first = scoped[0];
      if (!first) continue;
      const entries =
        mode === "summary" ? [scoped.find((d) => d.endsAt) ?? first] : scoped;
      for (const [index, d] of entries.entries()) {
        const key = d.applicationWindow
          ? `${callId}:window`
          : `${callId}:${d.key}:${d.startsAt ?? ""}:${d.endsAt ?? ""}${index ? `:${index}` : ""}`;
        result.push({
          ...d,
          key,
          conflict,
          callTitle: call.callTitle,
          ...(step === "application" ? { application: true as const } : {}),
        });
      }
    }
  }
  return result;
}
