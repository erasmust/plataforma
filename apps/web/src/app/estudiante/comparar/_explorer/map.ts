import type { ExplorerRow } from "./explorer";
import type { FitCell } from "./fit";
import places from "./map-places.json";

/**
 * What the map says (M7-05, D24): in which countries a chosen course fits.
 * The data know the country of a university and not its city, so the map
 * paints countries and never puts a university at a point.
 */

/** How the chosen course does in a destination, from best to unknown. */
export type MapStatus =
  | "encaja"
  | "aclarar"
  | "sin_candidata"
  | "sin_evaluar"
  | "analizando"
  | "sin_analizar";
export const MAP_STATUSES: readonly MapStatus[] = [
  "encaja",
  "aclarar",
  "sin_candidata",
  "sin_evaluar",
  "analizando",
  "sin_analizar",
];

const HOLLOW = "border border-muted-foreground";

/** Colour of each status, always beside its words. */
export const STATUS_DOT: Record<MapStatus, string> = {
  encaja: "bg-status-recommended-bar",
  aclarar: "bg-status-conditional-bar",
  sin_candidata: "bg-muted-foreground",
  sin_evaluar: `${HOLLOW} bg-status-not-evaluated-bg`,
  analizando: `${HOLLOW} border-dashed bg-surface`,
  sin_analizar: `${HOLLOW} bg-surface`,
};

export type MapDestination = {
  row: ExplorerRow;
  status: MapStatus;
  cell: FitCell | null;
};
export type MapCountry = {
  code: string;
  name: string;
  /** The best of its destinations. */
  status: MapStatus;
  destinations: MapDestination[];
  x: number;
  y: number;
};

const names = new Intl.DisplayNames("es", { type: "region", fallback: "none" });
const LETTERS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
/** Names the catalogue may hold that are not the ones of `Intl`. */
const OTHER_NAMES: Record<string, string> = {
  "república checa": "CZ",
  holanda: "NL",
  "gran bretaña": "GB",
  "república de irlanda": "IE",
  uk: "GB",
  el: "GR",
};
const codes = new Map(
  LETTERS.flatMap((a) =>
    LETTERS.flatMap((b) => {
      // An old code (UK, SU…) has the name of the one that replaced it.
      const code = a + b;
      const name =
        new Intl.Locale("es", { region: code }).region === code
          ? names.of(code)
          : undefined;
      return name && code !== "UK" ? [[name.toLowerCase(), code] as const] : [];
    }),
  ),
);

/** ISO code of a country, stored as a code or by its Spanish name. */
export function countryCode(country: string): string | null {
  const text = country.trim();
  const other = OTHER_NAMES[text.toLowerCase()];
  if (other) return other;
  if (/^[A-Z]{2}$/.test(text)) return text;
  return codes.get(text.toLowerCase()) ?? null;
}

const POINTS = places as unknown as Record<string, [number, number] | null>;

/** Where a country is labelled on the drawing, or null outside it. */
export function countryPoint(country: string | null) {
  const code = country ? countryCode(country) : null;
  const point = code ? POINTS[code] : null;
  return code && point ? { code, x: point[0], y: point[1] } : null;
}

export function mapStatus(cell: FitCell | null): MapStatus {
  if (!cell || cell.previous) return "sin_analizar";
  switch (cell.status) {
    case "recomendada":
      // A guide changed after the analysis: it has to be looked at again.
      return cell.needsReview ? "aclarar" : "encaja";
    case "condicional":
      return "aclarar";
    case "sin_cubrir":
      return cell.needsReview ? "aclarar" : "sin_candidata";
    // Analysed, without automatic reading: not the same as nothing to read.
    case "sin_evaluar":
    case "analizando":
      return cell.status;
    default:
      return "sin_analizar";
  }
}

const rank = (status: MapStatus) => MAP_STATUSES.indexOf(status);

export type MapView = {
  /** Best first; the order of the Explorer decides between equals. */
  destinations: MapDestination[];
  countries: MapCountry[];
  /** Destinations whose country is not on the drawing. */
  offMap: MapDestination[];
  counts: Record<MapStatus, number>;
};

export function mapView(
  rows: readonly ExplorerRow[],
  cellOf: (destinationId: string) => FitCell | null,
): MapView {
  const destinations = rows
    .map((row) => {
      const cell = cellOf(row.id);
      return { row, cell, status: mapStatus(cell) };
    })
    .sort((a, b) => rank(a.status) - rank(b.status));
  const countries = new Map<string, MapCountry>();
  const offMap: MapDestination[] = [];
  const counts: Record<MapStatus, number> = {
    encaja: 0,
    aclarar: 0,
    sin_candidata: 0,
    sin_evaluar: 0,
    analizando: 0,
    sin_analizar: 0,
  };
  for (const destination of destinations) {
    counts[destination.status] += 1;
    const point = countryPoint(destination.row.country);
    if (!point) {
      offMap.push(destination);
      continue;
    }
    const country = countries.get(point.code);
    if (country) country.destinations.push(destination);
    else
      countries.set(point.code, {
        ...point,
        name: destination.row.country,
        status: destination.status,
        destinations: [destination],
      });
  }
  return { destinations, countries: [...countries.values()], offMap, counts };
}

/** How many destinations of a country are in each state, best first. */
export function statusCounts(country: Pick<MapCountry, "destinations">) {
  return MAP_STATUSES.map((status) => ({
    status,
    count: country.destinations.filter((d) => d.status === status).length,
  })).filter(({ count }) => count > 0);
}

/** The dot shows the best state of the country; its words name them all. */
export function pinLabel(
  statuses: ReturnType<typeof statusCounts>,
  t: (
    key: "pin" | "pinMixed" | "pinStatus",
    values: { count: number; status: MapStatus; statuses: string },
  ) => string,
): string {
  const count = statuses.reduce((sum, s) => sum + s.count, 0);
  const status = statuses[0]?.status ?? "sin_analizar";
  const text = statuses
    .map((s) => t("pinStatus", { ...s, statuses: "" }))
    .join(", ");
  return t(statuses.length > 1 ? "pinMixed" : "pin", {
    count,
    status,
    statuses: text,
  });
}

/** What the map frames at first: the countries with something to show. */
export function mapFrame(points: readonly { x: number; y: number }[]) {
  const box = (values: number[], margin: number) => {
    const [from, to] = values.length
      ? [Math.min(...values), Math.max(...values)]
      : [300, 700];
    // Never so close that a country stops being recognisable.
    const size = Math.max(to - from + margin * 2, 380);
    return { centre: Math.round((from + to) / 2), size: Math.round(size) };
  };
  const x = box(
    points.map((p) => p.x),
    90,
  );
  const y = box(
    points.map((p) => p.y),
    90,
  );
  return { cx: x.centre, cy: y.centre, width: x.size, height: y.size };
}
