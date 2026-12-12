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
  applicationWindow?: boolean;
};

export function isApplication(key: string) {
  return key === "solicitud" || key === "application";
}

/** Retain the identity of each event before applying any view-specific limit. */
export function callEvidence(call: OfferCall) {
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

/** Calls can be shared across agreements and destinations. Keep each event's own evidence. */
export function offerDeadlines(offers: readonly OfferCall[]): OfferDeadline[] {
  const calls = new Map(offers.map((o) => [o.callId, o]));
  const result: OfferDeadline[] = [];
  for (const [callId, call] of calls) {
    const seen = new Set<string>();
    for (const d of callEvidence(call)) {
      const key = d.applicationWindow
        ? `${callId}:window`
        : `${callId}:${d.key}:${d.startsAt ?? ""}:${d.endsAt ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({ ...d, key, callTitle: call.callTitle });
    }
  }
  return result;
}
