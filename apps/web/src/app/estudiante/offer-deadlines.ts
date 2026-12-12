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

/** Calls can be shared across agreements and destinations. Keep each event's own evidence. */
export function offerDeadlines(offers: readonly OfferCall[]): OfferDeadline[] {
  const calls = new Map(offers.map((o) => [o.callId, o]));
  const result: OfferDeadline[] = [];
  for (const [callId, call] of calls) {
    const {
      applicationOpensAt: start,
      applicationClosesAt: end,
      callTitle,
    } = call;
    // The existing fixtures use both keys. Date equality alone cannot identify
    // an application: corrections and other steps can close on the same day.
    const explicit = call.callDeadlines.some(
      (d) =>
        (d.key === "solicitud" || d.key === "application") &&
        d.startsAt === start &&
        d.endsAt === end,
    );
    if (
      (start || end) &&
      !explicit &&
      call.callSourceQuote?.trim() &&
      call.callSourceUrl?.trim()
    ) {
      result.push({
        key: `${callId}:window`,
        label: callTitle,
        callTitle,
        applicationWindow: true,
        startsAt: start,
        endsAt: end,
        sourceUrl: call.callSourceUrl,
        sourceQuote: call.callSourceQuote,
      });
    }
    const seen = new Set<string>();
    for (const d of call.callDeadlines) {
      const key = `${callId}:${d.key}:${d.startsAt ?? ""}:${d.endsAt ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({ ...d, key, callTitle });
    }
  }
  return result;
}
