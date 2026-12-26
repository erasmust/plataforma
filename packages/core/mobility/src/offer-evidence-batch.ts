import { provideOfferEvidence } from "./offer-evidence-provider.ts";

type ProviderInput = Parameters<typeof provideOfferEvidence>;
type Request = ProviderInput[1][number];

/** Read the structural contract once, including fields supplied by getters. */
export function snapshotOfferEvidenceRequest({
  scope,
  selection,
}: Request): Request {
  const snapshot: Request["scope"] = {
    offerId: scope.offerId,
    destinationInstitutionId: scope.destinationInstitutionId,
    siteType: scope.siteType,
    siteId: scope.siteId,
    originInstitutionId: scope.originInstitutionId,
    degreeId: scope.degreeId,
    academicYear: scope.academicYear,
    period: scope.period,
  };
  return selection === undefined
    ? { scope: snapshot }
    : { scope: snapshot, selection: Array.from(selection) };
}

/** Pair results before any delivery or filtering. The caller owns reading identity. */
export function provideOfferEvidenceBatch(
  data: ProviderInput[0],
  requests: ProviderInput[1],
  current: ProviderInput[2],
  reading: symbol,
) {
  const snapshot: Request[] = [];
  for (let index = 0, length = requests.length; index < length; index++) {
    const request = Object.hasOwn(requests, index)
      ? requests[index]
      : undefined;
    if (!request) {
      throw new Error(`Missing offer evidence request at index ${index}`);
    }
    snapshot.push(snapshotOfferEvidenceRequest(request));
  }
  const results = provideOfferEvidence(data, snapshot, current);
  if (results.length !== snapshot.length) {
    throw new Error("Offer evidence batch cardinality mismatch");
  }
  return snapshot.map((request, index) => {
    const result = results[index];
    if (!result) throw new Error("Missing offer evidence result");
    return { reading, index, request, result: structuredClone(result) };
  });
}
