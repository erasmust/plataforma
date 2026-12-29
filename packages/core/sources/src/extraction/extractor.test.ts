import { describe, expect, it } from "vitest";
import {
  detectExplicitCreditSystem,
  findUnitBoundCreditMatches,
  parseBareCreditValue,
  parseExactCredits,
} from "./credits.ts";
import { createExtractionNormalizer, extractDocument } from "./extractor.ts";
import { MAX_HTML_BYTES, MAX_HTML_DEPTH } from "./html-parser.ts";
import { MAX_PDF_BYTES, MAX_PDF_PAGES } from "./pdf-parser.ts";
import { hasEmail, scrubPiiText } from "./pii.ts";
import { buildSyntheticPdf } from "./test-pdf.ts";
import type { ConnectorExtractionProfile } from "./types.ts";

describe("parseExactCredits (I1-06)", () => {
  it("preserves exact decimal values without floating-point rounding", () => {
    expect(parseExactCredits("1,1", "ECTS")).toEqual({
      ok: true,
      credits: { value: "1.1", system: "ECTS", raw: "1,1" },
    });
    expect(parseExactCredits("4,35 ECTS")).toEqual({
      ok: true,
      credits: { value: "4.35", system: "ECTS", raw: "4,35 ECTS" },
    });
    expect(parseExactCredits("7.5 hp")).toEqual({
      ok: true,
      credits: { value: "7.5", system: "hp", raw: "7.5 hp" },
    });
    expect(parseExactCredits("5.0 / 5.00 CFU / ECTS")).toEqual({
      ok: true,
      credits: { value: "5.0", system: "CFU", raw: "5.0 / 5.00 CFU / ECTS" },
    });
    expect(parseExactCredits("6 credit points (180 hours)")).toEqual({
      ok: true,
      credits: {
        value: "6",
        system: "CP",
        raw: "6 credit points (180 hours)",
      },
    });
    expect(parseExactCredits("6 ECTS (150-180 hours)")).toMatchObject({
      ok: true,
      credits: { value: "6", system: "ECTS" },
    });
  });

  it("flags credit ranges and invalid values as doubtful", () => {
    expect(parseExactCredits("1-4")).toEqual({
      ok: false,
      reason: "credit_range",
    });
    expect(parseExactCredits("3 – 6 ECTS")).toEqual({
      ok: false,
      reason: "credit_range",
    });
    expect(parseExactCredits("2 to 5 hp")).toEqual({
      ok: false,
      reason: "credit_range",
    });
    expect(parseExactCredits("0 ECTS")).toEqual({
      ok: false,
      reason: "non_positive_credits",
    });
    expect(parseExactCredits("-6 ECTS")).toEqual({
      ok: false,
      reason: "non_positive_credits",
    });
    expect(parseExactCredits(".5 ECTS")).toEqual({
      ok: false,
      reason: "unparseable_credits",
    });
    expect(parseExactCredits("NA.")).toEqual({
      ok: false,
      reason: "unparseable_credits",
    });
  });

  it("binds unit-scoped credit matches to exact offsets across line breaks without matching durations", () => {
    const sample = "Written exam (90 min).\n6 CP can be earned.";
    expect(findUnitBoundCreditMatches(sample, "CP")).toEqual([
      {
        text: "6 CP",
        startOffset: 23,
        endOffset: 27,
        parsed: {
          ok: true,
          credits: { value: "6", system: "CP", raw: "6 CP" },
        },
      },
    ]);
    expect(findUnitBoundCreditMatches("Written exam (90 min).", "CP")).toEqual(
      [],
    );
    expect(
      findUnitBoundCreditMatches("Written exam (90 min).\n6\nCP", "CP"),
    ).toEqual([
      {
        text: "6\nCP",
        startOffset: 23,
        endOffset: 27,
        parsed: {
          ok: true,
          credits: { value: "6", system: "CP", raw: "6\nCP" },
        },
      },
    ]);
    expect(
      findUnitBoundCreditMatches("3-6 CP", "CP").map((m) => m.parsed),
    ).toEqual([{ ok: false, reason: "credit_range" }]);
    expect(
      findUnitBoundCreditMatches("-6 CP", "CP").map((m) => m.parsed),
    ).toEqual([{ ok: false, reason: "non_positive_credits" }]);
    expect(parseBareCreditValue("6", "CP")).toEqual({
      ok: true,
      credits: { value: "6", system: "CP", raw: "6" },
    });
    expect(parseBareCreditValue("90 min", "CP")).toBeNull();
  });

  it("limits cross-line credit continuations so exam durations cannot bind to labels or prose", () => {
    for (const nonCredit of [
      "Exam duration: 90\nECTS credits: 6",
      "Exam duration: 90\nECTS credit points: 6",
      "Exam duration: 90\nECTS points: 6",
      "Exam duration: 90\nECTS\ncredits: 6",
      "90\nECTS\ncredits: 6",
      "90\nECTS credits: 6",
      "90\nECTS credit points: 6",
      "90\nECTS points: 6",
      "Exam duration: 90\nECTS are awarded upon passing.",
      "Klausurdauer: 90\nLeistungspunkte werden vergeben.",
      "90\nECTS are awarded upon passing.",
      "90\nLeistungspunkte werden vergeben.",
      "Exam duration: 90\nECTS",
      "Exam duration: 90\nCP",
    ]) {
      expect(findUnitBoundCreditMatches(nonCredit, "CP"), nonCredit).toEqual(
        [],
      );
    }

    expect(
      findUnitBoundCreditMatches("Written exam (90 min).\n6\nECTS", "CP"),
    ).toEqual([
      {
        text: "6\nECTS",
        startOffset: 23,
        endOffset: 29,
        parsed: {
          ok: true,
          credits: { value: "6", system: "ECTS", raw: "6\nECTS" },
        },
      },
    ]);
    expect(
      findUnitBoundCreditMatches(
        "Written exam (90 min).\n6\nECTS credits",
        "CP",
      ),
    ).toEqual([
      {
        text: "6\nECTS credits",
        startOffset: 23,
        endOffset: 37,
        parsed: {
          ok: true,
          credits: { value: "6", system: "ECTS", raw: "6\nECTS credits" },
        },
      },
    ]);
    expect(
      findUnitBoundCreditMatches(
        "Exam duration: 90\nECTS credits: 6 ECTS",
        "CP",
      ).map((m) => ({ text: m.text, parsed: m.parsed })),
    ).toEqual([
      {
        text: "6 ECTS",
        parsed: {
          ok: true,
          credits: { value: "6", system: "ECTS", raw: "6 ECTS" },
        },
      },
    ]);
  });

  it.each(["+", "~", "∼", "…", "−", "–", "-", "/", "&", "±"])(
    "never reports the first amount of a compound credit expression separated by %s",
    (operator) => {
      for (const left of ["3 CP", "3\nCP"]) {
        for (const before of ["", " ", "\n"]) {
          // A split unit must end its own line.
          if (left.includes("\n") && before !== "\n") continue;
          for (const after of ["", " ", "\n"]) {
            for (const right of ["6 CP", "6 ECTS", "6.5 CP", "6,5\nCP", "6."]) {
              const expression = `${left}${before}${operator}${after}${right}`;
              const matches = findUnitBoundCreditMatches(expression);
              expect(matches, expression).toHaveLength(1);
              expect(matches[0]?.parsed.ok, expression).toBe(false);
              if (right !== "6.") expect(matches[0]?.text).toBe(expression);
            }
          }
        }
      }
      expect(findUnitBoundCreditMatches(`3${operator}6 CP`)[0]?.parsed.ok).toBe(
        false,
      );
    },
  );

  it("keeps a decimal workload outside the credit expression", () => {
    for (const text of ["6 CP and 1.5 hours.", "6 CP – 1,5 hours."]) {
      expect(findUnitBoundCreditMatches(text)[0]?.parsed).toEqual({
        ok: true,
        credits: { value: "6", system: "CP", raw: "6 CP" },
      });
    }
  });

  it.each(["≥", "≤", "≈", ">", "<", "±"])(
    "does not interpret %s as an exact amount",
    (prefix) => {
      expect(findUnitBoundCreditMatches(`${prefix}6 CP`)).toEqual([]);
    },
  );

  it("rejects Unicode minus ranges, en-dash negatives and trailing bare ranges without assuming the upper bound", () => {
    for (const range of [
      "3\u22126 CP",
      "3 \u2212 6 ECTS",
      "3\u20136 CP",
      "3 CP \u2212 6",
      "3 CP\u22126 CP",
      "3 CP to 6.",
    ]) {
      expect(
        findUnitBoundCreditMatches(range, "CP").map((m) => m.parsed),
        range,
      ).toEqual([{ ok: false, reason: "credit_range" }]);
    }

    for (const negative of ["\u20136 CP", "\u22126 CP", "\u20136\nCP"]) {
      expect(
        findUnitBoundCreditMatches(negative, "CP").map((m) => m.parsed),
        negative,
      ).toEqual([{ ok: false, reason: "non_positive_credits" }]);
    }

    expect(parseBareCreditValue("3\u22126", "CP")).toEqual({
      ok: false,
      reason: "credit_range",
    });
    expect(parseBareCreditValue("\u20136", "CP")).toEqual({
      ok: false,
      reason: "non_positive_credits",
    });
    expect(parseBareCreditValue("\u22126", "CP")).toEqual({
      ok: false,
      reason: "non_positive_credits",
    });

    expect(
      findUnitBoundCreditMatches("Written exam (90 min) \u2013 6 CP.", "CP"),
    ).toEqual([
      {
        text: "6 CP",
        startOffset: 24,
        endOffset: 28,
        parsed: {
          ok: true,
          credits: { value: "6", system: "CP", raw: "6 CP" },
        },
      },
    ]);
    expect(
      findUnitBoundCreditMatches("6 CP \u2013 180 hours.", "CP").map(
        (m) => m.parsed,
      ),
    ).toEqual([
      {
        ok: true,
        credits: { value: "6", system: "CP", raw: "6 CP" },
      },
    ]);
  });

  it("recognizes singular German Leistungspunkt as CP and abstains on contradictory unit pairs", () => {
    expect(detectExplicitCreditSystem("1 Leistungspunkt")).toBe("CP");
    expect(findUnitBoundCreditMatches("1 Leistungspunkt")).toEqual([
      {
        text: "1 Leistungspunkt",
        startOffset: 0,
        endOffset: 16,
        parsed: {
          ok: true,
          credits: { value: "1", system: "CP", raw: "1 Leistungspunkt" },
        },
      },
    ]);
    expect(findUnitBoundCreditMatches("1 Leistungspunkt", "ECTS")).toEqual([
      {
        text: "1 Leistungspunkt",
        startOffset: 0,
        endOffset: 16,
        parsed: {
          ok: true,
          credits: { value: "1", system: "CP", raw: "1 Leistungspunkt" },
        },
      },
    ]);

    for (const contradictory of [
      "6 CP / ECTS",
      "6 ECTS / CP",
      "1 Leistungspunkt / ECTS",
      "1 Leistungspunkt (ECTS)",
      "6 CP (ECTS)",
      "6 ECTS (CP)",
      "1 ECTS Leistungspunkt",
      "6 ECTS LP",
    ]) {
      expect(
        findUnitBoundCreditMatches(contradictory, "CP").map((m) => m.parsed),
        contradictory,
      ).toEqual([{ ok: false, reason: "conflicting_values" }]);
    }

    expect(
      findUnitBoundCreditMatches("6 Leistungspunkte (LP)", "CP").map(
        (m) => m.parsed,
      ),
    ).toEqual([
      {
        ok: true,
        credits: { value: "6", system: "CP", raw: "6 Leistungspunkte" },
      },
    ]);
    expect(
      findUnitBoundCreditMatches("6 ECTS credit points", "CP").map(
        (m) => m.parsed,
      ),
    ).toEqual([
      {
        ok: true,
        credits: { value: "6", system: "ECTS", raw: "6 ECTS credit points" },
      },
    ]);
  });

  it("withholds Unicode minus ranges and en-dash negatives end-to-end in unit-bound extraction", async () => {
    const profile: ConnectorExtractionProfile = {
      profileId: "fictitious-unicode-credits-html",
      version: "1.0.0",
      format: "html",
      fields: {
        code: [{ labelPattern: /^Code$/i }],
        title: [{ selector: "h1" }],
        credits: [
          {
            sectionHeadingPattern: /^Credits and grades$/i,
            creditEvidence: "unit_bound",
            defaultCreditSystem: "CP",
          },
        ],
        contents: [{ sectionHeadingPattern: /^Description$/i }],
      },
    };

    for (const [body, expectedReason] of [
      ["Written exam (90 min). 3\u22126 CP.", "doubtful:credits:credit_range"],
      [
        "Written exam (90 min). \u20136 CP.",
        "doubtful:credits:non_positive_credits",
      ],
      [
        "Written exam (90 min). \u22126 CP.",
        "doubtful:credits:non_positive_credits",
      ],
      [
        "Written exam (90 min). 3 CP \u2212 6.",
        "doubtful:credits:credit_range",
      ],
      [
        "Written exam (90 min). 1 Leistungspunkt / ECTS.",
        "doubtful:credits:conflicting_values",
      ],
    ] as const) {
      const html = new TextEncoder().encode(`<html><body>
        <h1>Synthetic Unicode Credits</h1>
        <p>Code: SYN-409</p>
        <h2>Credits and grades</h2>
        <p>${body}</p>
        <h2>Description</h2>
        <p>Synthetic syllabus body.</p>
      </body></html>`);
      const res = await extractDocument(
        { bytes: html, contentType: "text/html; charset=utf-8" },
        profile,
      );
      expect(res.fields.credits, body).toBeNull();
      expect(
        res.fragments.some((f) => f.field === "credits"),
        body,
      ).toBe(false);
      expect(res.qualityReport.needsReview, body).toBe(true);
      expect(res.qualityReport.reasons, body).toContain(expectedReason);
    }
  });
});

