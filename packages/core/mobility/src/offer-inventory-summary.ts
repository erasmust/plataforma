import type { compareOfferInventories } from "./offer-inventory.ts";
import { offerScopeKey } from "./offer-scope.ts";

type Inventory = ReturnType<typeof compareOfferInventories>[number];
type InventoryRequest = Parameters<typeof compareOfferInventories>[1][number];
type Filter = "visible" | "missing_data" | "excluded_by_rule";
type FilteredInventory = { request: InventoryRequest } & (
  | Extract<Inventory, { status: "not_analyzed" }>
  | (Extract<Inventory, { status: "ready" }> & { filter: Filter })
);

/**
 * Count only the supplied batch under one filter, never catalogue coverage.
 * A prepared inventory says nothing about visibility, even with no entries.
 * Pair each result with its original request, including unresolved offers.
 * A count requires at least one accredited reference, one comparison
 * context, no selections and a consistent filter outcome per reference.
 */
export function countDestinationsHiddenByMissingData(
  offers: readonly FilteredInventory[],
): number | null {
  const missing = new Set<string>();
  const visible = new Set<string>();
  const filters = new Map<string, Filter>();
  let context: string | undefined;
  for (const offer of offers) {
    // Unresolved results omit the basis, even for an explicit empty selection.
    if (!offer.request || offer.request.selection !== undefined) return null;
    if (offer.status === "not_analyzed") continue;
    if (offer.basis !== "batch") return null;
    const { scope, revision } = offer.reference;
    const scopeKey = offerScopeKey(scope);
    if (!scopeKey || scopeKey !== offerScopeKey(offer.request.scope))
      return null;
    const reference = JSON.stringify([scopeKey, revision]);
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
    else if (offer.filter === "missing_data")
      missing.add(scope.destinationInstitutionId);
    else if (offer.filter !== "excluded_by_rule") return null;
  }
  if (context === undefined) return null;
  for (const id of visible) missing.delete(id);
  return missing.size;
}
