import {
  evidenceKey,
  hasEvidenceText,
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

type OfferRow = { offer: Offer; location: CampusLocation | null };

type ProjectedPoint = {
  key: string;
  row: OfferRow;
  x: number;
  y: number;
};

const clusterRadius = 40;

function projectPoints(rows: readonly OfferRow[], scale: number) {
  const points: ProjectedPoint[] = [];
  for (const row of rows) {
    if (!row.location) continue;

    const key = placementKey(row.offer);
    const x = row.location.x * scale;
    const y = row.location.y * scale;
    if (!key || !Number.isFinite(x) || !Number.isFinite(y)) return null;

    points.push({ key, row, x, y });
  }
  return points.sort((a, b) => {
    if (a.key === b.key) return 0;
    return a.key < b.key ? -1 : 1;
  });
}

function groupNearbyPoints(points: readonly ProjectedPoint[]) {
  const remaining = new Set(points);
  const clusters: OfferRow[][] = [];

  for (const seed of remaining) {
    remaining.delete(seed);
    const members = [seed];
    // Visit each discovered point so chains within the radius form one group.
    for (const member of members) {
      for (const point of remaining) {
        if (
          Math.hypot(member.x - point.x, member.y - point.y) <= clusterRadius
        ) {
          remaining.delete(point);
          members.push(point);
        }
      }
    }
    clusters.push(members.map(({ row }) => row));
  }
  return clusters;
}

// Snapshot the trusted fictional records before receiving candidate points.
// The key binds the full scope. Neither quotes nor URLs encode matching rules.
export function createPlacementMap(records: readonly CampusLocation[]) {
  const reference = uniqueIndex(
    records.map((record) => ({ ...record })),
    placementKey,
  );

  function locateOffers(
    offers: readonly Offer[],
    locations: readonly CampusLocation[],
  ): OfferRow[] {
    const rows = uniqueIndex(offers, placementKey);
    // Even an unusable citation counts towards ambiguity for a valid scope.
    const candidates = uniqueIndex(locations, placementKey);
    return offers.map((offer) => {
      const key = placementKey(offer);
      const point = key && rows.get(key) ? candidates.get(key) : null;
      const record = key && reference.get(key);
      const location =
        point &&
        record &&
        evidenceKey(point) === key &&
        hasEvidenceText(point.city) &&
        hasEvidenceText(point.sourceQuote) &&
        point.city === offer.city &&
        hasEvidenceText(point.attribution) &&
        Number.isFinite(point.x) &&
        Number.isFinite(point.y) &&
        point.city === record.city &&
        point.x === record.x &&
        point.y === record.y &&
        point.attribution === record.attribution &&
        point.sourceUrl === record.sourceUrl &&
        point.sourceQuote === record.sourceQuote
          ? Object.freeze({ ...point })
          : null;
      // The filter must see the same scope and point that passed validation.
      return { offer: Object.freeze({ ...offer }), location };
    });
  }

  function clusterOffers(
    offers: readonly Offer[],
    locations: readonly CampusLocation[],
    scale: number,
    selection?: PlacementScope | null,
    include?: (offer: Readonly<Offer>) => boolean,
  ) {
    const batch = locateOffers(offers, locations);
    const selectedKey = selection ? placementKey(selection) : null;
    const matches = selectedKey
      ? batch.filter(({ offer }) => placementKey(offer) === selectedKey)
      : [];
    const rows = include ? batch.filter(({ offer }) => include(offer)) : batch;
    const selected =
      matches.length === 1 && matches[0] && rows.includes(matches[0])
        ? matches[0]
        : null;

    // Scale multiplies fictional grid units. Null clusters leave the list usable.
    const points =
      Number.isFinite(scale) && scale > 0 ? projectPoints(rows, scale) : null;
    const clusters = points ? groupNearbyPoints(points) : null;
    return { rows, selected, clusters };
  }

  return { locateOffers, clusterOffers };
}
