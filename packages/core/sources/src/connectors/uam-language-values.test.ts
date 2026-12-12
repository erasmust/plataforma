import { parse } from "node-html-parser";
import { expect, it } from "vitest";
import { extractDocument } from "../extraction/extractor.ts";
import { uamExtractionProfile } from "./uam.ts";

async function extractLanguages(...literals: string[]) {
  return extractLanguageSection(`<h3>1.7. Idioma</h3>
    ${literals.map((literal) => `<p>${literal}</p>`).join("")}`);
}

async function extractLanguageSection(languageSection: string) {
  const html = `<!doctype html><html><body><main id="pilles">
    <h2>FICT9 - Asignatura inventada</h2>
    <h3>1.5. Semestre</h3><p>Primer semestre</p>
    <h3>1.6. Número de créditos ECTS</h3><p>6</p>
    ${languageSection}
    <h3>1.13. Contenidos</h3><p>Ejercicios con diagramas inventados.</p>
    <h3>3. Evaluación</h3><p>La prueba ficticia se realizará en español.</p>
  </main></body></html>`;
  const result = await extractDocument(
    {
      bytes: Buffer.from(html),
      contentType: "text/html; charset=UTF-8",
      sourceUrl: "https://fu02.test/guia",
    },
    uamExtractionProfile,
  );
  const { fields, qualityReport, document, fragments } = result;
  expect(
    qualityReport.missingFields.filter((field) => field !== "languages"),
  ).toEqual(["learningOutcomes"]);
  const original = parse(html);
  const citations = fragments
    .filter(({ field }) => field === "languages")
    .map(({ text, locator }) => {
      expect(locator.section).toBe("1.7. Idioma");
      const section = document.sections.find(
        ({ heading }) => heading === locator.section,
      );
      expect(section?.text.slice(locator.startOffset, locator.endOffset)).toBe(
        text,
      );
      const nodes = original.querySelectorAll(locator.selector ?? "missing");
      expect(nodes).toHaveLength(1);
      expect(nodes[0]?.text).toContain(text);
      return text;
    });
  const section = document.sections.find(
    ({ heading }) => heading === "1.7. Idioma",
  );
  return { languages: fields.languages, qualityReport, citations, section };
}

it.each([
  "Neotano si procede",
  "Neotano salvo aviso",
  "Neotano bajo demanda",
  "Neotano previa autorización",
  "Neotano a convenir",
  "Neotano previa confirmación",
  "«Neotano» (previa confirmación)",
  "La docencia se imparte en Catalán a convenir.",
  "Neotano previa solicitud",
  "Neotano a petición",
  "Neotano con autorización",
  "Neotano exclusivamente para la cohorte vespertina",
  "Neotano on request",
  "Neotano (si procede)",
  "Neotano: según disponibilidad",
  "«Neotano» solo previa autorización",
  "«Neotano si procede»",
  "Neotano si se autoriza la redacción en Brumés.",
  "Neotano o Brumés",
  "Neotano y/o Brumés",
])("retains the complete teaching condition in %s", async (literal) => {
  const { languages, citations, qualityReport } =
    await extractLanguages(literal);
  expect(languages).toEqual([]);
  expect(citations).toEqual([literal]);
  expect(qualityReport.needsReview).toBe(true);
  expect(qualityReport.reasons).toEqual([
    "doubtful:languages:conditional_language",
  ]);
});

it.each([
  ['"Neotano"', "Neotano"],
  ["«Neotano».", "Neotano"],
  ["“Neotano”", "Neotano"],
  ["‘Neotano’", "Neotano"],
  ["«Brum’és»", "Brum’és"],
  ["Neotano (neotano).", "Neotano"],
  ["Neotano (variedad regional)", "Neotano (variedad regional)"],
  ["Neotano (variedad insular)", "Neotano (variedad insular)"],
  ["Neotano Antiguo", "Neotano Antiguo"],
])("recognizes %s and keeps its literal", async (literal, value) => {
  const { languages, citations, qualityReport } =
    await extractLanguages(literal);
  expect(languages).toEqual([value]);
  expect(citations).toEqual([literal]);
  expect(qualityReport.doubtfulFields).toEqual([]);
  expect(qualityReport.needsReview).toBe(false);
});