describe("scrubPiiText (I1-06)", () => {
  it("removes emails, phones and personal URLs without corrupting codes, dates or decimal credits", () => {
    const input = [
      "Course S02-CSC-1SO-00036-00 (code 054443) for 2026/27, published 2026-12-01.",
      "Credits: 4,35 ECTS and 1,1 hp.",
      "Write to fake.teacher@ficticia.test or mailto:other.staff@ficticia.test.",
      "Tel.: +34 91 555 12 34 / +46 (0)36 10 10 00 / 915 550 001.",
      "Profile: https://dir.ficticia.test/people/docente-42",
    ].join("\n");

    const result = scrubPiiText(input, {
      personalUrlPatterns: [/https?:\/\/dir\.ficticia\.test\/people\/\S+/i],
    });

    expect(result.text).toContain("S02-CSC-1SO-00036-00");
    expect(result.text).toContain("054443");
    expect(result.text).toContain("2026/27");
    expect(result.text).toContain("2026-12-01");
    expect(result.text).toContain("4,35 ECTS");
    expect(result.text).toContain("1,1 hp");
    expect(result.text).not.toContain("@");
    expect(result.text).not.toContain("555 12 34");
    expect(result.text).not.toContain("10 10 00");
    expect(result.text).not.toContain("915 550 001");
    expect(result.text).not.toContain("docente-42");

    expect(result.breakdown.emails).toBe(2);
    expect(result.breakdown.phones).toBe(3);
    expect(result.breakdown.personalUrls).toBe(1);
  });

  it("removes obfuscated addresses and grouped phone formats", () => {
    const values = [
      "test [at] ficticia [dot] test",
      "test(at)ficticia.test",
      "test [arroba] ficticia [dot] test",
      "Tel: (+34) 91 555 00 00",
      "91 555 0000",
      "91-5550000",
      "00 34 91 555 00 00",
    ];
    const result = scrubPiiText(values.join("\n"));
    expect(result.text).toBe("");
    expect(result.breakdown.emails).toBe(3);
    expect(result.breakdown.phones).toBe(4);
  });

  it.each([
    "ana.ficticia [arroba] ejemplo [punto] es",
    "ana.ficticia (arroba) ejemplo (punto) es",
    "ana [punto] ficticia [arroba] inf [punto] ejemplo [punto] es",
    "ana.ficticia{at}ejemplo.es",
    "ana.ficticia<at>ejemplo.es",
    "ana.ficticia[@]ejemplo.es",
    "ana.ficticia@ejemplo.edu.ar",
    "ana.ficticia(at)ejemplo.com.mx",
    "ana.ficticia [arroba] ejemplo [punto] edu [punto] ar",
    "ana.ficticia@.ejemplo.es",
    "ana.ficticia[at]ejemplo.museum",
    "ana.ficticia @ ejemplo.es",
    "ana.ficticia arroba ejemplo punto es",
    "ana.ficticia AT inf DOT ejemplo DOT es",
    "ana.ficticia arroba ejemplo punto com punto mx",
    "ana.ficticia [arroba] ejemplo [punto] be",
    "ana.ficticia (arroba) ejemplo (punto) no",
    "ana.ficticia [punto] prueba [arroba] ejemplo [punto] no",
    "ana.ficticia [punto] prueba [arroba] ejemplo [punto] lt",
    "ana.ficticia arroba ejemplo.es",
    "ana arroba ejemplo.edu.ar",
    "ana punto ficticia arroba ejemplo punto es",
    "ana [punto] ficticia arroba ejemplo.es",
    "ana.ficticia arroba inf.ejemplo punto es",
    "ana.ficticia arroba ejemplo [punto] es",
    "ana.ficticia@ejemplo punto es",
    "ana.ficticia [arroba] ejemplo punto es",
    "ana.ficticia at ejemplo.es",
    "ana.ficticia arroba ejemplo punto be",
    "ana.ficticia at ejemplo dot edu dot ar",
    "ana.ficticia @ ejemplo.mt",
    "ana.ficticia @ ejemplo.gov",
    "ana.ficticia @ inf.ejemplo.int",
    "ana @ ejemplo.gov",
  ])("removes a disguised address: %s", (address) => {
    const result = scrubPiiText(`Dudas: ${address}, en horario de clase.`);
    expect(result.text).toBe("Dudas: , en horario de clase.");
    expect(result.breakdown.emails).toBe(1);
  });

  it.each([
    "[1]",
    "[12]",
    "(2)",
    "[*]",
    "(**)",
    "(tutoría)",
    "[nota]",
    "(Lunes)",
    "[a]",
    "(0)",
    "(despacho 3)",
  ])(
    "removes an address with a note stuck to it and keeps the note: %s",
    (note) => {
      for (const sign of ["@", " @ ", " arroba ", "[arroba]"])
        for (const ending of [
          "no",
          "mt",
          "at",
          "ge",
          "to",
          "es",
          "gov",
          "edu",
        ]) {
          const text = `Escribe a ana.ficticia${sign}ejemplo.${ending}${note}`;
          expect(hasEmail(text)).toBe(true);
          expect(scrubPiiText(text).text).toBe(`Escribe a ${note}`);
        }
    },
  );

  it.each(["at", "ge", "to", "is", "id", "in", "lt", "int"])(
    "removes an address of a short host with a note: .%s",
    (ending) => {
      for (const note of [
        "(tutoría)",
        "[nota]",
        "(Lunes)",
        "(despacho 3)",
        "[a]",
        "[horario_de_tutorias]",
        "(device 3)",
        "(mask)",
        "[:]",
        "[1]",
      ])
        expect(
          scrubPiiText(`Escribe a ana.ficticia @ uni.${ending}${note}`).text,
        ).toBe(`Escribe a ${note}`);
    },
  );

  it.each([
    "We look at a dot product and at vectors.",
    "El operador arroba en Python. Decoradores.",
    "Se marca con un punto es decir, una coordenada.",
    "Look at example.com for the exercises.",
    "Producto y = W @ x.reshape(3) en NumPy.",
    "Calcula W @ x.lt(0) en pandas.",
    "Calcula W @ x.mT con PyTorch.",
    "Usa model.weight @ x.reshape(3) y model.weight @ x.mT.",
    "Compara df.a @ df.at[0] con df.a @ df.lt(0).",
    "Usa self.q @ self.k.mT[0] y model.weight @ x.to(device).",
    "Usa model.weight @ input.to(device).",
    'Usa model.weight @ input.to("mps") y x.w @ y.to("cuda:0").',
    "Usa model.weight @ inputs.to(torch.float32) y x.w @ batch.to('cuda').",
    "Python 3.2 at python.org, e.g. at uni.edu.",
    "Consulta la documentación at python.org.",
    "El operador arroba multiplica matrices. Se explica en el punto dos.",
    "Repasa el punto 3 y el producto W @ x en NumPy.",
    "Ampliado en el punto 2.4 at the end.",
    "Decorador @app.route en Flask y operador (@) numpy.matmul.",
    "A look at the dot com bubble.",
    "Asigna z = A @ B.no y W @ df.at[0].",
    "Looking at big dot com companies.",
    "El signo arroba y punto es decir, el dominio.",
    "Escribe arroba punto es punto final.",
  ])("keeps academic prose: %s", (text) => {
    expect(scrubPiiText(text)).toMatchObject({
      text,
      breakdown: { emails: 0 },
    });
  });

  it.each([
    "ana.perez@uam.es-luis.gil@uam.es",
    "ana.perez@uam.esluis.gil@uam.es",
    "ana.perez(at)uam.es-luis.gil(at)uam.es",
    "ana.perez@uam.es;luis.gil@uam.es",
  ])("leaves no name when two addresses are stuck together: %s", (text) => {
    const { text: clean } = scrubPiiText(`Contacto: ${text}`);
    expect(clean).not.toMatch(/ana|perez/);
  });

  it.each(["perez.a @ uio.no", "perez.a at uio.no", "perez_a @ uam.es"])(
    "removes a name that ends in an initial: %s",
    (text) => {
      expect(scrubPiiText(`Contacto: ${text}`).text).not.toContain("perez");
    },
  );

  it("removes an address whatever way each sign is written", () => {
    const left: string[] = [];
    const dots = [
      ".",
      " punto ",
      "[punto]",
      " (punto) ",
      " [dot] ",
      " dot ",
      "[ punto ]",
      " . ",
    ];
    const signs = [
      "@",
      " @ ",
      " arroba ",
      "[arroba]",
      " (at) ",
      " <@> ",
      " at ",
      "[ arroba ]",
      "_at_",
      " -arroba- ",
      "\u00a0arroba\u00a0",
    ];
    const domains = [
      ["es"],
      ["no"],
      ["mt"],
      ["com"],
      ["gov"],
      ["university"],
      ["edu", "ar"],
    ];
    for (const nameDot of [...dots, ""])
      for (const sign of signs)
        for (const dot of dots)
          for (const domain of domains) {
            // Without a dot in the name these read as code or as prose:
            // «A @ B.no», «look at big dot com».
            if (nameDot === "" && sign === " at ") continue;
            if (nameDot === "" && sign === " @ " && dot === ".") {
              if (["no", "mt"].includes(domain.join("."))) continue;
            }
            const address = `ana${nameDot}ficticia${sign}${["ejemplo", ...domain].join(dot)}`;
            const text = `Escribe a ${address}`;
            const result = scrubPiiText(text);
            if (/ana|ficticia|ejemplo/.test(result.text) || !hasEmail(text))
              left.push(address);
          }
    expect(left).toEqual([]);
  });

  it("reads long repeated fragments without backtracking", () => {
    const started = performance.now();
    for (const part of [
      "a at a dot ",
      "a[punto]",
      "a@a.",
      "a @ ",
      "a..",
      "a punto ",
      "a arroba ",
      "a.a at ",
      "a arroba a punto ",
      "a . ",
      "a_at_",
      "a.a @ a . ",
    ])
      scrubPiiText(part.repeat(20_000));
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("keeps long non-email tokens and handles separators after a redaction", () => {
    const longToken = "a".repeat(16_384);
    expect(scrubPiiText(`${longToken} [ test@ficticia.test ; ]`).text).toBe(
      longToken,
    );
  });
});

describe("extractDocument with fictitious PDF syllabus (I1-06)", () => {
  const pdfProfile: ConnectorExtractionProfile = {
    profileId: "fictitious-numbered-pdf",
    version: "1.0.0",
    format: "pdf",
    excludeLinePatterns: [/^Fecha firma:.*Hash:/i],
    sectionHeadingPatterns: [/^[IVX]+\.\s*-\s*.+/],
    pii: {
      sectionHeadingPatterns: [/profesorado/i],
      inlineLabelPatterns: [/^Responsible lecturer$/i],
    },
    fields: {
      code: [{ labelPattern: /^C[oó]digo$/i }],
      title: [{ labelPattern: /^Nombre de la asignatura$/i }],
      credits: [
        {
          labelPattern: /^Cr[eé]ditos$/i,
          defaultCreditSystem: "ECTS",
        },
      ],
      period: [{ labelPattern: /^Periodo$/i }],
      languages: [{ labelPattern: /^Idioma$/i }],
      learningOutcomes: [
        { sectionHeadingPattern: /resultados de aprendizaje/i },
      ],
      contents: [{ sectionHeadingPattern: /contenidos/i }],
    },
  };

  const makePdf = (signatureSuffix: string) =>
    buildSyntheticPdf({
      author: "Dr. Autor Metadato Ficticio",
      title: "Guía Ficticia",
      pages: [
        [
          "I.-Identificación de la Asignatura",
          "Código: FICT-401",
          "Nombre de la asignatura: Sistemas Distribuidos Ficticios",
          "Créditos: 4,35 ECTS",
          "Periodo: Primer cuatrimestre",
          "Idioma: Español / Inglés",
          "Responsible lecturer:",
          "Dr. Docente Inline Ficticio: Oficina 21",
          "II.-Resultados de aprendizaje",
          "Diseñar servicios tolerantes a fallos y verificar propiedades de consistencia.",
          `Fecha firma: 2026-12-01 12:00:0${signatureSuffix} | Hash: abc${signatureSuffix}`,
        ],
        [
          "III.-Contenidos",
          "Tema 1: Consenso distribuido y replicación.",
          "Tema 2: Tolerancia a particiones. Consultas en soporte.ficticio@ficticia.test o +34 91 555 88 99.",
          "IV.-Profesorado",
          "Prof. Nombre Inventado Uno - uno@ficticia.test - Tel: 915 550 001",
          "Dra. Nombre Inventado Dos - dos@ficticia.test - Despacho 204",
          `Fecha firma: 2026-12-01 12:00:0${signatureSuffix} | Hash: def${signatureSuffix}`,
        ],
      ],
    });

  it("extracts exact credits 4.35, strips all faculty PII and records page locators deterministically", async () => {
    const bytes = makePdf("1");
    const first = await extractDocument(
      { bytes, contentType: "application/pdf" },
      pdfProfile,
    );
    const second = await extractDocument(
      { bytes, contentType: "application/pdf" },
      pdfProfile,
    );

    // 100% deterministic across runs.
    expect(second).toEqual(first);

    expect(first.fields.code).toBe("FICT-401");
    expect(first.fields.title).toBe("Sistemas Distribuidos Ficticios");
    expect(first.fields.credits).toEqual({
      value: "4.35",
      system: "ECTS",
      raw: "4,35 ECTS",
    });
    expect(first.fields.period).toBe("Primer cuatrimestre");
    expect(first.fields.languages).toEqual(["Español", "Inglés"]);
    expect(first.fields.learningOutcomes).toContain("tolerantes a fallos");
    expect(first.fields.contents).toContain("Consenso distribuido");
    expect(first.qualityReport.needsReview).toBe(false);
    expect(first.qualityReport.missingFields).toEqual([]);
    expect(first.qualityReport.doubtfulFields).toEqual([]);

    // Zero PII and zero dynamic signature footer in any field or fragment.
    const serialized = JSON.stringify({
      fields: first.fields,
      fragments: first.fragments,
      document: first.document,
    });
    for (const forbidden of [
      "Autor Metadato Ficticio",
      "Docente Inline Ficticio",
      "Nombre Inventado Uno",
      "Nombre Inventado Dos",
      "@ficticia.test",
      "555 88 99",
      "550 001",
      "Fecha firma",
    ]) {
      expect(serialized).not.toContain(forbidden);
    }

    // PII removal counts are accurately recorded.
    expect(first.pii.breakdown.metadata).toBe(1);
    expect(first.pii.breakdown.sections).toBe(1);
    expect(first.pii.breakdown.inlineZones).toBe(1);
    expect(first.pii.breakdown.emails).toBe(1);
    expect(first.pii.breakdown.phones).toBe(1);
    expect(first.pii.totalRemoved).toBe(5);

    // Fragments carry exact 1-based page numbers and non-negative offsets.
    const contentsFrag = first.fragments.find((f) => f.field === "contents");
    const creditsFrag = first.fragments.find((f) => f.field === "credits");
    expect(creditsFrag?.locator.page).toBe(1);
    expect(contentsFrag?.locator.page).toBe(2);
    expect(contentsFrag?.locator.section).toBe("III.-Contenidos");
    expect(contentsFrag?.locator.startOffset).toBeGreaterThanOrEqual(0);
    expect(contentsFrag?.locator.endOffset).toBeGreaterThan(
      contentsFrag?.locator.startOffset ?? 0,
    );
  });

  it("produces identical normalized text across PDFs differing only in per-download signature footers (AR-13)", async () => {
    const normalizer = createExtractionNormalizer(pdfProfile);
    const norm1 = await normalizer.normalize({
      url: "https://ficticia.test/guide.pdf",
      bytes: makePdf("1"),
      contentType: "application/pdf",
    });
    const norm2 = await normalizer.normalize({
      url: "https://ficticia.test/guide.pdf",
      bytes: makePdf("2"),
      contentType: "application/pdf",
    });
    expect(norm1).toBe(norm2);
    expect(norm1).not.toContain("Fecha firma");
    expect(norm1).not.toContain("Nombre Inventado");
  });

  it("groups nearby Y coordinates only after sorting by the baseline", async () => {
    const bytes = buildSyntheticPdf({
      pages: [
        [
          { text: "right", x: 200, y: 760 },
          { text: "left", x: 48, y: 758 },
          { text: "lower", x: 48, y: 755 },
        ],
      ],
    });
    const result = await extractDocument({ bytes }, pdfProfile);
    expect(result.document.pages[0]?.lines).toEqual(["left right", "lower"]);
  });

  it("rejects oversized or excessively long PDFs before reading pages", async () => {
    await expect(
      extractDocument({ bytes: new Uint8Array(MAX_PDF_BYTES + 1) }, pdfProfile),
    ).rejects.toThrow("PDF extraction byte limit exceeded");
    const bytes = buildSyntheticPdf({
      pages: Array.from({ length: MAX_PDF_PAGES + 1 }, () => ["Academic text"]),
    });
    await expect(extractDocument({ bytes }, pdfProfile)).rejects.toThrow(
      "PDF extraction page limit exceeded",
    );
  });
});

describe("extractDocument with fictitious ISO-8859-1 HTML syllabus (I1-06)", () => {
  const htmlProfile: ConnectorExtractionProfile = {
    profileId: "fictitious-tabbed-html",
    version: "1.0.0",
    format: "html",
    defaultEncoding: "iso-8859-1",
    rootSelector: "#tab-es",
    excludeSelectors: ["nav.breadcrumb", "footer.print-date"],
    pii: {
      sectionSelectors: [".staff-card", "#schedule-table"],
      sectionHeadingPatterns: [/coordinador/i],
      tableColumnPatterns: [/docente/i],
      inlineLabelPatterns: [/^Lecturer$/i],
      personalUrlPatterns: [/https?:\/\/directorio\.ficticia\.test\/p\/\S+/i],
    },
    fields: {
      code: [{ labelPattern: /^1\.1\s+C[oó]digo$/i }],
      title: [{ selector: "h1.course-title" }],
      credits: [
        {
          labelPattern: /^1\.6\s+N[uú]mero de cr[eé]ditos ECTS$/i,
          defaultCreditSystem: "ECTS",
        },
      ],
      period: [{ labelPattern: /^1\.5\s+Cuatrimestre$/i }],
      languages: [{ labelPattern: /^1\.7\s+Idioma$/i }],
      learningOutcomes: [{ sectionHeadingPattern: /^1\.12\s+Resultados/i }],
      contents: [{ sectionHeadingPattern: /^1\.13\s+Contenidos/i }],
    },
  };

  const htmlString = `<!DOCTYPE html>
<html>
<head>
  <meta charset="ISO-8859-1">
  <meta name="author" content="Autor HTML Ficticio">
</head>
<body>
  <div id="tab-en">
    <h1 class="course-title">Wrong English Tab Title</h1>
    <p>1.6 Número de créditos ECTS: 99</p>
  </div>
  <div id="tab-es">
    <nav class="breadcrumb">Inicio > Grado</nav>
    <h1 class="course-title">Programación Declarativa Ficticia</h1>
    <dl>
      <dt>1.1 Código</dt><dd>18777</dd>
      <dt>1.5 Cuatrimestre</dt><dd>Segundo</dd>
      <dt>1.6 Número de créditos ECTS</dt><dd>1,1</dd>
      <dt>1.7 Idioma</dt><dd>Español</dd>
    </dl>
    <div class="staff-card">
      <p>Prof. Tarjeta Ficticia (tarjeta@ficticia.test, +34 91 555 00 11)</p>
    </div>
    <h2>1.11 Coordinador/a</h2>
    <p>Dra. Coordinadora Ficticia - https://directorio.ficticia.test/p/coord1</p>
    <h2>1.12 Resultados de aprendizaje</h2>
    <p>Aplicar recursión estructural y tipos algebraicos.</p>
    <p>Lecturer: Dr. Inline Html Ficticio</p>
    <h2>1.13 Contenidos</h2>
    <p>Bloque 1: Funciones puras e inmutabilidad. Dudas: dudas@ficticia.test.</p>
    <table>
      <thead><tr><th>Tema</th><th>Docente</th><th>Horas</th></tr></thead>
      <tbody>
        <tr><td>Polimorfismo</td><td>Prof. Columna Ficticia</td><td>10</td></tr>
      </tbody>
    </table>
    <div id="schedule-table"><p>Lunes 10:00 - Prof. Horario Ficticio</p></div>
    <footer class="print-date">Impreso el 01/12/2026</footer>
  </div>
</body>
</html>`;

  it("decodes ISO-8859-1, scopes to the Spanish tab, preserves 1.1 ECTS and strips all PII layers", async () => {
    const bytes = new Uint8Array(Buffer.from(htmlString, "latin1"));
    const first = await extractDocument(
      { bytes, contentType: "text/html" },
      htmlProfile,
    );
    const second = await extractDocument(
      { bytes, contentType: "text/html" },
      htmlProfile,
    );

    expect(second).toEqual(first);
    expect(first.fields.code).toBe("18777");
    expect(first.fields.title).toBe("Programación Declarativa Ficticia");
    expect(first.fields.credits).toEqual({
      value: "1.1",
      system: "ECTS",
      raw: "1,1",
    });
    expect(first.fields.period).toBe("Segundo");
    expect(first.fields.languages).toEqual(["Español"]);
    expect(first.fields.learningOutcomes).toContain("recursión estructural");
    expect(first.fields.contents).toContain("Polimorfismo");
    expect(first.qualityReport.needsReview).toBe(false);

    const serialized = JSON.stringify({
      fields: first.fields,
      fragments: first.fragments,
      document: first.document,
    });
    for (const forbidden of [
      "Wrong English Tab Title",
      "Autor HTML Ficticio",
      "Tarjeta Ficticia",
      "Coordinadora Ficticia",
      "Inline Html Ficticio",
      "Columna Ficticia",
      "Horario Ficticio",
      "@ficticia.test",
      "555 00 11",
      "directorio.ficticia.test",
      "Impreso el",
    ]) {
      expect(serialized).not.toContain(forbidden);
    }

    expect(first.pii.breakdown.metadata).toBe(1);
    expect(first.pii.breakdown.sections).toBe(3); // 2 selectors + 1 heading
    expect(first.pii.breakdown.tableColumns).toBe(1);
    expect(first.pii.breakdown.inlineZones).toBe(1);
    expect(first.pii.breakdown.emails).toBe(1);
    expect(first.pii.totalRemoved).toBe(7);

    for (const frag of first.fragments) {
      expect(frag.locator.page).toBeNull();
      expect(frag.locator.startOffset).toBeGreaterThanOrEqual(0);
      expect(frag.locator.endOffset).toBeGreaterThan(frag.locator.startOffset);
    }
  });

  it("redacts private sections, wrapped values and logical table columns before selecting fields", async () => {
    const bytes = new TextEncoder().encode(`<html><head>
      <meta name="Author" content="PRIVATE META 1">
      <meta name="DC.creator" content="PRIVATE META 2">
      <meta property="article:author" content="PRIVATE META 3">
    </head><body><main id="guide">
      <h1>Academic title</h1>
      <h2>Coordinator</h2>
      <section><p>PRIVATE HEADING VALUE</p><h3>Office</h3><p>PRIVATE SUBSECTION</p>
      <h2>Academic topics</h2><p>Topic retained after the private heading.</p></section>
      <dl>
        <dt>Lecturer:</dt><dd>PRIVATE FIRST DD</dd><dd>PRIVATE SECOND DD</dd>
        <dt>Academic note:</dt><dd>Note retained<br>Lecturer: PRIVATE INNER DD</dd>
      </dl>
      <p>Lecturer:</p><p id="lone-value">PRIVATE WRAPPED VALUE</p>
      <table><tr><th>Lecturer:</th><td>PRIVATE ROW VALUE</td></tr></table>
      <table>
        <thead><tr><th colspan="2">Topic</th><th>Docente</th><th>Hours</th></tr></thead>
        <tbody>
          <tr><td rowspan="2">Topic group</td><td>Topic one</td><td>PRIVATE COLUMN A</td><td>10 hours</td></tr>
          <tr><td>Topic two</td><td>PRIVATE COLUMN B</td><td>20 hours</td></tr>
        </tbody>
      </table>
    </main></body></html>`);
    const result = await extractDocument(
      { bytes },
      {
        ...htmlProfile,
        rootSelector: undefined,
        defaultEncoding: "utf-8",
        includeSectionFragments: true,
        pii: { ...htmlProfile.pii, sectionHeadingPatterns: [/^Coordinator$/i] },
        fields: {
          code: [{ selector: "#lone-value" }],
          contents: [{ selector: "#guide" }],
          learningOutcomes: [{ labelPattern: /^Academic note$/i }],
        },
      },
    );

    expect(JSON.stringify(result)).not.toContain("PRIVATE");
    expect(result.fields.code).toBeNull();
    expect(result.fields.learningOutcomes).toBe("Note retained");
    for (const academic of [
      "Topic retained",
      "Topic group",
      "Topic one",
      "Topic two",
      "10 hours",
      "20 hours",
    ]) {
      expect(result.fields.contents).toContain(academic);
    }
    expect(result.pii.breakdown).toMatchObject({
      metadata: 3,
      sections: 2,
      tableColumns: 2,
    });
  });

  it("rejects excessive HTML bytes and nesting before traversing the DOM", async () => {
    await expect(
      extractDocument(
        { bytes: new Uint8Array(MAX_HTML_BYTES + 1) },
        htmlProfile,
      ),
    ).rejects.toThrow("HTML extraction byte limit exceeded");
    const deep =
      "<div>".repeat(MAX_HTML_DEPTH + 1) +
      "Text" +
      "</div>".repeat(MAX_HTML_DEPTH + 1);
    await expect(
      extractDocument({ bytes: new TextEncoder().encode(deep) }, htmlProfile),
    ).rejects.toThrow("HTML extraction depth limit exceeded");
  });
});

describe("quality report flags incomplete or doubtful guides for review (I1-06)", () => {
  const profile: ConnectorExtractionProfile = {
    profileId: "fictitious-quality-html",
    version: "1.0.0",
    format: "html",
    fields: {
      code: [{ labelPattern: /^Code$/i }],
      title: [{ selector: "h1" }],
      credits: [{ labelPattern: /^Credits$/i, defaultCreditSystem: "ECTS" }],
      contents: [{ sectionHeadingPattern: /^Description$/i }],
      learningOutcomes: [{ sectionHeadingPattern: /^Outcomes$/i }],
    },
  };

  it("marks range credits and NA. descriptions as doubtful and sets needsReview = true", async () => {
    const html = `<html><body>
      <h1>Seminar in Fictitious Topics</h1>
      <p>Code: SEM-900</p>
      <p>Credits: 1-4 ECTS</p>
      <h2>Description</h2>
      <p>NA.</p>
    </body></html>`;

    const result = await extractDocument(
      {
        bytes: new TextEncoder().encode(html),
        contentType: "text/html; charset=utf-8",
      },
      profile,
    );

    expect(result.fields.code).toBe("SEM-900");
    expect(result.fields.title).toBe("Seminar in Fictitious Topics");
    expect(result.fields.credits).toBeNull();
    expect(result.fields.contents).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.qualityReport.doubtfulFields).toEqual([
      { field: "credits", reason: "credit_range" },
      { field: "contents", reason: "placeholder" },
    ]);
    expect(result.qualityReport.reasons).toContain("missing:credits");
    expect(result.qualityReport.reasons).toContain(
      "doubtful:credits:credit_range",
    );
    expect(result.qualityReport.reasons).toContain("missing:contents");
    expect(result.qualityReport.reasons).toContain(
      "doubtful:contents:placeholder",
    );
  });

  it("never returns a bare label line without a colon as its own field value", async () => {
    const bareLabelProfile: ConnectorExtractionProfile = {
      profileId: "fictitious-bare-label-html",
      version: "1.0.0",
      format: "html",
      fields: {
        period: [{ labelPattern: /^Period$/i }],
        languages: [{ labelPattern: /^Language of instruction$/i }],
      },
    };
    const html = `<html><body>
      <div>Period</div>
      <div>Language of instruction</div>
    </body></html>`;
    const result = await extractDocument(
      {
        bytes: new TextEncoder().encode(html),
        contentType: "text/html; charset=utf-8",
      },
      bareLabelProfile,
    );
    expect(result.fields.period).toBeNull();
    expect(result.fields.languages).toEqual([]);
  });

  it("supports HTML5 <div>-wrapped <dl> items, headingSelectors PII redaction, inlineLinePatterns and PDF inline prefix headings", async () => {
    const htmlDivDlProfile: ConnectorExtractionProfile = {
      profileId: "fictitious-div-dl-html",
      version: "1.0.0",
      format: "html",
      headingSelectors: [".custom-heading"],
      pii: {
        sectionHeadingPatterns: [/^Lecturers\b/i],
        inlineLabelPatterns: [/^Course Coordinator$/i],
      },
      fields: {
        code: [{ labelPattern: /^Course code$/i }],
        period: [{ labelPattern: /^Teaching semesters$/i }],
        contents: [{ sectionHeadingPattern: /^Syllabus\b/i }],
      },
    };
    const html = `<html><body>
      <dl>
        <div><dt>Course code</dt><dd>SYN-200</dd></div>
        <div><dt>Teaching semesters</dt>Autumn</div>
        <div><dt>Course Coordinator</dt><dd>Prof. Hidden Div Coordinator</dd></div>
      </dl>
      <div class="row">
        <div class="label"><p class="custom-heading">Lecturers</p></div>
        <div class="val"><p>Dr. Hidden One</p><p>Dr. Hidden Two</p></div>
      </div>
      <div class="row">
        <div class="label"><p class="custom-heading">Syllabus</p></div>
        <div class="val"><p>Synthetic distributed consensus and replication.</p></div>
      </div>
    </body></html>`;
    const htmlRes = await extractDocument(
      {
        bytes: new TextEncoder().encode(html),
        contentType: "text/html; charset=utf-8",
      },
      htmlDivDlProfile,
    );
    expect(htmlRes.fields.code).toBe("SYN-200");
    expect(htmlRes.fields.period).toBe("Autumn");
    expect(htmlRes.fields.contents).toContain("distributed consensus");
    const serializedHtml = JSON.stringify(htmlRes);
    expect(serializedHtml).not.toContain("Hidden Div Coordinator");
    expect(serializedHtml).not.toContain("Hidden One");
    expect(serializedHtml).not.toContain("Hidden Two");

    const pdfInlineProfile: ConnectorExtractionProfile = {
      profileId: "fictitious-inline-pdf",
      version: "1.0.0",
      format: "pdf",
      sectionHeadingPatterns: [/^Content\s+/],
      pii: {
        inlineLinePatterns: [/^LECTURER\s+\S/i],
      },
      fields: {
        code: [
          {
            labelPattern: /^CODE\s+\S/i,
            valuePattern: /^CODE\s+(.+)$/i,
          },
        ],
        contents: [{ sectionHeadingPattern: /^Content\b/i }],
      },
    };
    const pdfBytes = buildSyntheticPdf({
      pages: [
        [
          "CODE SYN-PDF-1",
          "LECTURER Dr. Hidden Space Teacher",
          "Content Synthetic verification of two-column PDF headings.",
        ],
      ],
    });
    const pdfRes = await extractDocument({ bytes: pdfBytes }, pdfInlineProfile);
    expect(pdfRes.fields.code).toBe("SYN-PDF-1");
    expect(pdfRes.fields.contents).toContain("two-column PDF headings");
    expect(pdfRes.pii.breakdown.inlineZones).toBe(1);
    expect(JSON.stringify(pdfRes)).not.toContain("Hidden Space Teacher");
  });

  it("strips multi-line teacher PII across multiple <dt>/<dd> groups inside <dl><div> without losing academic fields or leaking into normalized fingerprints", async () => {
    const mixedDlProfile: ConnectorExtractionProfile = {
      profileId: "fictitious-mixed-dl-div-html",
      version: "1.0.0",
      format: "html",
      pii: {
        inlineLabelPatterns: [/^Course Coordinator$/i, /^Lecturer$/i],
      },
      fields: {
        code: [{ labelPattern: /^Course code$/i }],
        title: [{ selector: "h1" }],
        credits: [
          { labelPattern: /^ECTS credits$/i, defaultCreditSystem: "ECTS" },
        ],
        period: [{ labelPattern: /^Teaching semesters$/i }],
        languages: [{ labelPattern: /^Teaching language$/i }],
        contents: [{ sectionHeadingPattern: /^Content$/i }],
        learningOutcomes: [{ sectionHeadingPattern: /^Learning Outcomes$/i }],
      },
    };

    const buildHtml = (suffix: string) =>
      new TextEncoder().encode(`<html><body><main>
        <h1>Synthetic Distributed Systems</h1>
        <dl class="course-summary">
          <div>
            <dt>ECTS credits</dt><dd>10</dd>
            <dt>Course Coordinator</dt>
            <dd>Prof. Ficticio Primero ${suffix}<br/>Dra. Ficticia Segunda ${suffix}</dd>
            <dd>Dr. Ficticio Tercero ${suffix}</dd>
          </div>
          <div>
            <dt>Lecturer</dt>
            <dd>Ing. Ficticio Cuarto ${suffix}<br/>Mgr. Ficticia Quinta ${suffix}</dd>
            <dd>Dr. Ficticio Sexto ${suffix}</dd>
            <dt>Course code</dt><dd>SYN-310</dd>
            <dt>Teaching semesters</dt>Autumn
          </div>
          <div>
            <dt>Course Coordinator</dt>
            Prof. Ficticio Suelto ${suffix}<br/>Dra. Ficticia Suelta ${suffix}
            <dt>Teaching language</dt><dd>English</dd>
          </div>
        </dl>
        <h2>Content</h2>
        <p>Consensus protocols, replicated logs and failure detectors.</p>
        <h2>Learning Outcomes</h2>
        <p>Design fault-tolerant distributed services.</p>
      </main></body></html>`);

    const bytesA = buildHtml("Alfa");
    const bytesB = buildHtml("Beta");

    const extracted = await extractDocument(
      { bytes: bytesA, contentType: "text/html; charset=utf-8" },
      mixedDlProfile,
    );

    expect(extracted.qualityReport.needsReview).toBe(false);
    expect(extracted.qualityReport.missingFields).toEqual([]);
    expect(extracted.fields.code).toBe("SYN-310");
    expect(extracted.fields.title).toBe("Synthetic Distributed Systems");
    expect(extracted.fields.credits).toEqual({
      value: "10",
      system: "ECTS",
      raw: "10",
    });
    expect(extracted.fields.period).toBe("Autumn");
    expect(extracted.fields.languages).toEqual(["English"]);
    expect(extracted.fields.contents).toContain("replicated logs");
    expect(extracted.fragments.map((f) => f.field)).toEqual(
      expect.arrayContaining([
        "code",
        "title",
        "credits",
        "period",
        "languages",
        "contents",
      ]),
    );

    const normalizer = createExtractionNormalizer(mixedDlProfile);
    const normA = await normalizer.normalize({
      url: "https://ficticia.test/courses/syn-310",
      bytes: bytesA,
      contentType: "text/html; charset=utf-8",
    });
    const normB = await normalizer.normalize({
      url: "https://ficticia.test/courses/syn-310",
      bytes: bytesB,
      contentType: "text/html; charset=utf-8",
    });

    expect(normA).toBe(normB);

    const serialized = JSON.stringify({
      fields: extracted.fields,
      fragments: extracted.fragments,
      document: extracted.document,
      normalized: normA,
    });
    for (const leaked of [
      "Ficticio Primero",
      "Ficticia Segunda",
      "Ficticio Tercero",
      "Ficticio Cuarto",
      "Ficticia Quinta",
      "Ficticio Sexto",
      "Ficticio Suelto",
      "Ficticia Suelta",
      "Alfa",
      "Beta",
    ]) {
      expect(serialized).not.toContain(leaked);
    }
  });

  it("refuses to collapse a multi-course document with distinct course codes into a single mixed card while preserving single-course guides", async () => {
    const multiProfile: ConnectorExtractionProfile = {
      profileId: "fictitious-multi-course-pdf",
      version: "1.0.0",
      format: "pdf",
      sectionHeadingPatterns: [/^DESCRIPTION$/i],
      pii: {
        inlineLinePatterns: [/^LECTURER\s+\S/i],
      },
      fields: {
        code: [
          {
            labelPattern: /^SUBJECT CODE\s+\S/i,
            valuePattern: /^SUBJECT CODE\s+(.+)$/i,
          },
        ],
        title: [
          {
            labelPattern: /^SUBJECT NAME\s+\S/i,
            valuePattern: /^SUBJECT NAME\s+(.+)$/i,
          },
        ],
        credits: [
          {
            labelPattern: /^ECTS CREDIT VALUE\s+\S/i,
            valuePattern: /^ECTS CREDIT VALUE\s+(.+)$/i,
            defaultCreditSystem: "ECTS",
          },
        ],
        contents: [{ sectionHeadingPattern: /^DESCRIPTION$/i }],
      },
    };

    const twoCoursePdf = buildSyntheticPdf({
      pages: [
        [
          "SUBJECT NAME Synthetic Algorithms",
          "SUBJECT CODE SYN-CAT-01",
          "ECTS CREDIT VALUE 3 CREDITS",
          "LECTURER Prof. Ficticio Uno",
          "DESCRIPTION",
          "Graph traversal and shortest paths.",
        ],
        [
          "SUBJECT NAME Synthetic Compilers",
          "SUBJECT CODE SYN-CAT-02",
          "ECTS CREDIT VALUE 5 CREDITS",
          "LECTURER Dra. Ficticia Dos",
          "DESCRIPTION",
          "Lexical analysis, parsing and code generation.",
        ],
      ],
    });

    const multiRes = await extractDocument(
      { bytes: twoCoursePdf },
      multiProfile,
    );
    expect(multiRes.qualityReport.needsReview).toBe(true);
    expect(multiRes.qualityReport.doubtfulFields).toEqual([
      { field: "code", reason: "multiple_course_codes" },
    ]);
    expect(multiRes.qualityReport.reasons).toContain(
      "doubtful:code:multiple_course_codes",
    );
    expect(multiRes.fields).toEqual({
      code: null,
      title: null,
      credits: null,
      period: null,
      languages: [],
      contents: null,
      learningOutcomes: null,
    });
    expect(multiRes.fragments).toEqual([]);
    expect(multiRes.pii.breakdown.inlineZones).toBe(2);
    expect(JSON.stringify(multiRes)).not.toContain("Ficticio Uno");
    expect(JSON.stringify(multiRes)).not.toContain("Ficticia Dos");

    // Repeating the same course code on a second page still extracts cleanly as a single guide.
    const singleRepeatedCodePdf = buildSyntheticPdf({
      pages: [
        [
          "SUBJECT NAME Synthetic Algorithms",
          "SUBJECT CODE SYN-CAT-01",
          "ECTS CREDIT VALUE 3 CREDITS",
          "LECTURER Prof. Ficticio Uno",
          "DESCRIPTION",
          "Graph traversal and shortest paths.",
        ],
        [
          "SUBJECT CODE SYN-CAT-01",
          "Dynamic programming and amortized complexity.",
        ],
      ],
    });
    const singleRes = await extractDocument(
      { bytes: singleRepeatedCodePdf },
      multiProfile,
    );
    expect(singleRes.qualityReport.needsReview).toBe(false);
    expect(singleRes.fields.code).toBe("SYN-CAT-01");
    expect(singleRes.fields.title).toBe("Synthetic Algorithms");
    expect(singleRes.fields.credits).toEqual({
      value: "3",
      system: "ECTS",
      raw: "3 CREDITS",
    });
    expect(singleRes.fields.contents).toContain("Graph traversal");
    expect(singleRes.fragments.length).toBeGreaterThanOrEqual(4);
    expect(JSON.stringify(singleRes)).not.toContain("Ficticio Uno");
  });

  it("extracts a canonical sourceUrlParam fallback with exact parameter offsets, handles percent-encoding, rejects conflicting duplicates, and keeps document-text priority", async () => {
    const urlFallbackProfile: ConnectorExtractionProfile = {
      profileId: "fictitious-url-param-html",
      version: "1.0.0",
      format: "html",
      fields: {
        code: [
          { labelPattern: /^Code$/i },
          { sourceUrlParam: "courseId", valuePattern: /^(\d{4,12})$/ },
        ],
        title: [{ selector: "h1" }],
        credits: [{ labelPattern: /^Credits$/i, defaultCreditSystem: "ECTS" }],
        contents: [{ sectionHeadingPattern: /^Description$/i }],
      },
    };

    const htmlWithoutCode = `<html><body>
      <h1>Distributed Systems Fictitious</h1>
      <p>Credits: 6 ECTS</p>
      <h2>Description</h2>
      <p>Replication, consensus and fault tolerance.</p>
    </body></html>`;
    const bytesWithoutCode = new TextEncoder().encode(htmlWithoutCode);

    // 1. Repeated number earlier in the URL path and another query key: offsets must point exclusively to courseId.
    const repeatedUrl =
      "https://catalogue.university.test/2034099/guide?other=2034099&courseId=2034099&year=2026-27";
    const repeated = await extractDocument(
      {
        bytes: bytesWithoutCode,
        contentType: "text/html; charset=utf-8",
        sourceUrl: repeatedUrl,
      },
      urlFallbackProfile,
    );
    expect(repeated.fields.code).toBe("2034099");
    expect(repeated.qualityReport.needsReview).toBe(false);
    const repeatedFrag = repeated.fragments.find((f) => f.field === "code");
    const expectedRepeatedStart =
      repeatedUrl.indexOf("courseId=") + "courseId=".length;
    expect(repeatedFrag).toMatchObject({
      field: "code",
      text: "2034099",
      locator: {
        page: null,
        section: "source_url",
        selector: "query:courseId",
        startOffset: expectedRepeatedStart,
        endOffset: expectedRepeatedStart + "2034099".length,
      },
    });
    expect(
      repeatedUrl.slice(
        repeatedFrag?.locator.startOffset ?? 0,
        repeatedFrag?.locator.endOffset ?? 0,
      ),
    ).toBe("2034099");

    // 2. Percent-encoded parameter value: offsets span the exact encoded value in courseId (never 0 or earlier path/key).
    const encodedValue = "%32%30%33%34%30%39%39";
    const encodedUrl = `https://catalogue.university.test/2034099/guide?other=2034099&courseId=${encodedValue}#top`;
    const encoded = await extractDocument(
      {
        bytes: bytesWithoutCode,
        contentType: "text/html; charset=utf-8",
        sourceUrl: encodedUrl,
      },
      urlFallbackProfile,
    );
    expect(encoded.fields.code).toBe("2034099");
    expect(encoded.qualityReport.needsReview).toBe(false);
    const encodedFrag = encoded.fragments.find((f) => f.field === "code");
    const expectedEncodedStart =
      encodedUrl.indexOf("courseId=") + "courseId=".length;
    expect(encodedFrag).toMatchObject({
      field: "code",
      text: "2034099",
      locator: {
        page: null,
        section: "source_url",
        selector: "query:courseId",
        startOffset: expectedEncodedStart,
        endOffset: expectedEncodedStart + encodedValue.length,
      },
    });
    expect(
      encodedUrl.slice(
        encodedFrag?.locator.startOffset ?? 0,
        encodedFrag?.locator.endOffset ?? 0,
      ),
    ).toBe(encodedValue);
    expect(
      decodeURIComponent(
        encodedUrl.slice(
          encodedFrag?.locator.startOffset ?? 0,
          encodedFrag?.locator.endOffset ?? 0,
        ),
      ),
    ).toBe("2034099");

    // 3. Conflicting duplicate parameter values fail closed and leave code unasserted.
    const conflicting = await extractDocument(
      {
        bytes: bytesWithoutCode,
        contentType: "text/html; charset=utf-8",
        sourceUrl:
          "https://catalogue.university.test/guide?courseId=2034099&courseId=2034011",
      },
      urlFallbackProfile,
    );
    expect(conflicting.fields.code).toBeNull();
    expect(conflicting.qualityReport.needsReview).toBe(true);
    expect(conflicting.qualityReport.missingFields).toContain("code");
    expect(
      conflicting.fragments.find((f) => f.field === "code"),
    ).toBeUndefined();

    const mixedInvalidDuplicate = await extractDocument(
      {
        bytes: bytesWithoutCode,
        contentType: "text/html; charset=utf-8",
        sourceUrl:
          "https://catalogue.university.test/guide?courseId=2034099&courseId=Todas",
      },
      urlFallbackProfile,
    );
    expect(mixedInvalidDuplicate.fields.code).toBeNull();
    expect(mixedInvalidDuplicate.qualityReport.needsReview).toBe(true);

    // 4. Non-matching single parameter value is rejected.
    const invalid = await extractDocument(
      {
        bytes: bytesWithoutCode,
        contentType: "text/html; charset=utf-8",
        sourceUrl:
          "https://catalogue.university.test/guide?courseId=Todas&year=2026-27",
      },
      urlFallbackProfile,
    );
    expect(invalid.fields.code).toBeNull();
    expect(invalid.qualityReport.needsReview).toBe(true);
    expect(invalid.qualityReport.missingFields).toContain("code");

    // 5. Document text keeps priority over sourceUrlParam (even if sourceUrl has conflicting duplicates).
    const htmlWithCode = `<html><body>
      <h1>Distributed Systems Fictitious</h1>
      <p>Code: 2034088</p>
      <p>Credits: 6 ECTS</p>
      <h2>Description</h2>
      <p>Replication, consensus and fault tolerance.</p>
    </body></html>`;
    const docWins = await extractDocument(
      {
        bytes: new TextEncoder().encode(htmlWithCode),
        contentType: "text/html; charset=utf-8",
        sourceUrl:
          "https://catalogue.university.test/guide?courseId=2034099&courseId=2034011",
      },
      urlFallbackProfile,
    );
    expect(docWins.fields.code).toBe("2034088");
    expect(docWins.qualityReport.needsReview).toBe(false);
    expect(
      docWins.fragments.find((f) => f.field === "code")?.locator.section,
    ).not.toBe("source_url");
  });

  it("collapses multi-line single-value fields only when collapseWhitespace is opted in", async () => {
    const html = `<html><body>
      <h1>Line One Fictitious<br>Line Two Fictitious</h1>
      <p>Code: ML-101</p>
      <p>Credits: 6 ECTS</p>
      <h2>Description</h2>
      <p>Syllabus content.</p>
    </body></html>`;
    const bytes = new TextEncoder().encode(html);

    const defaultProfile: ConnectorExtractionProfile = {
      profileId: "fictitious-multiline-default",
      version: "1.0.0",
      format: "html",
      fields: {
        code: [{ labelPattern: /^Code$/i }],
        title: [{ selector: "h1" }],
        credits: [{ labelPattern: /^Credits$/i, defaultCreditSystem: "ECTS" }],
        contents: [{ sectionHeadingPattern: /^Description$/i }],
      },
    };
    const defaultOut = await extractDocument(
      { bytes, contentType: "text/html; charset=utf-8" },
      defaultProfile,
    );
    expect(defaultOut.fields.title).toBe(
      "Line One Fictitious\nLine Two Fictitious",
    );

    const optInProfile: ConnectorExtractionProfile = {
      ...defaultProfile,
      profileId: "fictitious-multiline-opt-in",
      fields: {
        ...defaultProfile.fields,
        title: [{ selector: "h1", collapseWhitespace: true }],
      },
    };
    const optInOut = await extractDocument(
      { bytes, contentType: "text/html; charset=utf-8" },
      optInProfile,
    );
    expect(optInOut.fields.title).toBe(
      "Line One Fictitious Line Two Fictitious",
    );
    expect(optInOut.fragments.find((f) => f.field === "title")?.text).toBe(
      "Line One Fictitious\nLine Two Fictitious",
    );
  });

  it("distinguishes credit spans by section identity, lets labels refine section defaults, and abstains on same-span conflicts", async () => {
    const htmlWithNestedLabel = new TextEncoder().encode(`<html><body>
      <h1>Synthetic Credits Precedence</h1>
      <p>Code: SYN-409</p>
      <h2>Credits and grades</h2>
      <dl><dt>ECTS</dt><dd>6 credits</dd></dl>
      <h2>Description</h2>
      <p>Synthetic syllabus body.</p>
    </body></html>`);

    const makeHtmlProfile = (
      creditsRules: ConnectorExtractionProfile["fields"]["credits"],
    ): ConnectorExtractionProfile => ({
      profileId: "fictitious-credit-evidence-html",
      version: "1.0.0",
      format: "html",
      fields: {
        code: [{ labelPattern: /^Code$/i }],
        title: [{ selector: "h1" }],
        credits: creditsRules,
        contents: [{ sectionHeadingPattern: /^Description$/i }],
      },
    });

    const sectionRule = {
      sectionHeadingPattern: /^Credits and grades$/i,
      creditEvidence: "unit_bound" as const,
      defaultCreditSystem: "CP",
    };
    const ectsLabelRule = {
      labelPattern: /^ECTS$/i,
      creditEvidence: "unit_bound_or_bare_number" as const,
      defaultCreditSystem: "ECTS",
    };

    // Order-independent: section rule before label rule AND label rule before section rule
    // both resolve to ECTS and keep the label's more specific citation selector.
    for (const rules of [
      [sectionRule, ectsLabelRule],
      [ectsLabelRule, sectionRule],
    ]) {
      const res = await extractDocument(
        {
          bytes: htmlWithNestedLabel,
          contentType: "text/html; charset=utf-8",
        },
        makeHtmlProfile(rules),
      );
      expect(res.fields.credits).toEqual({
        value: "6",
        system: "ECTS",
        raw: "6 credits",
      });
      expect(res.qualityReport.needsReview).toBe(false);
      const frag = res.fragments.find((f) => f.field === "credits");
      expect(frag?.text).toBe("6 credits");
      expect(frag?.locator.selector).toContain("dd");
    }

    // Equal-specificity rules disagreeing on the same span must abstain.
    const equalConflictProfile = makeHtmlProfile([
      {
        labelPattern: /^ECTS$/i,
        creditEvidence: "unit_bound_or_bare_number",
        defaultCreditSystem: "CP",
      },
      ectsLabelRule,
    ]);
    const conflictRes = await extractDocument(
      { bytes: htmlWithNestedLabel, contentType: "text/html; charset=utf-8" },
      equalConflictProfile,
    );
    expect(conflictRes.fields.credits).toBeNull();
    expect(conflictRes.fragments.some((f) => f.field === "credits")).toBe(
      false,
    );
    expect(conflictRes.qualityReport.needsReview).toBe(true);
    expect(conflictRes.qualityReport.reasons).toContain(
      "doubtful:credits:conflicting_values",
    );

    // Two distinct sections with identical heading and offsets must abstain.
    const duplicateSectionsHtml = new TextEncoder().encode(`<html><body>
      <h1>Synthetic Duplicate Sections</h1>
      <p>Code: SYN-409</p>
      <h2>Credits and grades</h2>
      <p>6 CP</p>
      <h2>Workload</h2>
      <p>180 hours</p>
      <h2>Credits and grades</h2>
      <p>9 CP</p>
      <h2>Description</h2>
      <p>Synthetic syllabus body.</p>
    </body></html>`);
    const dupRes = await extractDocument(
      { bytes: duplicateSectionsHtml, contentType: "text/html; charset=utf-8" },
      makeHtmlProfile([sectionRule]),
    );
    expect(dupRes.fields.credits).toBeNull();
    expect(dupRes.fragments.some((f) => f.field === "credits")).toBe(false);
    expect(dupRes.qualityReport.needsReview).toBe(true);
    expect(dupRes.qualityReport.reasons).toContain(
      "doubtful:credits:conflicting_values",
    );
  });
});
