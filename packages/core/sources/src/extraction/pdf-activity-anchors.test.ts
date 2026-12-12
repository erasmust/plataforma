import { describe, expect, it } from "vitest";
import { createExtractionNormalizer, extractDocument } from "./extractor.ts";
import { parsePdfDocument } from "./pdf-parser.ts";
import { sanitizeDocumentPii } from "./pii.ts";
import { buildSyntheticPdf } from "./test-pdf.ts";
import type { ConnectorExtractionProfile } from "./types.ts";

const heading = "Taller";
const role = "Asesoría";
const opening = "Cada equipo recibirá";
const closing = "apoyo durante el taller.";
const activity = "Se anotarán las medidas.";
const privateLine = "Intervención: Dra. Fictiluna";
const row = [activity, "Sesión inicial", role, "Trabajo en equipo."];
const label = /^Asesoría$/u;
const section = /^Taller$/u;

const ordinary: ConnectorExtractionProfile = {
  profileId: "synthetic-directory",
  version: "1.0.0",
  format: "pdf",
  sectionHeadingPatterns: [section, /^Portada$/u],
  fields: { contents: [{ sectionHeadingPattern: section }] },
  criticalFields: ["contents"],
  pii: {
    inlineLabelPatterns: [label],
    pdfNameLabels: [label],
    continueInlineAcrossPages: true,
  },
};

const profile: ConnectorExtractionProfile = {
  ...ordinary,
  profileId: "synthetic-workshop",
  pii: {
    ...ordinary.pii,
    pdfAnonymousAssignment: {
      section,
      cover: /^Portada$/u,
      label,
      opening: /^Cada equipo recibirá$/u,
      closing: /^apoyo durante el taller\.$/u,
      independentActivity: (line) => line === activity,
      rowEnd: (lines, index) =>
        row.every((text, i) => lines[index - 2 + i]?.text === text),
      verifiedTailLines: 1,
    },
  },
};

async function extract(
  rules: ConnectorExtractionProfile,
  ...pages: string[][]
) {
  const bytes = buildSyntheticPdf({ pages });
  const result = await extractDocument({ bytes }, rules);
  const normalized = await createExtractionNormalizer(rules).normalize({
    bytes,
    url: "https://example.test/workshop",
    contentType: "application/pdf",
  });
  expect(JSON.stringify({ result, normalized })).not.toMatch(
    /fictiluna|fictivento|pdfRoleEnds|pdfTextRanges/iu,
  );
  return { result, normalized };
}