it.each([
  "«Neotano”",
  "«Neotano",
  "«Neotano» figura en la ficha",
  "«No consta»",
  "Neotano (Brumés)",
  "Neotano (por concretar)",
  "Neotano (modalidad especial)",
  "Neotano si",
])(
  "abstains when %s does not identify a discrete value or condition",
  async (literal) => {
    const { languages, citations, qualityReport } =
      await extractLanguages(literal);
    expect(languages).toEqual([]);
    expect(citations).toEqual([literal]);
    expect(qualityReport.doubtfulFields).toContainEqual({
      field: "languages",
      reason: "unstructured_language",
    });
    expect(qualityReport.reasons).not.toContain(
      "doubtful:languages:conditional_language",
    );
  },
);

it("keeps a plain slash list distinct from a disjunction", async () => {
  const literal = "Neotano / Brumés";
  const { languages, citations, qualityReport } =
    await extractLanguages(literal);
  expect(languages).toEqual(["Neotano", "Brumés"]);
  expect(citations).toEqual([literal]);
  expect(qualityReport.doubtfulFields).toEqual([]);
});

it("resolves matching declarations even when their wrappers differ", async () => {
  const literals = ["«Neotano»", "Neotano (Neotano)", "Neotano"];
  const { languages, citations, qualityReport } = await extractLanguages(
    ...literals,
  );
  expect(languages).toEqual(["Neotano"]);
  expect(citations).toEqual(literals);
  expect(qualityReport.doubtfulFields).toEqual([]);
});

it.each([
  [["Castellano (español).", "Español."], ["Castellano"]],
  [["Español.", "Castellano (español)."], ["Español"]],
  [
    ["Brumés / Castellano", "Español y Brumés"],
    ["Brumés", "Castellano"],
  ],
])(
  "preserves the first teaching value and both synonymous citations (%#)",
  async (literals, values) => {
    const { languages, citations, qualityReport } = await extractLanguages(
      ...literals,
    );
    expect(citations).toEqual(literals);
    expect(languages).toEqual(values);
    expect(qualityReport.doubtfulFields).toEqual([]);
    expect(qualityReport.needsReview).toBe(false);
  },
);

it.each([
  ["Castellano (español).", "Español y Brumés"],
  ["Castellano (variedad regional)", "Español"],
])(
  "keeps distinct teaching declarations in conflict (%#)",
  async (...literals) => {
    const { languages, citations, qualityReport } = await extractLanguages(
      ...literals,
    );
    expect(citations).toEqual(literals);
    expect(languages).toEqual([]);
    expect(qualityReport.reasons).toEqual([
      "doubtful:languages:conflicting_values",
    ]);
    expect(qualityReport.needsReview).toBe(true);
  },
);

it("retains conflicting declarations when a quoted value names another language", async () => {
  const literals = ["«Neotano»", "Brumés"];
  const { languages, citations, qualityReport } = await extractLanguages(
    ...literals,
  );
  expect(languages).toEqual([]);
  expect(citations).toEqual(literals);
  expect(qualityReport.reasons).toEqual([
    "doubtful:languages:conflicting_values",
  ]);
});

it("keeps the teaching value with an inline condition on the written work", async () => {
  const { languages, citations, qualityReport } = await extractLanguages(
    "«Neotano». La memoria se redactará en Brumés solo si se autoriza.",
  );
  expect(languages).toEqual(["Neotano"]);
  expect(citations).toEqual(["«Neotano»"]);
  expect(qualityReport.doubtfulFields).toEqual([]);
});

it("cites the writing restriction alone without claiming a teaching condition", async () => {
  const literal = "La memoria solo se redactará en Brumés si se autoriza.";
  const { languages, citations, qualityReport } =
    await extractLanguages(literal);
  expect(languages).toEqual([]);
  expect(citations).toEqual([literal]);
  expect(qualityReport.doubtfulFields).toContainEqual({
    field: "languages",
    reason: "unstructured_language",
  });
  expect(qualityReport.reasons).toEqual([]);
});

it.each([
  "La memoria se redactará en Brumés. Solo se imparte en Brumés si se autoriza el turno.",
  "Bibliografía en Brumés. La docencia dependerá del grupo.",
  "La defensa será en Brumés, pero las clases se imparten en Brumés según el turno.",
  "Materiales en Brumés. Grupo auxiliar en Brumés.",
  "Nivel B2 recomendado. Docencia solo en Brumés para movilidad.",
])(
  "preserves a teaching condition after unrelated notes (%#)",
  async (condition) => {
    const { languages, citations, qualityReport } = await extractLanguages(
      "Neotano",
      condition,
    );
    expect(languages).toEqual([]);
    expect(citations).toEqual(["Neotano", condition]);
    expect(qualityReport.reasons).toContain(
      "doubtful:languages:conditional_language",
    );
    expect(qualityReport.needsReview).toBe(true);
  },
);

