import {
  evidenceKey,
  type PlacementEvidence,
  type PlacementScope,
  placementKey,
} from "../../apps/web/src/app/estudiante/placement.ts";

type Offer = PlacementScope & { city: string };

// Fictional grid units only. A map point is never evidence of course availability.
export type CampusLocation = PlacementEvidence & {
  city: string;
  x: number;
  y: number;
  attribution: string;
};

function uniqueIndex<T>(
  values: readonly T[],
  keyOf: (value: T) => string | null,
) {
  const index = new Map<string, T | null>();
  for (const value of values) {
    const key = keyOf(value);
    if (key) index.set(key, index.has(key) ? null : value);
  }
  return index;
}

export function locateOffers(
  offers: readonly Offer[],
  locations: readonly CampusLocation[],
) {
  const rows = uniqueIndex(offers, placementKey);
  const atlas = uniqueIndex(locations, evidenceKey);
  return offers.map((offer) => {
    const key = placementKey(offer);
    const point = key && rows.get(key) ? atlas.get(key) : null;
    const location =
      point?.city.trim() &&
      point.city === offer.city &&
      point.attribution.trim() &&
      Number.isFinite(point.x) &&
      Number.isFinite(point.y)
        ? point
        : null;
    return { offer, location };
  });
}
