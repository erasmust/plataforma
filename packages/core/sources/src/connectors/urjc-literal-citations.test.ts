import { describe, expect, it } from "vitest";
import { extractDocument } from "../extraction/extractor.ts";
import { buildSyntheticPdf } from "../extraction/test-pdf.ts";
import type { ExtractionOutput } from "../extraction/types.ts";
import { urjcExtractionProfile, urjcPdfNormalizer } from "./urjc.ts";

const cover = "GUÍA DOCENTE";
const degree = "GRADO EN TRAZADOS DE PRUEBA";
const title = "Trazado experimental";
const identification = [
  "I.-Identificación de la asignatura",
  "Código: SYN-303",
  "Créditos: 6",
];
const contents = "IV.-Contenidos";
const outcomes = "III.-Resultados de aprendizaje";
const phrase = "Comparar los planos.";
const contact = "buzonficticio@example.invalid";

async function extract(coverLines: string[], ...body: string[][]) {
  const bytes = buildSyntheticPdf({
    pages: [[cover, ...coverLines], identification, ...body],
  });
  const result = await extractDocument({ bytes }, urjcExtractionProfile);
  expect(JSON.stringify(result)).not.toMatch(
    /buzonficticio|example\.invalid|cafebabe|pdfRow|pdfLineBreaks|pdfTitles|pdfTextRanges/iu,
  );
  expect(result.fields.code).toBe("SYN-303");
  expect(result.fields.credits?.value).toBe("6");
  return result;
}

function quote(page: number, section: string, text: string, startOffset = 0) {
  return {
    text,
    locator: {
      page,
      section,
      startOffset,
      endOffset: startOffset + text.length,
    },
  };
}

function expectQuotes(
  result: ExtractionOutput,
  field: "title" | "contents" | "learningOutcomes",
  ...expected: ReturnType<typeof quote>[]
) {
  const fragments = result.fragments.filter((f) => f.field === field);
  expect.soft(fragments).toMatchObject(expected);
  for (const { text, locator } of fragments) {
    const { page, section, startOffset, endOffset } = locator;
    const sources = result.document.sections.filter(
      (s) =>
        s.page === page &&
        s.heading === section &&
        s.text.slice(startOffset, endOffset) === text,
    );
    expect.soft(sources).toHaveLength(1);
  }
}

function expectMissingTitle(result: ExtractionOutput) {
  expect({
    title: result.fields.title,
    citations: result.fragments.filter((f) => f.field === "title"),
    needsReview: result.qualityReport.needsReview,
    reasons: result.qualityReport.reasons,
  }).toEqual({
    title: null,
    citations: [],
    needsReview: true,
    reasons: expect.arrayContaining(["missing:title"]),
  });
}

describe.each(["Asignatura: ", "Denominación: ", ""])(
  "FU-01 · título de portada con prefijo «%s»",
  (prefix) => {
    it("cita solo el valor íntegro aunque se repita en el temario", async () => {
      const result = await extract([prefix + title, degree], [contents, title]);
      expect(result.fields.title).toBe(title);
      expectQuotes(result, "title", quote(1, cover, title, prefix.length));
      expectQuotes(result, "contents", quote(3, contents, title));
      expect(result.qualityReport.needsReview).toBe(false);
    });

    it("conserva el título si el contacto está fuera de sus límites", async () => {
      const result = await extract(
        [prefix + title, degree, contact],
        [contents, phrase],
      );
      expect(result.fields.title).toBe(title);
      expectQuotes(result, "title", quote(1, cover, title, prefix.length));
      expect(result.qualityReport.needsReview).toBe(false);
    });

    it.each([
      ["al principio", `${contact} ${title}`],
      ["en medio", `Trazado ${contact} experimental`],
      ["al final", `${title} ${contact}`],
    ])("descarta el título con un contacto %s", async (_, value) => {
      const result = await extract(
        [prefix + value, degree],
        [contents, phrase],
      );
      expectQuotes(result, "contents", quote(3, contents, phrase));
      expectMissingTitle(result);
    });

    it("una coincidencia literal en el temario no acredita el título recortado", async () => {
      const result = await extract(
        [`${prefix}${title} ${contact}`, degree],
        [contents, title],
      );
      expectQuotes(result, "contents", quote(3, contents, title));
      expectMissingTitle(result);
    });
  },
);

