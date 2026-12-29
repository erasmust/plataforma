import { describe, expect, it } from "vitest";
import { sameGuidePage, sameGuideProvenance } from "./guide-provenance.ts";

const original = {
  institutionId: "institution",
  connector: "connector",
  code: "COURSE",
  captureId: "original-capture",
  fileHash: "original-file",
  textHash: "original-text",
  normalizer: "normalizer-v1",
};
const differentCapture = {
  ...original,
  captureId: "other-capture",
  fileHash: "other-file",
  textHash: "other-text",
};

describe("sameGuideProvenance", () => {
  it.each([
    ["the same capture", { captureId: original.captureId }],
    [
      "the same file regardless of text normalization",
      { fileHash: original.fileHash, normalizer: "normalizer-v2" },
    ],
    ["the same text with the same normalizer", { textHash: original.textHash }],
  ])("matches %s", (_description, evidence) => {
    expect(
      sameGuideProvenance(original, { ...differentCapture, ...evidence }),
    ).toBe(true);
  });

  it.each([
    [
      "a different issuing institution",
      { ...original, institutionId: "another-institution" },
    ],
    ["a different connector", { ...original, connector: "another-connector" }],
    ["a different course code", { ...original, code: "OTHER" }],
    ["different capture and hashes", differentCapture],
    [
      "the same text with a different normalizer",
      {
        ...differentCapture,
        textHash: original.textHash,
        normalizer: "normalizer-v2",
      },
    ],
  ])("rejects %s", (_description, evidence) => {
    expect(sameGuideProvenance(original, evidence)).toBe(false);
  });

  it("rejects two records with missing capture and fingerprints", () => {
    const missing = {
      ...original,
      captureId: null,
      fileHash: null,
      textHash: null,
      normalizer: null,
    };
    expect(sameGuideProvenance(missing, missing)).toBe(false);
  });
});

describe("sameGuidePage", () => {
  const page = { ...original, sourceId: "source" };
  it("accepts another text of the same page and course only", () => {
    expect(sameGuidePage(page, { ...page, ...differentCapture })).toBe(true);
    for (const other of [
      { sourceId: "other" },
      { institutionId: "other" },
      { connector: "other" },
      { code: "other" },
    ])
      expect(sameGuidePage(page, { ...page, ...other })).toBe(false);
    expect(
      sameGuidePage({ ...page, code: null }, { ...page, code: null }),
    ).toBe(false);
  });
});
