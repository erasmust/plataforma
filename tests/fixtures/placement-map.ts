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

function hasLabel(value: string) {
  return /[\p{L}\p{N}]/u.test(value) && !value.includes("@");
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
      point &&
      hasLabel(point.city) &&
      hasLabel(point.sourceQuote) &&
      point.city === offer.city &&
      hasLabel(point.attribution) &&
      Number.isFinite(point.x) &&
      Number.isFinite(point.y)
        ? point
        : null;
    return { offer, location };
  });
}

type OfferRow = ReturnType<typeof locateOffers>[number];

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

export function clusterOffers(
  offers: readonly Offer[],
  atlas: readonly CampusLocation[],
  scale: number,
  selection?: PlacementScope | null,
) {
  const rows = locateOffers(offers, atlas);
  const selectedKey = selection ? placementKey(selection) : null;
  const matches = selectedKey
    ? rows.filter(({ offer }) => placementKey(offer) === selectedKey)
    : [];
  const selected = matches.length === 1 ? (matches[0] ?? null) : null;

  // Scale multiplies fictional grid units. Null clusters leave the list usable.
  const points =
    Number.isFinite(scale) && scale > 0 ? projectPoints(rows, scale) : null;
  const clusters = points ? groupNearbyPoints(points) : null;
  return { rows, selected, clusters };
}