describe("FU-01 · límites del título", () => {
  it("distingue el rótulo final de grado de una continuación en mayúsculas", async () => {
    const short = await extract([title, "GRADO FICTICIO"], [contents, phrase]);
    expect(short.fields.title).toBe(title);
    const lines = ["MEDICIÓN DEL", "GRADO DE COMPLEJIDAD"];
    const full = await extract([...lines, degree], [contents, phrase]);
    expect(full.fields.title).toBe(lines.join(" "));
    expectQuotes(full, "title", quote(1, cover, lines.join("\n")));
  });
  it.each([
    ["Idioma avanzado"],
    ["Tipo de datos"],
    ["Código abierto"],
    ["Créditos bancarios"],
    ["Grado de complejidad"],
    ["Periodo experimental"],
  ])("conserva «%s» tanto al inicio como en una continuación", async (line) => {
    for (const lines of [[line], ["Seminario de", line]]) {
      const result = await extract([...lines, degree], [contents, phrase]);
      expect(result.fields.title).toBe(lines.join(" "));
      expectQuotes(result, "title", quote(1, cover, lines.join("\n")));
      expect(result.qualityReport.needsReview).toBe(false);
    }
  });

  it.each([
    "Asignatura",
    "Denominación:",
    "Nombre de la asignatura:",
    "Título de la asignatura:",
  ])(
    "acota el valor de «%s» entre renglones y respeta su inicio tras sanear otro campo",
    async (label) => {
      const before = "Nota: uno dos";
      const lines = ["Figuras,", "ejes técnico-", "científicos"];
      const result = await extract(
        [`Nota: uno ${contact} dos`, label, ...lines, degree],
        [contents, phrase],
      );
      expect(result.fields.title).toBe("Figuras, ejes técnico-científicos");
      expectQuotes(
        result,
        "title",
        quote(1, cover, lines.join("\n"), before.length + label.length + 2),
      );
      expect(result.qualityReport.needsReview).toBe(false);
    },
  );

  it.each([
    ["Asignatura:", contact, title],
    ["Asignatura:", title, contact],
    ["Denominación", "Trazado", contact, "experimental"],
    ["Asignatura: Nombre y apellidos: Marcadorficticio"],
    ["Denominación: Nombre y apellidos:", "Marcadorficticio", title],
    ["Denominación:", `${contact} ${title}`],
    [`Asignatura: ${title}`, "buzonficticio@", "example.invalid"],
    [`Asignatura: ${title}`, "Nombre y apellidos: Marcadorficticio"],
    ["Trazado", "Nombre y apellidos: Marcadorficticio", "experimental"],
    [
      `Nombre de la asignatura: ${title} https://www.urjc.es/pdi/marcadorficticio`,
    ],
    ["Denominación:"],
  ])(
    "no recupera un valor incompleto ni lo toma del temario (%#)",
    async (...lines) => {
      const result = await extract(
        [...lines, degree],
        [contents, `Asignatura: ${title}`],
      );
      expect(JSON.stringify(result)).not.toMatch(/marcadorficticio/iu);
      expectMissingTitle(result);
    },
  );

  it("usa una segunda declaración íntegra de identificación con su propio intervalo", async () => {
    const value = "Trazado experimental completo";
    const label = "Denominación: ";
    const bytes = buildSyntheticPdf({
      pages: [
        [cover, `Asignatura: ${title} ${contact}`, degree],
        [
          ...identification,
          label + value,
          "Tipo: Obligatoria",
          contents,
          title,
        ],
      ],
    });
    const result = await extractDocument({ bytes }, urjcExtractionProfile);
    expect(result.fields.title).toBe(value);
    expectQuotes(
      result,
      "title",
      quote(
        2,
        "I.-Identificación de la asignatura",
        value,
        identification.slice(1).join("\n").length + 1 + label.length,
      ),
    );
    expect(JSON.stringify(result)).not.toContain(contact);
  });

  it("no elige entre dos declaraciones íntegras que discrepan", async () => {
    const result = await extract(
      [`Asignatura: ${title}`, "Denominación: Otro trazado", degree],
      [contents, phrase],
    );
    expectMissingTitle(result);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:title:conflicting_values",
    );
  });

  it("rechaza dos declaraciones indistinguibles en la misma página", async () => {
    const result = await extract(
      [title, degree, cover, title, degree],
      [contents, phrase],
    );
    expectMissingTitle(result);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:title:unlocatable_evidence",
    );
  });

  it("cita el código en su etiqueta después de retirar un contacto de otra línea", async () => {
    const bytes = buildSyntheticPdf({
      pages: [
        [cover, title, degree],
        [
          "I.-Identificación de la asignatura",
          `Referencia: SYN-303 ${contact} fin`,
          "Código: SYN-303",
          "Créditos: 6",
          contents,
          phrase,
        ],
      ],
    });
    const result = await extractDocument({ bytes }, urjcExtractionProfile);
    expect(result.fragments.filter((f) => f.field === "code")).toMatchObject([
      quote(
        2,
        "I.-Identificación de la asignatura",
        "SYN-303",
        "Referencia: SYN-303 fin\nCódigo: ".length,
      ),
    ]);
    expect(result.qualityReport.needsReview).toBe(false);
  });

  it("ubica la coincidencia del valor después de la etiqueta, aunque haya otra anterior", async () => {
    const before = `Referencia: ${title}`;
    const prefix = "Asignatura: ";
    const result = await extract(
      [before, prefix + title, degree],
      [contents, phrase],
    );
    expect(result.fields.title).toBe(title);
    expectQuotes(
      result,
      "title",
      quote(1, cover, title, before.length + 1 + prefix.length),
    );
    expect(result.qualityReport.needsReview).toBe(false);
  });

  it.each([
    [["Trazado", "experimental"], title],
    [["Ejes,", "planos y", "curvas"], "Ejes, planos y curvas"],
    [["Dibujo técnico-", "científico"], "Dibujo técnico-científico"],
  ] as const)(
    "conserva la puntuación y cita los saltos originales (%#)",
    async (lines, display) => {
      const result = await extract([...lines, degree], [contents, phrase]);
      expect.soft(result.fields.title).toBe(display);
      expectQuotes(result, "title", quote(1, cover, lines.join("\n")));
      expect(result.qualityReport.needsReview).toBe(false);
    },
  );

  it.each([contact, "Fecha firma: 01/01/2026 | Hash: cafebabe"])(
    "no une renglones separados por una línea retirada (%#)",
    async (hidden) => {
      const result = await extract(
        ["Trazado", hidden, "experimental", degree],
        [contents, phrase],
      );
      expectMissingTitle(result);
    },
  );
});

