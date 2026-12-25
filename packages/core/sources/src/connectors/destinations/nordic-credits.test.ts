import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import type { ConnectorExtractionProfile } from "../../extraction/types.ts";
import { bergenExtractionProfile } from "./bergen.ts";
import { jonkopingExtractionProfile } from "./jonkoping.ts";

const label = (name: string, value: string) =>
  `<dl><dt>${name}</dt><dd>${value}</dd></dl>`;
const ects = (value: string) => label("ECTS credits", value);
const credits = (value: string) => label("Credits", value);
const section = (value: string) => `<h2>ECTS Credits</h2><p>${value}</p>`;
const syllabus = (value: string) =>
  `<h1>COURSE SYLLABUS</h1><p>Synthetic Web, ${value}</p>`;
const marked = (value: string) => `<span data-field="credits">${value}</span>`;

function extract(body: string, profile: ConnectorExtractionProfile) {
  const html = `<main>${body}
    <h2>Details</h2><p>Course Code: SYN01</p><p>Course title: Synthetic Web</p>
    <h2>Content</h2><p>Synthetic topics.</p></main>`;
  return extractDocument(
    {
      bytes: new TextEncoder().encode(html),
      contentType: "text/html; charset=utf-8",
    },
    profile,
  );
}

const profiles = [
  {
    profile: bergenExtractionProfile,
    system: "ECTS",
    field: ects,
    other: "hp",
  },
  {
    profile: jonkopingExtractionProfile,
    system: "hp",
    field: credits,
    other: "ECTS",
  },
];

describe.each(profiles)(
  "DEF-04 · $profile.profileId",
  ({ profile, system, field }) => {
    it.each([
      ["10", "10"],
      ["7,50", "7.50"],
      ["7.5 credits", "7.5"],
      [`4.25 ${system}`, "4.25"],
    ])("keeps the exact declaration %s", async (raw, value) => {
      const result = await extract(field(raw), profile);
      expect(result.fields.credits).toEqual({ value, system, raw });
      expect(result.qualityReport.needsReview).toBe(false);
    });
  },
);

it("keeps the first Bergen literal when the summary and section agree", async () => {
  const result = await extract(
    ects("10") + section("10.0 ECTS"),
    bergenExtractionProfile,
  );
  expect(result.fields.credits).toEqual({
    value: "10",
    system: "ECTS",
    raw: "10",
  });
  expect(result.qualityReport.needsReview).toBe(false);
});

it.each([
  [syllabus("7,50 hp"), "7,50 hp", "7.50"],
  [syllabus("7.5 högskolepoäng"), "7.5 högskolepoäng", "7.5"],
  [marked("7.5 credits"), "7.5 credits", "7.5"],
  [
    `${syllabus("7.5 credits")}<p>Synthetic, 7,50 högskolepoäng</p>
     <p>Valid From: Jan 18, 2027</p>`,
    "7.5 credits",
    "7.5",
  ],
])("keeps the Jönköping amount in %s", async (body, raw, value) => {
  const result = await extract(body, jonkopingExtractionProfile);
  expect(result.fields.credits).toEqual({ value, system: "hp", raw });
  expect(result.qualityReport.needsReview).toBe(false);
});
