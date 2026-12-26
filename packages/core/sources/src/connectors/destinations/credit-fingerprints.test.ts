import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import { computeFingerprints } from "../../normalizer.ts";
import {
  aghConnector,
  bergenConnector,
  brnoFitConnector,
  jonkopingConnector,
  lodzConnector,
  polimiConnector,
} from "./index.ts";

const source = (body: string) => ({
  bytes: Buffer.from(`<html><body><main>${body}</main></body></html>`),
  contentType: "text/html; charset=utf-8",
  url: "https://fixture.invalid/",
});

describe("DEF-04 · HTML credit fingerprints", () => {
  it.each([
    [brnoFitConnector, "b-detail__annot-item", "5 credits"],
    [jonkopingConnector, "course-credits", "5 hp"],
    [aghConnector, "ects-credits", "5 ECTS"],
    [lodzConnector, "ects-credits", "5 ECTS"],
  ] as const)(
    "distinguishes a selected declaration from prose for %s",
    async (connector, marker, literal) => {
      const { normalizer, extractionProfile } = connector;
      const marked = source(`<p class="${marker}">${literal}</p>`);
      const plain = source(`<p>${literal}</p>`);
      const moved = source(`<div></div><p class="${marker}">${literal}</p>`);
      expect(
        (await extractDocument(marked, extractionProfile)).fields.credits?.raw,
      ).toBe(literal);
      expect(
        (await extractDocument(plain, extractionProfile)).fields.credits,
      ).toBeNull();
      const [a, b, c] = await Promise.all(
        [marked, plain, moved].map((input) =>
          computeFingerprints(input, normalizer),
        ),
      );
      expect(a?.normalizerVersion).toBe(normalizer.version);
      expect(a?.normalizedTextSha256).not.toBe(b?.normalizedTextSha256);
      expect(a?.normalizedTextSha256).toBe(c?.normalizedTextSha256);
    },
  );

  it("uses the title's authority even on an identical text projection", async () => {
    const { normalizer, extractionProfile } = jonkopingConnector;
    const body = (marker: string) =>
      source(
        `<h1>Course syllabus</h1><p class="${marker}">Synthetic Networks, 5 hp</p>`,
      );
    const marked = body("huvudBenamning");
    const plain = body("example");
    expect(
      (await extractDocument(marked, extractionProfile)).fields.credits?.raw,
    ).toBe("5 hp");
    expect(
      (await extractDocument(plain, extractionProfile)).fields.credits,
    ).toBeNull();
    expect(await normalizer.normalize(marked)).not.toBe(
      await normalizer.normalize(plain),
    );
  });

  it.each([
    [bergenConnector, "ECTS credits", "contact-information"],
    [polimiConnector, "Cfu", "lecturers"],
    [brnoFitConnector, "Credits", "course-staff"],
    [jonkopingConnector, "Credits", "examiner"],
    [aghConnector, "ECTS credits", "course-coordinator"],
    [lodzConnector, "ECTS credits", "course-coordinator"],
  ] as const)(
    "marks damaged declaration coverage without hashing the removed text for %s",
    async (connector, label, contact) => {
      const { normalizer, extractionProfile } = connector;
      const body = (extra: string) =>
        source(`<table>
      <tr><td>Course</td><td>012345 - Synthetic course</td></tr>
      <tr><td>${label}</td><td>5${extra}</td></tr></table>`);
      const damaged = (marker: string) =>
        body(`<span class="${contact}"> + 2 ${marker}@example.invalid</span>`);
      const clean = await computeFingerprints(body(""), normalizer);
      expect(clean.normalizerVersion).toBe(normalizer.version);
      const prior = await computeFingerprints(damaged("prior"), normalizer);
      for (const input of [damaged("first"), damaged("second")]) {
        const result = await extractDocument(input, extractionProfile);
        expect(result.fields.credits).toBeNull();
        expect(result.fragments.some((f) => f.field === "credits")).toBe(false);
        const projection = await normalizer.normalize(input);
        expect(projection).not.toMatch(/example.invalid|\+ 2/);
        const fp = await computeFingerprints(input, normalizer);
        expect(fp.normalizerVersion).toBe(`${normalizer.version}+partial`);
        expect(fp.normalizedTextSha256).toBe(prior.normalizedTextSha256);
        if (connector !== polimiConnector)
          expect(fp.normalizedTextSha256).toBe(clean.normalizedTextSha256);
      }
    },
  );
});
