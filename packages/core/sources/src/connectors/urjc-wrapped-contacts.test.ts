import { describe, expect, it } from "vitest";
import { extractDocument } from "../extraction/extractor.ts";
import { buildSyntheticPdf } from "../extraction/test-pdf.ts";
import { computeFingerprints } from "../normalizer.ts";
import { urjcExtractionProfile, urjcPdfNormalizer } from "./urjc.ts";

const heading = "IV.-Contenidos";
const introduction = [
  "GUÍA DOCENTE",
  "Asignatura sintética",
  "I.-Identificación de la asignatura",
  "Código: 900200",
  "Nº de créditos: 6",
  heading,
  "Tema 1. Fundamentos.",
];
const followingTopic = "Tema 2. Actividades.";

async function read(pages: string[][]) {
  const bytes = buildSyntheticPdf({ pages });
  const input = {
    bytes,
    url: "https://example.invalid/guide",
    contentType: "application/pdf",
  };
  const [extraction, normalized, fingerprints] = await Promise.all([
    extractDocument(input, urjcExtractionProfile),
    urjcPdfNormalizer.normalize(input),
    computeFingerprints(input, urjcPdfNormalizer),
  ]);
  return { extraction, normalized, fingerprints };
}

describe("FU-01 wrapped contacts", () => {
  it.each([0, 1, 2])(
    "withholds a split Unicode mailbox across %i repeated headings",
    async (repetitions) => {
      const result = await read([
        [...introduction, "ñandú-ficticio"],
        [
          ...Array.from({ length: repetitions }, () => heading),
          "@example.invalid",
          followingTopic,
        ],
      ]);
      expect(JSON.stringify(result)).not.toMatch(
        /ñandú|ficticio|example\.invalid/i,
      );
      expect(result.extraction.fields.contents).toContain(
        "Tema 1. Fundamentos.",
      );
      expect(result.extraction.fragments).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            text: "Tema 1. Fundamentos.",
            locator: expect.objectContaining({ page: 1 }),
          }),
          expect.objectContaining({
            text: followingTopic,
            locator: expect.objectContaining({ page: 2 }),
          }),
        ]),
      );
    },
  );

  it.each([
    { lead: "buzón-ficticio@exam", tail: "ple.invalid" },
    { lead: "buzón'&prueba", tail: "@example.invalid" },
    { lead: "buzón-ficticio", tail: "@example.invalid" },
  ])(
    "redacts a mailbox across equivalent numbered headings (%#)",
    async ({ lead, tail }) => {
      const { extraction, normalized } = await read([
        [...introduction, lead],
        ["IV. Contenidos", "IV. Contenidos", tail, followingTopic],
      ]);
      expect(JSON.stringify([extraction, normalized])).not.toMatch(
        /buzón|prueba|@exam|ple\.invalid/i,
      );
      expect(extraction.fields.contents).toContain(followingTopic);
      expect(extraction.pii.breakdown.emails).toBe(1);
    },
  );

  it("quarantines a plausible continuation even when the first line looks complete", async () => {
    const { extraction, normalized, fingerprints } = await read([
      [...introduction, "Correo electrónico: buzón@sub.exam"],
      [heading, heading, "ple.invalid", followingTopic],
    ]);
    expect(JSON.stringify([extraction, normalized])).not.toMatch(
      /buzón|sub\.exam|ple\.invalid/i,
    );
    expect(extraction.fields.contents).toContain(followingTopic);
    expect(extraction.qualityReport.needsReview).toBe(true);
    expect(fingerprints.normalizerVersion).toMatch(/\+partial$/);
  });

  it("does not confuse adjacent mailboxes or academic sentences with a domain continuation", async () => {
    const { extraction, normalized, fingerprints } = await read([
      [...introduction, "uno@example.invalid"],
      [
        heading,
        "otra.persona@example.invalid",
        "Diseño. Metodología y actividades.",
      ],
    ]);
    expect(JSON.stringify([extraction, normalized])).not.toMatch(
      /otra\.persona|example\.invalid/i,
    );
    expect(extraction.fields.contents).toContain(
      "Diseño. Metodología y actividades.",
    );
    expect(extraction.pii.breakdown.emails).toBe(2);
    expect(fingerprints.normalizerVersion).not.toMatch(/\+partial$/);
  });

  it.each([false, true])(
    "removes a phone split into ungrouped digits with isolated label=%s",
    async (label) => {
      const first = [...introduction, ...(label ? ["Teléfono:"] : []), "6123"];
      const { extraction, normalized, fingerprints } = await read([
        first,
        [heading, heading, "45019", followingTopic],
      ]);
      expect(JSON.stringify([extraction, normalized])).not.toMatch(
        /Teléfono|6123|45019/,
      );
      expect(extraction.pii.breakdown.phones).toBe(1);
      expect(extraction.fields.contents).toContain(followingTopic);
      expect(fingerprints.normalizerVersion.endsWith("+partial")).toBe(!label);
    },
  );

  it.each([
    {
      lead: "Teléfono: +1 202",
      tails: ["555 0199"],
      markers: /Teléfono|202|555|0199/i,
    },
    { lead: "912 34", tails: ["56 78"], markers: /912|56 78/ },
    {
      lead: "Teléfono: +34 666 111",
      tails: ["22 33", "987"],
      markers: /Teléfono|666|111|22 33|987/i,
    },
  ])(
    "removes every part of a wrapped phone (%#)",
    async ({ lead, tails, markers }) => {
      const result = await read([
        [...introduction, lead],
        [heading, heading, ...tails, followingTopic],
      ]);
      const { extraction, normalized } = result;
      expect(JSON.stringify([extraction, normalized])).not.toMatch(markers);
      expect(
        extraction.document.pages.every(({ text }) => !markers.test(text)),
      ).toBe(true);
      expect(
        extraction.document.sections.flatMap(({ pairs }) => pairs),
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ label: "Código", value: "900200" }),
        ]),
      );
      expect(extraction.pii.breakdown.phones).toBe(1);
      expect(extraction.fields.contents).toContain(followingTopic);
    },
  );

  it("withholds obfuscated addresses and keeps the original prose on both sides", async () => {
    const { extraction, normalized } = await read([
      [
        ...introduction,
        "Análisis: razón sintética (at) example (dot) invalid; siguen las actividades.",
      ],
    ]);
    expect(JSON.stringify([extraction, normalized])).not.toMatch(
      /sintética \(at\)|example|invalid/,
    );
    expect(extraction.pii.breakdown.emails).toBe(1);
    expect(
      extraction.fragments
        .filter(({ field }) => field === "contents")
        .map(({ text }) => text),
    ).toEqual([
      "Tema 1. Fundamentos.\nAnálisis: razón",
      "siguen las actividades.",
    ]);
    expect(
      extraction.document.sections
        .flatMap(({ pairs }) => pairs)
        .map(({ label }) => label),
    ).not.toContain("Análisis");
  });

  it("withholds a possible mailbox prefix and keeps citations on either side literal", async () => {
    const result = await read([
      [
        ...introduction,
        "prólogo-fictício",
        "contacto-sintético@example.invalid",
        followingTopic,
      ],
    ]);
    const { extraction, fingerprints } = result;
    expect(JSON.stringify(result)).not.toMatch(
      /prólogo|contacto-sintético|example\.invalid/i,
    );
    expect(extraction.qualityReport.needsReview).toBe(true);
    expect(fingerprints.normalizerVersion).toMatch(/\+partial$/);
    expect(
      extraction.fragments
        .filter(({ field }) => field === "contents")
        .map(({ text }) => text),
    ).toEqual(["Tema 1. Fundamentos.", followingTopic]);
  });

  it.each([
    [heading],
    ["IX.-Profesorado", heading, heading],
    ["IX.-Profesorado", "La ficha de contacto se omite.", heading],
  ])(
    "keeps an academic term before a genuine boundary (%#)",
    async (...boundary) => {
      const sections =
        boundary.length === 1 ? ["V.-Dedicación", ...boundary] : boundary;
      const result = await read([
        [...introduction, "Autómatas"],
        [...sections, "buzón-sintético@example.invalid", followingTopic],
      ]);
      expect(result.extraction.fields.contents).toContain("Autómatas");
      expect(JSON.stringify(result)).not.toMatch(/buzón|example\.invalid/i);
      expect(result.normalized).toContain(followingTopic);
    },
  );

  it("preserves numeric academic rows across a different heading", async () => {
    const { extraction, normalized, fingerprints } = await read([
      [...introduction, "6123"],
      ["V.-Dedicación", "45019", "2027", "28000"],
    ]);
    expect(normalized).toContain("6123");
    expect(normalized).toContain("45019\n2027\n28000");
    expect(extraction.pii.breakdown.phones).toBe(0);
    expect(fingerprints.normalizerVersion).not.toMatch(/\+partial$/);
  });

  it("keeps the complete academic fingerprint when only the directory changes", async () => {
    const first = await read([
      [
        ...introduction,
        "IX.-Profesorado",
        "Nombre y apellidos: Marcador Ficticio",
      ],
    ]);
    const second = await read([
      [...introduction, "IX.-Profesorado", "Email: distinto@example.invalid"],
    ]);
    expect(first.fingerprints.fileSha256).not.toBe(
      second.fingerprints.fileSha256,
    );
    expect(first.fingerprints.normalizedTextSha256).toBe(
      second.fingerprints.normalizedTextSha256,
    );
    expect(first.fingerprints.normalizerVersion).not.toMatch(/\+partial$/);
    expect(second.fingerprints.normalizerVersion).toBe(
      first.fingerprints.normalizerVersion,
    );
  });
});
