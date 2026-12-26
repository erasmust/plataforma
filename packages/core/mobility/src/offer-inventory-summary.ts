import type { compareOfferInventories } from "./offer-inventory.ts";
import { offerScopeKey } from "./offer-scope.ts";

type Inventory = ReturnType<typeof compareOfferInventories>[number];
type Filter = "visible" | "missing_data" | "excluded_by_rule";
type FilteredInventory =
  | Extract<Inventory, { status: "not_analyzed" }>
  | (Extract<Inventory, { status: "ready" }> & { filter: Filter });

/**
 * Count only the supplied batch under one filter, never catalogue coverage.
 * A prepared inventory says nothing about visibility, even with no entries.
 * Return null for selections, mixed contexts or conflicting filter outcomes.
 */
export function countDestinationsHiddenByMissingData(
  offers: readonly FilteredInventory[],
): number | null {
  const missing = new Set<string>();
  const visible = new Set<string>();
  const filters = new Map<string, Filter>();
  let context: string | undefined;
  for (const offer of offers) {
    // Without an accredited reference there is no destination to count.
    if (offer.status === "not_analyzed") continue;
    if (offer.basis === "selection") return null;
    const { scope, revision } = offer.reference;
    const reference = JSON.stringify([offerScopeKey(scope), revision]);
    const previous = filters.get(reference);
    if (previous !== undefined && previous !== offer.filter) return null;
    filters.set(reference, offer.filter);
    const key = JSON.stringify([
      scope.originInstitutionId,
      scope.degreeId,
      scope.academicYear,
      scope.period,
    ]);
    context ??= key;
    if (key !== context) return null;
    if (offer.filter === "visible") visible.add(scope.destinationInstitutionId);
    if (offer.filter === "missing_data")
      missing.add(scope.destinationInstitutionId);
  }
  for (const id of visible) missing.delete(id);
  return missing.size;
}