describe.each([
  ["contents", contents, "learningOutcomes", outcomes],
  ["learningOutcomes", outcomes, "contents", contents],
] as const)(
  "FU-01 · citas de %s",
  (field, heading, otherField, otherHeading) => {
    it.each([
      "Nombre y apellidos: Marcadorficticio",
      "Fecha firma: 01/01/2026 | Hash: cafebabe",
      "https://www.urjc.es/pdi/marcadorficticio",
    ])(
      "respeta el corte de una retirada y conserva los dos intervalos (%#)",
      async (hidden) => {
        const tail = "Revisar el trazado.";
        const result = await extract(
          [title, degree],
          [otherHeading, phrase, heading, phrase, hidden, tail],
        );
        expect(JSON.stringify(result)).not.toMatch(/marcadorficticio/iu);
        expectQuotes(
          result,
          field,
          quote(3, heading, phrase),
          quote(3, heading, tail, phrase.length + 1),
        );
        expect(result.qualityReport.needsReview).toBe(false);
      },
    );
    it("cita por separado los tramos alrededor de una URL personal en la misma línea", async () => {
      const result = await extract(
        [title, degree],
        [
          otherHeading,
          phrase,
          heading,
          `${phrase} https://www.urjc.es/pdi/marcadorficticio ${phrase}`,
        ],
      );
      expect(JSON.stringify(result)).not.toMatch(/marcadorficticio/iu);
      expectQuotes(
        result,
        field,
        quote(3, heading, phrase),
        quote(3, heading, phrase, phrase.length + 1),
      );
      expect(result.qualityReport.needsReview).toBe(false);
    });

    it.each([
      ["un renglón", [phrase, contact, phrase], "\n"],
      ["un contacto intercalado", [`${phrase} ${contact} ${phrase}`], " "],
    ] as const)(
      "distingue ambas apariciones al retirar %s",
      async (_, lines, separator) => {
        const result = await extract(
          [title, degree],
          [otherHeading, phrase, heading, ...lines],
        );
        expect(result.fields[field]).toBe(phrase + separator + phrase);
        expectQuotes(
          result,
          field,
          quote(3, heading, phrase),
          quote(3, heading, phrase, phrase.length + separator.length),
        );
        expectQuotes(result, otherField, quote(3, otherHeading, phrase));
        expect(result.qualityReport.needsReview).toBe(false);
      },
    );

    it("distingue citas idénticas en páginas distintas", async () => {
      const result = await extract(
        [title, degree],
        [otherHeading, phrase, heading, phrase],
        [heading, phrase],
      );
      expectQuotes(
        result,
        field,
        quote(3, heading, phrase),
        quote(4, heading, phrase),
      );
      expect(result.qualityReport.needsReview).toBe(false);
    });

    it("distingue literales diferentes en el mismo intervalo de secciones homónimas", async () => {
      const different = "Comparar los puntos.";
      const result = await extract(
        [title, degree],
        [otherHeading, phrase, heading, phrase, heading, different],
      );
      expectQuotes(
        result,
        field,
        quote(3, heading, phrase),
        quote(3, heading, different),
      );
      expect(result.qualityReport.needsReview).toBe(false);
    });

    it.each([false, true])(
      "omite citas indistinguibles y avisa sin perder las demás (con tramo final: %s)",
      async (withTail) => {
        const tail = "Justificar el trazado.";
        const extra = withTail ? [contact, tail] : [];
        const result = await extract(
          [title, degree],
          [otherHeading, phrase, heading, phrase, heading, phrase, ...extra],
        );
        const expected = withTail
          ? [quote(3, heading, tail, phrase.length + 1)]
          : [];
        expectQuotes(result, field, ...expected);
        expect(result.fields[field]).toBe(withTail ? tail : null);
        expectQuotes(result, otherField, quote(3, otherHeading, phrase));
        expect.soft(result.qualityReport.needsReview).toBe(true);
        expect(result.qualityReport.reasons).toContain(
          `doubtful:${field}:unlocatable_evidence`,
        );
      },
    );
  },
);

