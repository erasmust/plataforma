import {
  createOfferEditionVerifier,
  type OfferEditionData,
} from "./offer-edition.ts";
import {
  type OfferScope,
  type OfferScopeData,
  offerScopeKey,
} from "./offer-scope.ts";
import { safeIdentifier } from "./reviewed-assertion.ts";

type Current = Omit<OfferScopeData, "claims">;
type Verify = ReturnType<typeof createOfferEditionVerifier>;
type Ready = Extract<ReturnType<Verify>, { status: "ready" }>;
type Accredited = Extract<
  ReturnType<Ready["resolve"]>,
  { status: "accredited" }
>;

function batchIds(data: OfferEditionData, scope: OfferScope) {
  const ids = new Map<string, string>();
  for (const edition of data.editions) {
    if (edition.institutionId === scope.destinationInstitutionId)
      ids.set(edition.editionId.toLowerCase(), edition.editionId);
  }
  // An absent guide must still leave a trace, even for another version of
  // a course already present. Publication records are independent checks.
  const key = offerScopeKey(scope);
  for (const link of data.links) {
    const id = link.editionId.toLowerCase();
    if (!ids.has(id) && offerScopeKey(link.reference.scope) === key)
      ids.set(id, link.editionId);
  }
  return ids;
}

function selectedIds(ids: readonly string[]) {
  const unique = new Map<string, string | null>();
  for (const id of ids) {
    const key = id.toLowerCase();
    if (!unique.has(key)) unique.set(key, id);
    else if (unique.get(key) !== id) unique.set(key, null);
  }
  return unique;
}

function candidates(ids: ReadonlyMap<string, string | null>, target: Ready) {
  return Array.from(ids.values(), (id) => ({
    editionId: (id && safeIdentifier(id)) || null,
    result:
      id === null
        ? ({ status: "not_analyzed", reason: "ambiguous_edition" } as const)
        : target.resolve(id),
    otherOffers: [] as Accredited[],
  }));
}

function siblingLookup(current: Current, verify: Verify) {
  // An ambiguous offer can never supply evidence. Don't repeatedly scan
  // the entire offer list for each site mentioned in a link.
  const offers = new Map<string, Current["offers"][number] | null>();
  for (const offer of current.offers) {
    offers.set(offer.id, offers.has(offer.id) ? null : offer);
  }
  const checked = new Map<string, ReturnType<Verify>>();
  return (key: string, scope: OfferScope) => {
    const offer = offers.get(scope.offerId);
    if (!offer) return;
    const cached = checked.get(key);
    if (cached) return cached;
    const result = verify(scope, { ...current, offers: [offer] });
    checked.set(key, result);
    return result;
  };
}

function addOtherOffers(
  entries: ReturnType<typeof candidates>,
  links: OfferEditionData["links"],
  scope: OfferScope,
  current: Current,
  verify: Verify,
) {
  const missing = new Map<string, Accredited[]>();
  for (const { editionId, result, otherOffers } of entries) {
    if (
      editionId &&
      result.status === "not_analyzed" &&
      result.reason === "missing_link"
    )
      missing.set(editionId, otherOffers);
  }
  if (!missing.size) return;

  const target = offerScopeKey(scope);
  const lookup = siblingLookup(current, verify);
  for (const { reference, editionId } of links) {
    const others = missing.get(editionId);
    if (!others) continue;
    const key = offerScopeKey(reference.scope);
    if (!key || key === target) continue;
    const sibling = lookup(key, reference.scope);
    if (sibling?.status !== "ready") continue;
    const result = sibling.resolve(editionId);
    if (result.status === "accredited") others.push(result);
  }
}

export function inventoryOfferEditions(
  data: OfferEditionData,
  scope: OfferScope,
  current: Current,
  selection?: readonly string[],
) {
  const verify = createOfferEditionVerifier(data);
  const target = verify(scope, current);
  if (target.status !== "ready") return target;
  const ids = selection ? selectedIds(selection) : batchIds(data, scope);
  const entries = candidates(ids, target);
  addOtherOffers(entries, data.links, scope, current, verify);
  return {
    status: "ready",
    basis: selection ? "selection" : "batch",
    reference: target.reference,
    citations: target.citations,
    entries,
  } as const;
}
