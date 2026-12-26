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

async function expectReview(
  body: string,
  profile: ConnectorExtractionProfile,
  ...literals: string[]
) {
  const result = await extract(body, profile);
  expect.soft(result.fields.credits).toBeNull();
  expect.soft(result.qualityReport.needsReview).toBe(true);
  expect
    .soft(result.qualityReport.doubtfulFields)
    .toContainEqual(expect.objectContaining({ field: "credits" }));
  const quotes = result.fragments
    .filter((f) => f.field === "credits")
    .map((f) => f.text);
  for (const literal of literals) {
    expect.soft(quotes).toContain(literal);
  }
}

describe.each(profiles)(
  "DEF-04 · $profile.profileId",
  ({ profile, system, field, other }) => {
    it.each([
      "5.0 / 10.0",
      "5.0 + 3.0",
      "5 – 10",
      `5 ${system} or 10 ${system}`,
      `5 ${system} / ${other}`,
      `5 ${other}`,
    ])("quotes the entire disputed value %s", async (raw) => {
      await expectReview(field(raw), profile, raw);
    });

    it("compares all repeated declarations", async () => {
      await expectReview(
        field("5.00") + field("3.00"),
        profile,
        "5.00",
        "3.00",
      );
    });
  },
);

describe("FU-05 · Bergen", () => {
  it.each([
    [section("5 ECTS + 3 ECTS"), "5 ECTS + 3 ECTS"],
    [ects("5") + credits("3"), "5", "3"],
    [ects("5") + section("3 ECTS"), "5", "3 ECTS"],
    [`${section("5 ECTS")}<h2>Summary</h2>${credits("3")}`, "5 ECTS", "3"],
    [`${ects("5")}<h2>ECTS Credits</h2>3 ECTS`, "5", "3 ECTS"],
    [`${section("5 ECTS")}<p>+ 3 ECTS</p>`, "5 ECTS\n+ 3 ECTS"],
  ])("withholds competing credit evidence in %s", async (body, ...literals) => {
    await expectReview(body, bergenExtractionProfile, ...literals);
  });
});

describe("FU-04 · Jönköping", () => {
  it.each([
    [syllabus("7.5 credits + 2.5 hp"), "7.5 credits + 2.5 hp"],
    [syllabus("7,5 / 10 credits"), "7,5 / 10 credits"],
    [syllabus("7,5 hp or 10 hp"), "7,5 hp or 10 hp"],
    [
      `${syllabus("7.5 credits")}<p>Synthetic, 10 högskolepoäng</p>`,
      "7.5 credits",
      "10 högskolepoäng",
    ],
    [syllabus("7.5 credits") + credits("10"), "7.5 credits", "10"],
    [credits("7.5 hp") + marked("10"), "7.5 hp", "10"],
    [marked("7.5 hp / 10 hp"), "7.5 hp / 10 hp"],
    [
      `<h1>COURSE SYLLABUS</h1>Synthetic Web, 7.5 credits${credits("10")}`,
      "7.5 credits",
      "10",
    ],
    [`${syllabus("7.5 credits")}<p>+ 2.5 hp</p>`, "7.5 credits\n+ 2.5 hp"],
    [`${marked("7.5")}<div>Credits: 10 hp</div>`, "7.5", "10 hp"],
  ])("withholds competing credit evidence in %s", async (body, ...literals) => {
    await expectReview(body, jonkopingExtractionProfile, ...literals);
  });
});