it.each([
  "La memoria podrá defenderse en Brumés.",
  "La memoria podrá defenderse en Brumés. Material de apoyo en Brumés.",
  "La lectura complementaria en Brumés exige nivel intermedio.",
])(
  "retains a discrete language when the second block only covers deliverables (%#)",
  async (text) => {
    const { languages, citations, qualityReport } = await extractLanguages(
      "Neotano",
      text,
    );
    expect(languages).toEqual(["Neotano"]);
    expect(citations).toEqual(["Neotano"]);
    expect(qualityReport.needsReview).toBe(false);
  },
);

it.each([
  ["La materia se imparte en español.", "español"],
  ["La docencia se imparte en Inglés", "Inglés"],
  ["Se imparte en castellano.", "castellano"],
  ["Idioma de impartición: inglés", "inglés"],
])(
  "extracts a single language from an explicit teaching statement (%#)",
  async (literal, label) => {
    const { languages, citations, qualityReport } =
      await extractLanguages(literal);
    expect(languages).toEqual([label]);
    // A labelled field already has an exact value span in the original node.
    expect(citations).toEqual([literal.includes(":") ? label : literal]);
    expect(qualityReport.needsReview).toBe(false);
  },
);

it.each([
  "Se imparte en línea.",
  "Se imparte en grupo.",
  "La materia se imparte en español si se solicita.",
  "La materia no se imparte en inglés.",
])(
  "does not turn a delivery mode, condition or negation into a language (%#)",
  async (literal) => {
    const { languages, citations, qualityReport } =
      await extractLanguages(literal);
    expect(languages).toEqual([]);
    expect(citations).toEqual([literal]);
    expect(qualityReport.needsReview).toBe(true);
  },
);

it.each([
  ["Español (castellano).", "Español"],
  ["Castellano (español)", "Castellano"],
  ["Portugués (norma europea)", "Portugués (norma europea)"],
  ["La asignatura se imparte en catalán.", "catalán"],
  ["La docencia se imparte en Catalán", "Catalán"],
])("accepts %s and cites the whole declaration", async (literal, value) => {
  const { languages, citations, qualityReport } =
    await extractLanguages(literal);
  expect(citations).toEqual([literal]);
  expect(languages).toEqual([value]);
  expect(qualityReport.doubtfulFields).toEqual([]);
  expect(qualityReport.needsReview).toBe(false);
});

it.each([
  "Español (francés).",
  "Portugués (norma interna)",
  "La materia no se imparte en catalán.",
])("retains %s for review without inferring a language", async (literal) => {
  const { languages, citations, qualityReport } =
    await extractLanguages(literal);
  expect(citations).toEqual([literal]);
  expect(languages).toEqual([]);
  expect(qualityReport.reasons).toEqual([
    "doubtful:languages:unstructured_language",
  ]);
  expect(qualityReport.needsReview).toBe(true);
});

it("keeps a Catalan teaching statement conditional when it applies to one group", async () => {
  const literal =
    "La asignatura se imparte en catalán solo para el grupo de tarde.";
  const { languages, citations, qualityReport } =
    await extractLanguages(literal);
  expect(citations).toEqual([literal]);
  expect(languages).toEqual([]);
  expect(qualityReport.reasons).toEqual([
    "doubtful:languages:conditional_language",
  ]);
  expect(qualityReport.needsReview).toBe(true);
});

it.each([
  "La memoria es individual y debe quedar por escrito en neotano.",
  "El proyecto es individual y deberá estar escrito en brumés.",
  "Modalidad individual. La memoria deberá quedar escrita en neotano.",
  "El proyecto final será individual; el proyecto se preparará por escrito en esa lengua.",
  "La lectura suplementaria en Brumés requiere nivel intermedio.",
  "Nivel intermedio recomendado. La lectura complementaria está disponible en Brumés.",
  "Lecturas recomendadas en Brumés; conviene un nivel intermedio.",
  "Como material de apoyo se ofrece una lectura en Brumés; se recomienda nivel intermedio.",
])(
  "retains the note in its section without citing it as teaching (%#)",
  async (note) => {
    const literals = ["Neotano.", note];
    const { languages, citations, qualityReport, section } =
      await extractLanguages(...literals);
    expect(section?.lines).toEqual(literals);
    expect(citations).toEqual(["Neotano."]);
    expect(languages).toEqual(["Neotano"]);
    expect(qualityReport.doubtfulFields).toEqual([]);
    expect(qualityReport.needsReview).toBe(false);
  },
);

