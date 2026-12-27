import { MAX_FINGERPRINT_LIST_SIZE } from "@ea/memory";
import { describe, expect, it } from "vitest";
import { analysisFingerprintIds } from "./analysis-capacity.ts";

const ids = Array.from(
  { length: 501 },
  (_, index) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, "0")}`,
);

function inputs(values: string[]) {
  const editions = values.map((editionId) => ({ editionId }));
  return {
    originEditions: editions,
    destinationEditions: editions,
    rules: values.map((id) => ({ id })),
  };
}

describe("analysis fingerprint capacity", () => {
  it.each([499, 500])(
    "keeps all %i distinct IDs per list, including at the limit",
    (count) => {
      expect(MAX_FINGERPRINT_LIST_SIZE).toBe(500);
      const distinct = ids.slice(0, count);
      const repeated = distinct.flatMap((id) => [id, id.toUpperCase()]);
      expect(analysisFingerprintIds(inputs(repeated))).toEqual({
        originCourseEditionIds: distinct,
        destinationCourseEditionIds: distinct,
        ruleVersionIds: distinct,
      });
    },
  );

  it.each(["originEditions", "destinationEditions", "rules"] as const)(
    "rejects 501 distinct IDs in %s alone",
    (key) => {
      expect(
        analysisFingerprintIds({
          ...inputs([]),
          [key]: inputs(ids)[key],
        }),
      ).toBeNull();
    },
  );
});
