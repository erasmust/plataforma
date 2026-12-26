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

type Collision = {
  status: "not_analyzed";
  reason: "ambiguous_edition" | "missing_edition";
};

function inventoryIds(
  data: OfferEditionData,
  scope: OfferScope,
  selection?: readonly string[],
) {
  const ids = new Map<string, string | Collision>();
  function add(id: string, reason: Collision["reason"] = "ambiguous_edition") {
    const key = id.toLowerCase();
    if (!ids.has(key)) ids.set(key, id);
    else if (ids.get(key) !== id)
      ids.set(key, { status: "not_analyzed", reason });
  }

  if (selection) {
    for (const id of selection) add(id);
    return ids;
  }
  for (const edition of data.editions) {
    if (edition.institutionId === scope.destinationInstitutionId)
      add(edition.editionId);
  }
  // Link spellings can collide with each other, but cannot rename a known guide.
  const known = new Set(ids.keys());
  const key = offerScopeKey(scope);
  for (const link of data.links) {
    if (
      !known.has(link.editionId.toLowerCase()) &&
      offerScopeKey(link.reference.scope) === key
    )
      add(link.editionId, "missing_edition");
  }
  return ids;
}

function candidates(
  ids: ReadonlyMap<string, string | Collision>,
  target: Ready,
) {
  return Array.from(ids.values(), (id) => ({
    editionId: typeof id === "string" ? safeIdentifier(id) || null : null,
    result: typeof id === "string" ? target.resolve(id) : id,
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

function inventoryForScope(
  data: OfferEditionData,
  verify: Verify,
  scope: OfferScope,
  current: Current,
  selection?: readonly string[],
) {
  const target = verify(scope, current);
  if (target.status !== "ready") return target;
  const ids = inventoryIds(data, scope, selection);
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

export function inventoryOfferEditions(
  data: OfferEditionData,
  scope: OfferScope,
  current: Current,
  selection?: readonly string[],
) {
  const verify = createOfferEditionVerifier(data);
  return inventoryForScope(data, verify, scope, current, selection);
}

export function compareOfferInventories(
  data: OfferEditionData,
  requests: readonly { scope: OfferScope; selection?: readonly string[] }[],
  current: Current,
) {
  if (!requests.length) return [];
  const verify = createOfferEditionVerifier(data);
  return requests.map(({ scope, selection }) =>
    inventoryForScope(data, verify, scope, current, selection),
  );
}