it.each([
  "Modalidad individual. La memoria deberá quedar escrita en Neotano. Docencia en Brumés con nivel B2.",
  "La memoria deberá quedar escrita en Neotano, pero docencia solo en Brumés.",
  "Material de apoyo en Neotano; la docencia en Brumés exige nivel B2.",
  "Lecturas suplementarias en Neotano; nivel B2 para cursar la asignatura en Brumés.",
  "Nivel intermedio recomendado. Las clases solo en Brumés.",
])(
  "preserves a teaching condition alongside writing or reading (%#)",
  async (condition) => {
    const literals = ["Neotano.", condition];
    const { languages, citations, qualityReport, section } =
      await extractLanguages(...literals);
    expect(section?.lines).toEqual(literals);
    expect(citations).toEqual(literals);
    expect(languages).toEqual([]);
    expect(qualityReport.reasons).toEqual([
      "doubtful:languages:conditional_language",
    ]);
    expect(qualityReport.needsReview).toBe(true);
  },
);

it.each([
  "Modalidad individual. Se redactará en Brumés.",
  "Lectura complementaria en Neotano. La lengua definitiva se comunicará más adelante.",
])("keeps an unattributed clause for review (%#)", async (ambiguous) => {
  const literals = ["Neotano.", ambiguous];
  const { languages, citations, qualityReport, section } =
    await extractLanguages(...literals);
  expect(section?.lines).toEqual(literals);
  expect(citations).toEqual(literals);
  expect(languages).toEqual([]);
  expect(qualityReport.reasons).toEqual([
    "doubtful:languages:unstructured_language",
  ]);
  expect(qualityReport.needsReview).toBe(true);
});

it("keeps the complete teaching statement while leaving the inline writing note in its section", async () => {
  const teaching = "La docencia se imparte en Catalán.";
  const note =
    "La entrega del proyecto es individual y debe prepararse por escrito en Brumés.";
  const literal = `${teaching} ${note}`;
  const { languages, citations, qualityReport, section } =
    await extractLanguages(literal);
  expect(section?.lines).toEqual([literal]);
  expect(citations).toEqual([teaching]);
  expect(languages).toEqual(["Catalán"]);
  expect(qualityReport.doubtfulFields).toEqual([]);
  expect(qualityReport.needsReview).toBe(false);
});

it("keeps a teaching condition in the written-work paragraph for review", async () => {
  const literals = [
    "Neotano.",
    "La memoria es individual y debe quedar por escrito en neotano. La asignatura se imparte en brumés cuando se activa el turno auxiliar.",
  ];
  const { languages, citations, qualityReport } = await extractLanguages(
    ...literals,
  );
  expect(citations).toEqual(literals);
  expect(languages).toEqual([]);
  expect(qualityReport.reasons).toEqual([
    "doubtful:languages:conditional_language",
  ]);
  expect(qualityReport.needsReview).toBe(true);
});

it.each([
  "Los materiales de docencia están disponibles solo en Brumés.",
  "El material para la docencia se facilita únicamente en Brumés.",
])(
  "keeps the language of restricted teaching materials out of the teaching citation (%#)",
  async (note) => {
    const literals = ["Neotano.", note];
    const { languages, citations, qualityReport, section } =
      await extractLanguages(...literals);
    expect(section?.lines).toEqual(literals);
    expect(citations).toEqual(["Neotano."]);
    expect(languages).toEqual(["Neotano"]);
    expect(qualityReport.doubtfulFields).toEqual([]);
    expect(qualityReport.needsReview).toBe(false);
  },
);

it.each([
  "Nivel intermedio orientativo. La lectura complementaria está disponible en Brumés. La docencia solo se ofrece en Brumés con nivel B2.",
  "La memoria se redactará en Brumés. Solo se imparte en Brumés si se autoriza el turno.",
  "Los materiales de docencia están disponibles solo en Brumés. La docencia se imparte en Brumés si se abre otro turno.",
  "Los materiales de docencia están disponibles solo en Brumés, pero las clases se imparten en Brumés si se abre otro turno.",
])(
  "keeps an actual teaching restriction alongside a note (%#)",
  async (condition) => {
    const literals = ["Neotano.", condition];
    const { languages, citations, qualityReport, section } =
      await extractLanguages(...literals);
    expect(section?.lines).toEqual(literals);
    expect(citations).toEqual(literals);
    expect(languages).toEqual([]);
    expect(qualityReport.reasons).toEqual([
      "doubtful:languages:conditional_language",
    ]);
    expect(qualityReport.needsReview).toBe(true);
  },
);

