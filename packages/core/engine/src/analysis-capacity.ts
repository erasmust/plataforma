import { MAX_FINGERPRINT_LIST_SIZE } from "@ea/memory";

// Memory validates list lengths before canonicalization. Pass the very same
// distinct UUIDs to both the lookup and registration, including partial runs.
export function analysisFingerprintIds(input: {
  originEditions: readonly { editionId: string }[];
  destinationEditions: readonly { editionId: string }[];
  rules: readonly { id: string }[];
}) {
  const ids = {
    originCourseEditionIds: [
      ...new Set(input.originEditions.map((ed) => ed.editionId.toLowerCase())),
    ],
    destinationCourseEditionIds: [
      ...new Set(
        input.destinationEditions.map((ed) => ed.editionId.toLowerCase()),
      ),
    ],
    ruleVersionIds: [
      ...new Set(input.rules.map((rule) => rule.id.toLowerCase())),
    ],
  };
  return Object.values(ids).some(
    (list) => list.length > MAX_FINGERPRINT_LIST_SIZE,
  )
    ? null
    : ids;
}