describe("Optional PDF activity evidence", () => {
  it("quotes the exact anonymous assignment on one page", async () => {
    const body = [role, opening, closing];
    const text = body.join("\n");
    const { result, normalized } = await extract(profile, [heading, ...body]);
    expect(result.qualityReport.needsReview).toBe(false);
    expect(result.fields.contents).toBe(text);
    expect(normalized).toContain(text);
    expect(result.fragments).toMatchObject([
      {
        field: "contents",
        text,
        locator: {
          page: 1,
          section: heading,
          startOffset: 0,
          endOffset: text.length,
        },
      },
    ]);
  });

  it("rejects a closing line extended with a name", async () => {
    const { result, normalized } = await extract(profile, [
      heading,
      role,
      opening,
      `${closing} Dra. Fictiluna`,
      activity,
    ]);
    expect(result.fields.contents).toBe(activity);
    expect(normalized).not.toContain(opening);
    expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
  });

  it("cannot complete an anonymous assignment across pages", async () => {
    const { result, normalized } = await extract(
      profile,
      [heading, role, opening],
      [closing, privateLine, activity],
    );
    expect(result.fields.contents).toBe(activity);
    expect(normalized).not.toContain(closing);
    expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
  });

  it.each([false, true])(
    "quotes each side once using clean offsets (section fragments %s)",
    async (includeSectionFragments) => {
      // The final activity repeats the first line. Its offset must refer to
      // the second occurrence, even after the intervening pair is removed.
      const { result, normalized } = await extract(
        { ...profile, includeSectionFragments },
        [heading, ...row, privateLine, activity],
      );
      const first = row.join("\n");
      const clean = `${first}\n${activity}`;
      expect(result.fields.contents).toBe(clean);
      expect(normalized).toContain(clean);
      expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
      expect(result.fragments).toMatchObject([
        {
          field: "contents",
          text: first,
          locator: {
            page: 1,
            section: heading,
            startOffset: 0,
            endOffset: first.length,
          },
        },
        {
          field: "contents",
          text: activity,
          locator: {
            page: 1,
            section: heading,
            startOffset: first.length + 1,
            endOffset: clean.length,
          },
        },
      ]);
      const text = result.document.sections[0]?.text;
      for (const fragment of result.fragments) {
        const { startOffset, endOffset } = fragment.locator;
        expect(text?.slice(startOffset, endOffset)).toBe(fragment.text);
      }
    },
  );

  it.each([false, true])(
    "keeps the name boundary on the next page (repeated heading %s)",
    async (repeat) => {
      const { result } = await extract(
        profile,
        [heading, ...row],
        [...(repeat ? [heading] : []), privateLine, activity, "Fictivento"],
      );
      expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
      expect(result.fragments).toMatchObject([
        { field: "contents", text: row.join("\n"), locator: { page: 1 } },
        {
          field: "contents",
          text: activity,
          locator: {
            page: 2,
            section: heading,
            startOffset: 0,
            endOffset: activity.length,
          },
        },
      ]);
    },
  );

  it("keeps a second equal section span when the field quotes only the first", async () => {
    const { result } = await extract(
      {
        ...profile,
        includeSectionFragments: true,
        fields: {
          contents: [
            { sectionHeadingPattern: section, valuePattern: /^([^\n]+)/u },
          ],
        },
      },
      [heading, activity, "Asesoría: Fictiluna", activity],
    );
    expect(result.fragments).toMatchObject([
      { field: "contents", text: activity, locator: { startOffset: 0 } },
      {
        field: "section",
        text: activity,
        locator: { startOffset: activity.length + 1 },
      },
    ]);
  });

  it.each([":", " :"])(
    "keeps separate spans when a role and its private value share a line (%s)",
    async (separator) => {
      const { result } = await extract(
        { ...profile, includeSectionFragments: true },
        [
          heading,
          activity,
          `${role}${separator} Fictiluna`,
          "Fictivento",
          activity,
        ],
      );
      expect(result.fields.contents).toBe([activity, activity].join("\n"));
      expect(result.fragments).toMatchObject([
        { field: "contents", text: activity, locator: { startOffset: 0 } },
        {
          field: "contents",
          text: activity,
          locator: { startOffset: activity.length + 1 },
        },
      ]);
    },
  );

  it("handles a fullwidth colon in the decoded PDF text", async () => {
    // The test writer only encodes WinAnsi. Supply the Unicode character
    // at the parser boundary, where the profile sees the decoded text.
    const body = [activity, `${role}: Fictiluna`, "Fictivento", activity];
    const parsed = await parsePdfDocument(
      buildSyntheticPdf({ pages: [[heading, ...body]] }),
      profile,
    );
    const decoded = (text: string) => text.replace(":", "：");
    for (const part of [...parsed.pages, ...parsed.sections]) {
      part.lines = part.lines.map(decoded);
      part.text = decoded(part.text);
    }
    const result = sanitizeDocumentPii(parsed, profile.pii);
    expect(JSON.stringify(result.document)).not.toMatch(
      /fictiluna|fictivento/iu,
    );
    expect(result.document.sections[0]?.text).toBe(
      [activity, activity].join("\n"),
    );
    expect([...(result.pdfTextRanges?.values() ?? [])]).toEqual([
      [
        { startOffset: 0, endOffset: activity.length },
        {
          startOffset: activity.length + 1,
          endOffset: 2 * activity.length + 1,
        },
      ],
    ]);
  });

  it("keeps ordinary directory filtering without the assignment rule", async () => {
    const body = [heading, role, opening, closing, activity];
    const enabled = await extract(profile, body);
    const disabled = await extract(ordinary, body);
    expect(enabled.result.fields.contents).toContain(opening);
    expect(disabled.result.fields.contents).toContain(activity);
    expect(JSON.stringify(disabled)).not.toContain(opening);
    expect(disabled.result.qualityReport.reasons).toContain(
      "ambiguous_name_boundary",
    );
  });
});