const visitorLevel =
  "Se aconseja a los estudiantes visitantes un dominio de alfano equiparable o mayor al nivel C1.";
const resourceAvailability =
  "Por otra vía, ciertos recursos pueden ser proporcionados en otras lenguas, principalmente en belés.";
const tutorHeading = "Apoyo a trabajo tutelado.";
const projectWriting =
  "“El proyecto será individual y estará escrito en alfano”";
const reportHeading = "Referencia a memoria verificada.";
const resourceFrequency =
  "Además, algunos recursos podrán ser facilitados en otras lenguas, habitualmente en belés.";

function visitorMaterials(note = `${visitorLevel} ${resourceAvailability}`) {
  return `<section><h3>1.7. Idioma</h3><p>Alfano.</p><p>${note}</p></section>`;
}

function tutoredProject(heading = tutorHeading, writing = projectWriting) {
  return `<section><h3>1.7. Idioma</h3><p>Alfano.</p>
    <div><div><div><p><a href="#ficticio">[QM7]</a>${heading} ${writing}</p></div></div></div>
  </section>`;
}

it.each([
  [visitorMaterials(), `${visitorLevel} ${resourceAvailability}`],
  [tutoredProject(), `[QM7]${tutorHeading} ${projectWriting}`],
  [tutoredProject(reportHeading), `[QM7]${reportHeading} ${projectWriting}`],
  [
    visitorMaterials(`${visitorLevel} ${resourceFrequency}`),
    `${visitorLevel} ${resourceFrequency}`,
  ],
])(
  "preserves the teaching citation with a supplementary note (%#)",
  async (markup, note) => {
    const { languages, citations, qualityReport, section } =
      await extractLanguageSection(markup);
    expect(section?.lines).toEqual(["Alfano.", note]);
    expect(citations).toEqual(["Alfano."]);
    expect(languages).toEqual(["Alfano"]);
    expect(qualityReport.doubtfulFields).toEqual([]);
    expect(qualityReport.needsReview).toBe(false);
  },
);

it.each([
  [
    tutoredProject(
      reportHeading,
      "La docencia se imparte en Belés según grupo.",
    ),
    `[QM7]${reportHeading} La docencia se imparte en Belés según grupo.`,
  ],
  [
    visitorMaterials(
      `${resourceFrequency} Solo se imparten las clases en Alfano si se autoriza el turno.`,
    ),
    `${resourceFrequency} Solo se imparten las clases en Alfano si se autoriza el turno.`,
  ],
  [
    visitorMaterials(
      `${visitorLevel} ${resourceAvailability} La docencia solo se ofrece en Belés.`,
    ),
    `${visitorLevel} ${resourceAvailability} La docencia solo se ofrece en Belés.`,
  ],
  [
    visitorMaterials(
      `${visitorLevel} ${resourceAvailability.slice(0, -1)} según grupo.`,
    ),
    `${visitorLevel} ${resourceAvailability.slice(0, -1)} según grupo.`,
  ],
  [
    tutoredProject(
      tutorHeading,
      `${projectWriting}. Solo se imparte en Belés si se autoriza el turno.`,
    ),
    `[QM7]${tutorHeading} ${projectWriting}. Solo se imparte en Belés si se autoriza el turno.`,
  ],
  [
    tutoredProject(
      "Apoyo a trabajo tutelado, solo se imparte en Belés.",
      projectWriting,
    ),
    `[QM7]Apoyo a trabajo tutelado, solo se imparte en Belés. ${projectWriting}`,
  ],
])(
  "keeps conditions beside a supplementary note or its label (%#)",
  async (markup, condition) => {
    const { languages, citations, qualityReport, section } =
      await extractLanguageSection(markup);
    expect(section?.lines).toEqual(["Alfano.", condition]);
    expect(citations).toEqual(["Alfano.", condition]);
    expect(languages).toEqual([]);
    expect(qualityReport.reasons).toEqual([
      "doubtful:languages:conditional_language",
    ]);
    expect(qualityReport.needsReview).toBe(true);
  },
);
