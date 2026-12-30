import { FACT_BASE } from "./data/index.ts";
import { buildSheet, type DestinationSheet, type SheetQuery } from "./sheet.ts";

/**
 * What is known of a destination, by topic, with its proof and what is missing.
 * This is the only door for the screens: they never read the files.
 *
 * ```ts
 * const sheet = getDestinationSheet({
 *   destination: { website: "https://www.unibo.it", country: "IT" },
 *   origin: { website: "https://www.uam.es", country: "ES" },
 *   course: "2027-28",
 *   semester: "S1",
 *   today: "2027-01-15",
 * });
 * ```
 *
 * What a screen has to respect:
 * - Topics and questions come as keys: name them in the interface texts.
 * - Our texts come by language: `textIn(fact.text, locale, "es")` also says
 *   which one it gave. A quote is always in `evidence.lang`: never translated.
 * - `warnings`: only an answer without any can feed a calculation in silence.
 *   With some, say them next to the figure and next to the total.
 * - `conflict`: sources disagree. Show all of `facts` and let the student pick
 *   one: an average is a price that nobody has given.
 * - `mixed_units`: its figures are in another currency or by another period.
 *   Show each with its own: never compare them, add them or convert them. The
 *   same goes for the answers of two questions: look at `currency` and `per`
 *   before adding them.
 * - `basis: "estimate"`: label it «estimación» with its method. `"reference"`:
 *   it is of another place, name `place`; it does not answer.
 * - `place` is where a figure holds, and it can be wider than the city.
 * - `conversion`: say the published amount and our assumption.
 * - `bills: "apart"`: the rent still lacks them. Absent: it is not known.
 * - `certainty`: an amount that is only announced is not the one to be paid.
 * - `evidence`: link the quote; for a record, show the `attribution`, the
 *   licence and the `changes` of its `dataset`.
 * - `gaps`: «No se puede comprobar», never an empty space.
 */
export function getDestinationSheet(query: SheetQuery): DestinationSheet {
  return buildSheet(FACT_BASE, query);
}
