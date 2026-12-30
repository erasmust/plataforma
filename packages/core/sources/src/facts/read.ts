import { FACT_BASE } from "./data/index.ts";
import { buildSheet, type DestinationSheet, type SheetQuery } from "./sheet.ts";

/**
 * What is known of a destination, by topic, with its proof and what is missing.
 * This is the only door for the screens: they never read the files.
 *
 * ```ts
 * const sheet = getDestinationSheet({
 *   destination: { website: "https://www.unibo.it", country: "IT" },
 *   origin: "uam.es",
 *   course: "2027-28",
 *   semester: "S1",
 *   today: "2027-01-15",
 * });
 * ```
 *
 * What a screen has to respect:
 * - `conflict`: two sources disagree, show all of `facts`.
 * - `basis: "estimate"`: label it «estimación» with its method, and never add
 *   it to a published figure without saying so.
 * - `otherCourse`: say which course it is from.
 * - `evidence`: link the quote; for a record, show `dataset.attribution`.
 * - `gaps`: «No se puede comprobar», never an empty space.
 */
export function getDestinationSheet(query: SheetQuery): DestinationSheet {
  return buildSheet(FACT_BASE, query);
}