describe("FU-01 · proyección académica", () => {
  it("evita reintroducir una cita ambigua como fragmento de sección", async () => {
    const bytes = buildSyntheticPdf({
      pages: [
        [cover, title, degree],
        [...identification, contents, phrase, contents, phrase],
      ],
    });
    const result = await extractDocument(
      { bytes },
      { ...urjcExtractionProfile, includeSectionFragments: true },
    );
    expect(result.fragments.some((f) => f.locator.section === contents)).toBe(
      false,
    );
    expect(result.fields.contents).toBeNull();
    expect(result.qualityReport.reasons).toEqual([
      "missing:contents",
      "doubtful:contents:unlocatable_evidence",
    ]);
    expect(result.fragments.map((f) => f.orderIndex)).toEqual(
      result.fragments.map((_, i) => i),
    );
  });

  it("solo la aparición continua puede respaldar una cita de varios renglones", async () => {
    const tail = "Justificar el trazado.";
    const result = await extract(
      [title, degree],
      [contents, phrase, tail, contents, phrase, contact, tail],
    );
    expect(
      result.fragments.filter((f) => f.field === "contents"),
    ).toMatchObject([quote(3, contents, `${phrase}\n${tail}`)]);
    expect(result.qualityReport.reasons).toEqual([
      "doubtful:contents:unlocatable_evidence",
    ]);
  });

  async function project(lines: string[], body: string[]) {
    const input = {
      bytes: buildSyntheticPdf({
        pages: [
          [cover, ...lines, degree],
          [...identification, contents, ...body],
        ],
      }),
      url: "https://example.test/guide",
      contentType: "application/pdf",
    };
    const projection = await urjcPdfNormalizer.normalizeForCapture?.(input);
    expect(projection?.text).toBe(await urjcPdfNormalizer.normalize(input));
    expect(JSON.stringify(projection)).not.toMatch(
      /buzonficticio|example\.invalid|cafebabe|marcadorficticio/iu,
    );
    return projection;
  }

  it("distingue la puntuación y los intervalos citables sin guardar los contactos", async () => {
    const clean = await project(["Trazado", "experimental"], [phrase, phrase]);
    const comma = await project(["Trazado,", "experimental"], [phrase, phrase]);
    const split = await project(
      ["Trazado", "experimental"],
      [phrase, contact, phrase],
    );
    expect(clean?.partial).toBe(false);
    expect(comma?.text).toContain("Trazado,\nexperimental");
    expect(comma?.text).not.toBe(clean?.text);
    expect(split?.text).not.toBe(clean?.text);
  });

  it("marca la cobertura parcial si solo queda una parte del título", async () => {
    const result = await project([`Asignatura: ${title} ${contact}`], [phrase]);
    expect(result?.partial).toBe(true);
    const nested = await project(
      ["Denominación: Nombre y apellidos:", "Marcadorficticio"],
      [phrase],
    );
    expect(nested?.partial).toBe(true);
  });

  it("la huella distingue si dos apartados iguales comparten página", async () => {
    const body = [contents, phrase];
    const normalize = (pages: string[][]) =>
      urjcPdfNormalizer.normalize({
        bytes: buildSyntheticPdf({ pages }),
        contentType: "application/pdf",
        url: "https://example.test/guide",
      });
    const same = await normalize([[...body, ...body]]);
    const separate = await normalize([body, body]);
    expect(same).toContain(phrase);
    expect(separate).toContain(phrase);
    expect(same).not.toBe(separate);
  });
});

it("mantiene el comportamiento de un perfil PDF sin las reglas de FU-01", async () => {
  const bytes = buildSyntheticPdf({
    pages: [["Taller", phrase, "Taller", phrase]],
  });
  const result = await extractDocument(
    { bytes },
    {
      profileId: "synthetic-workshop",
      version: "1.0.0",
      format: "pdf",
      sectionHeadingPatterns: [/^Taller$/],
      fields: { contents: [{ sectionHeadingPattern: /^Taller$/ }] },
      criticalFields: ["contents"],
    },
  );
  const citation = quote(1, "Taller", phrase);
  expect(result.fragments).toMatchObject([citation, citation]);
  expect(result.qualityReport.needsReview).toBe(false);
});
