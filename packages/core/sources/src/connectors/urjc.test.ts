import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { extractDocument } from "../extraction/extractor.ts";
import { buildSyntheticPdf } from "../extraction/test-pdf.ts";
import { computeFingerprints, isPartialNormalizer } from "../normalizer.ts";
import { HostRateLimiter } from "../rate-limiter.ts";
import { DEFAULT_USER_AGENT, RobotsCache } from "../robots.ts";
import {
  buildUrjcGuideUrl,
  discoverUrjcGuides,
  parseUrjcGuideStatusesHtml,
  parseUrjcGuideUrl,
  parseUrjcSubjectsXml,
  URJC_CONNECTOR_ID,
  URJC_MIN_INTERVAL_SECONDS,
  URJC_NORMALIZER_VERSION,
  urjcExtractionProfile,
  urjcPdfNormalizer,
} from "./urjc.ts";

describe("English teaching guides (I1-17)", () => {
  it.each([
    [["First name and surname:", "Synthetic Given", "Private Marker"]],
    [
      ["Nombre y apellidos:", "Synthetic Given"],
      ["Private Marker", "Further academic text."],
    ],
    [["IX.-Teaching staff", "I.-Campus details", "Private Marker"]],
    [["IX.-Tutores académicos", "Private Marker", "Other: Private Marker"]],
    [["Nombre y apellidos Private Marker", "Academic prose."]],
    [["Name and surname Private Marker"]],
    [
      [
        "Profesores: Synthetic Given (coordinación).",
        "Synthetic Given; Private Marker",
        "•",
        "Next topic.",
      ],
    ],
    [["Lecturers: Synthetic Given", "Private Marker"]],
    [
      ["First name and surname: Synthetic Given"],
      ["Private Marker", "Further academic text."],
    ],
    [
      ["Nombre y apellidos: Synthetic Given"],
      ["Private Marker", "Further academic text."],
    ],
  ])(
    "excludes name continuations and directory subheadings (%#)",
    async (...pages) => {
      const bytes = buildSyntheticPdf({
        pages: [
          ["IV.-Contents", "Academic text.", ...(pages[0] ?? [])],
          ...pages.slice(1),
        ],
      });
      const result = await extractDocument({ bytes }, urjcExtractionProfile);
      const normalized = await urjcPdfNormalizer.normalize({
        bytes,
        url: "https://example.test/guide",
        contentType: "application/pdf",
      });
      expect(result.fields.contents).toContain("Academic text.");
      expect(JSON.stringify([result, normalized])).not.toMatch(
        /Synthetic Given|Private Marker/,
      );
      if (pages.length === 2)
        expect(result.fields.contents).toContain("Further academic text.");
    },
  );

  it.each(["docentes", "profesores"])(
    "flags a bare %s that may be part of a wrapped academic phrase",
    async (label) => {
      const bytes = buildSyntheticPdf({
        pages: [
          [
            "IV.-Contenidos",
            "Trabajo sobre los objetivos",
            label,
            "Marcador Ficticio.",
            "Tema 2. Actividades.",
            "V.-Dedicación",
          ],
        ],
      });
      const result = await extractDocument({ bytes }, urjcExtractionProfile);
      expect(result.fields.contents).toContain("Tema 2. Actividades.");
      expect(JSON.stringify(result)).not.toContain("Marcador Ficticio");
      expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
      expect(result.qualityReport.needsReview).toBe(true);
    },
  );

  it("flags a possible continuation without copying an uncertain name", async () => {
    const bytes = buildSyntheticPdf({
      pages: [
        ["IV.-Contents", "First name and surname: Synthetic Given"],
        ["Private Marker", "Further academic text."],
      ],
    });
    const result = await extractDocument({ bytes }, urjcExtractionProfile);
    expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
    expect(result.fields.contents).toContain("Further academic text.");
    expect(JSON.stringify(result)).not.toMatch(
      /Synthetic Given|Private Marker/,
    );
  });

  // Fictitious content in the layout the university uses since 2026/27.
  const currentTemplate = (
    syllabus: string[],
    closing: string[] = [],
    activities: string[] = [],
  ) =>
    buildSyntheticPdf({
      pages: [
        [
          "GUÍA DOCENTE",
          "MATERIA FICTICIA",
          "GRADO EN PRUEBAS",
          "CURSO 2026-27",
        ],
        [
          "I.-Identificación de la Asignatura",
          "Período de impartición 1 curso, 1Q semestre",
          "Nº de créditos 6",
          "Idioma en el que se imparte Castellano",
          "III.-Resultados de Aprendizaje",
          "CG01. Resolver problemas ficticios.",
          "IV.-Contenido",
          "IV.A.-Temario de la asignatura",
          ...syllabus,
        ],
        [
          "IV.B.-Actividades formativas",
          ...activities,
          "Tutorías académicas AF7- Tutorías",
          "Clases de teoría AF1- Clase",
          "V.-Tiempo de trabajo del alumnado (30h grado y 25h máster)",
          "Tutorías académicas 18",
          "VI.-Metodología y plan de trabajo",
          "Tutorías académicas Semana 1 a Semana 15",
          "VII.-Método de evaluación",
          "Examen final 60%",
          "VIII.-Recursos y materiales didácticos",
          ...closing,
          "IX.-Profesorado",
          "Nombre y apellidos Persona Reservada",
        ],
      ],
    });

  it("reads every field when training activities follow the syllabus", async () => {
    const syllabus = [
      "Tema 1. Introducción a los grafos.",
      "Tema 2. Caminos y árboles.",
    ];
    const result = await extractDocument(
      {
        bytes: currentTemplate(syllabus),
        sourceUrl: "https://urjc.test/guia?txtAsignatura=99990001",
      },
      urjcExtractionProfile,
    );
    expect(result.fields).toMatchObject({
      code: "99990001",
      title: "MATERIA FICTICIA",
      credits: { value: "6" },
      period: "1 curso, 1Q semestre",
      languages: ["Castellano"],
      contents: ["IV.A.-Temario de la asignatura", ...syllabus].join("\n"),
      learningOutcomes: "CG01. Resolver problemas ficticios.",
    });
    expect(result.qualityReport.missingFields).toEqual([]);
    expect(JSON.stringify(result)).not.toContain("Persona Reservada");
  });

  it("does not lose the guide to a tutoring row in the activities table", async () => {
    const at = (text: string, x: number, y: number) => ({ text, x, y });
    const bytes = buildSyntheticPdf({
      pages: [
        [
          "GUÍA DOCENTE",
          "MATERIA FICTICIA",
          "GRADO EN PRUEBAS",
          "CURSO 2026-27",
        ],
        [
          at("I.-Identificación de la Asignatura", 41, 760),
          at("Nº de créditos", 41, 740),
          at("6", 303, 740),
        ],
        [
          at("IV.-Contenido", 41, 760),
          at("IV.A.-Temario de la asignatura", 41, 740),
          at("Tema 1. Caminos y árboles.", 41, 720),
          at("IV.B.-Actividades formativas", 41, 278),
          at("Tipo", 41, 253),
          at("Descripción", 303, 253),
          at("Tutorías académicas", 41, 177),
          at("AF7- Tutorías", 303, 177),
          at("Trabajos individuales", 41, 94),
          at("A10- Trabajo autónomo de realización de prácticas", 303, 100),
          at("y preparación de pruebas escritas.", 303, 87),
        ],
        [
          at(
            "V.-Tiempo de trabajo del alumnado (30h grado y 25h máster)",
            41,
            753,
          ),
          at("Tutorías académicas", 41, 613),
          at("18", 303, 613),
          at("VII.-Método de evaluación", 41, 400),
          // The standard notice that turned the pending tutor into a lost code.
          at("recogidos en el Código Ético de la Universidad.", 41, 216),
        ],
      ],
    });
    const result = await extractDocument(
      {
        bytes,
        sourceUrl: "https://urjc.test/guia?txtAsignatura=99990001",
      },
      urjcExtractionProfile,
    );
    expect(result.fields).toMatchObject({
      code: "99990001",
      title: "MATERIA FICTICIA",
      credits: { value: "6" },
      contents: "IV.A.-Temario de la asignatura\nTema 1. Caminos y árboles.",
    });
  });

  it("still withholds a tutor named inside the syllabus of that layout", async () => {
    const result = await extractDocument(
      {
        bytes: currentTemplate([
          "Tema 1. Introducción a los grafos.",
          "Tutor: Persona Reservada",
        ]),
      },
      urjcExtractionProfile,
    );
    expect(JSON.stringify(result)).not.toContain("Persona Reservada");
    expect(result.qualityReport.needsReview).toBe(true);
  });

  describe("a possible name in sections that no field reads", () => {
    const read = (...content: Parameters<typeof currentTemplate>) =>
      extractDocument(
        {
          bytes: currentTemplate(...content),
          sourceUrl: "https://urjc.test/guia?txtAsignatura=99990001",
        },
        urjcExtractionProfile,
      );
    const topics = ["Tema 1. Introducción a los grafos."];

    it("does not send the guide to review for rows without a name", async () => {
      const { document, qualityReport } = await read(topics);
      // The sanitized document keeps the doubt for its other uses.
      expect(document.ambiguousNameBoundary).toBe(true);
      expect(qualityReport.reasons).toEqual([]);
      expect(qualityReport.needsReview).toBe(false);
    });

    it("still removes a tutor named there", async () => {
      const result = await read(topics, [
        "Profesora responsable: Persona Reservada",
      ]);
      expect(JSON.stringify(result)).not.toMatch(/Persona|Reservada/);
    });

    // The label comes after the value that the syllabus ends with.
    it.each([
      ["Profesora responsable"],
      ["Tutor"],
      ["Tutorías"],
      ["Nombre y apellidos"],
      ["Tipo Descripción", "Profesora responsable"],
    ])(
      "keeps the review for a label across the boundary: %s",
      async (...rows) => {
        const result = await read([...topics, "Persona Reservada"], [], rows);
        expect(result.qualityReport.reasons).toContain(
          "ambiguous_name_boundary",
        );
      },
    );

    it("keeps the review when a closing heading repeats on the same page", async () => {
      const heading = "IV.B.-Actividades formativas";
      const result = await read([...topics, heading, "Presas", heading]);
      expect(result.fields.contents).not.toContain("Presas");
      expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
    });

    it("keeps the review for a label right after an unnamed row", async () => {
      const result = await read(
        [...topics, "Persona Reservada"],
        [],
        ["Otras actividades Tutorías", "Profesora responsable"],
      );
      expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
    });

    it.each([
      ["the heading", ["IV.B.-Actividades formativas"], []],
      ["one row", ["IV.B.-Actividades formativas", "Tipo Descripción"], []],
      [
        "a repeated heading",
        ["IV.B.-Actividades formativas"],
        ["IV.B.-Actividades formativas"],
      ],
      [
        "an empty section",
        ["IV.B.-Actividades formativas"],
        ["V.-Tiempo de trabajo del alumnado"],
      ],
    ])(
      "keeps the review when the label follows %s on the next page",
      async (_, end, opening) => {
        const closing = [
          "V.-Tiempo de trabajo del alumnado",
          "VI.-Metodología y plan de trabajo",
          "VII.-Método de evaluación",
          "VIII.-Recursos y materiales didácticos",
        ].filter((heading) => !opening.includes(heading));
        const guide = (label: string) =>
          extractDocument(
            {
              bytes: buildSyntheticPdf({
                pages: [
                  ["GUÍA DOCENTE", "MATERIA FICTICIA", "CURSO 2026-27"],
                  [
                    "I.-Identificación de la Asignatura",
                    "Nº de créditos 6",
                    "IV.-Contenido",
                    ...topics,
                    "Persona Reservada",
                    ...end,
                  ],
                  [
                    ...opening,
                    label,
                    "Clases de teoría AF1- Clase",
                    ...closing,
                  ],
                ],
              }),
              sourceUrl: "https://urjc.test/guia?txtAsignatura=99990001",
            },
            urjcExtractionProfile,
          );
        const { qualityReport } = await guide("Profesora responsable");
        expect(qualityReport.reasons).toContain("ambiguous_name_boundary");
        const unnamed = await guide("Tutorías académicas AF7- Tutorías");
        expect(unnamed.qualityReport.reasons).not.toContain(
          "ambiguous_name_boundary",
        );
      },
    );

    it.each([
      ["V.- Recursos hídricos"],
      ["VI.-Metodología de la investigación"],
      ["V.-Tiempo de trabajo y salario"],
      ["VII.-Método de evaluación"],
    ])(
      "keeps the review when the topic %s cuts the syllabus",
      async (topic) => {
        const result = await read([...topics, topic, "Presas"]);
        expect(result.fields.contents).not.toContain("Presas");
        expect(result.qualityReport.reasons).toContain(
          "ambiguous_name_boundary",
        );
      },
    );

    it.each([
      ["in the syllabus", [...topics, "Tutor: Persona Reservada"], []],
      ["split at the end", [...topics, "Tutor: Persona", "Reservada"], []],
      ["pending at the end", [...topics, "Profesora responsable"], []],
      [
        "before a section that is read",
        topics,
        ["IV.-Contenido", "Tema 2. Caminos."],
      ],
      [
        "before an unknown section",
        topics,
        ["II.-Presentación", "Texto ficticio."],
      ],
    ])("keeps the review for a doubt %s", async (_, syllabus, closing) => {
      const result = await read(syllabus, closing);
      expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
      expect(JSON.stringify(result)).not.toMatch(/Persona|Reservada/);
    });
  });

  it("distinguishes credits in prose from teaching-guide declarations", async () => {
    const bytes = buildSyntheticPdf({
      pages: [
        [
          "I.-Identificación de la asignatura",
          "Nº de créditos 6",
          "II.-Presentación",
          "Créditos ECTS por la participación en actividades.",
          "V.-Volumen de trabajo",
          "Créditos de la asignatura 6,0",
        ],
      ],
    });
    const result = await extractDocument({ bytes }, urjcExtractionProfile);
    expect(result.fields.credits?.value).toBe("6");
    expect(
      result.fragments.filter((f) => f.field === "credits").map((f) => f.text),
    ).toEqual(["6", "6,0"]);
  });

  it.each(["9", "4 - 9", "6 plus 4"])(
    "quotes conflicting credit declarations and abstains (%s)",
    async (other) => {
      const bytes = buildSyntheticPdf({
        pages: [["Nº of credits: 6", `Nº de créditos ${other}`]],
      });
      const result = await extractDocument({ bytes }, urjcExtractionProfile);
      expect(result.fields.credits).toBeNull();
      expect(result.qualityReport.needsReview).toBe(true);
      expect(
        result.fragments
          .filter((f) => f.field === "credits")
          .map((f) => f.text),
      ).toEqual(["6", other]);
    },
  );

  it.each([
    ["Nºde créditos: 4,35", "4.35"],
    ["Credits: 4.35", "4.35"],
    ["Créditos: 6 ECTS (150 horas)", "6"],
    ["Créditos: 6 ECTS.", "6"],
    ["Nº de créditos 6", "6"],
  ])("preserves exact declarations (%s)", async (line, value) => {
    const bytes = buildSyntheticPdf({ pages: [[line]] });
    const result = await extractDocument({ bytes }, urjcExtractionProfile);
    expect(result.fields.credits?.value).toBe(value);
  });

  it("keeps an academic topic about identification and a wrapped mention of teaching staff", async () => {
    const bytes = buildSyntheticPdf({
      pages: [
        [
          "IV.-Contents",
          "I.- Identification of variables",
          "First topic.",
          "II.- Staff Scheduling",
          "profesorado",
          "Private Marker",
          "Second topic.",
          "V.-Student workload",
          "Hours.",
        ],
      ],
    });
    const result = await extractDocument({ bytes }, urjcExtractionProfile);
    expect(result.fields.contents).toContain("First topic.");
    expect(result.fields.contents).toContain("II.- Staff Scheduling");
    expect(result.fields.contents).toContain("Second topic.");
    expect(JSON.stringify(result)).not.toContain("Marker");
    expect(result.fields.contents).not.toContain("Hours.");
  });

  it("anchors repeated credit values to their respective lines", async () => {
    const lines = ["Nº of credits: 6", "Nº de créditos: 6"];
    const bytes = buildSyntheticPdf({ pages: [lines] });
    const result = await extractDocument({ bytes }, urjcExtractionProfile);
    const text = lines.join("\n");
    expect(
      result.fragments
        .filter((f) => f.field === "credits")
        .map((f) => f.locator.startOffset),
    ).toEqual([text.indexOf("6"), text.lastIndexOf("6")]);
  });

  it.each([
    "VII.-Profesorado",
    "VIII.-Teaching staff",
    "Faculty members",
    "Faculty directory",
    "Profesorado",
    "Equipo docente",
    "IX. Teaching staff",
    "IX. Profesorado",
    "IX – Faculty",
    "IX Faculty",
    "Teaching staff",
    "Professors",
  ])(
    "removes the directory headed %s including its continuation but keeps academic prose",
    async (label) => {
      const bytes = buildSyntheticPdf({
        pages: [
          [
            "IV.-Contents",
            "Teachers use reference materials.",
            "Lecturers review the assignment.",
            "First name and surname: Synthetic Name Marker",
            label,
            "Directory Marker",
          ],
          ["Continued Marker"],
        ],
      });
      const result = await extractDocument({ bytes }, urjcExtractionProfile);
      const normalized = await urjcPdfNormalizer.normalize({
        bytes,
        url: "https://example.test/guide",
        contentType: "application/pdf",
      });
      expect(result.fields.contents).toBe(
        "Teachers use reference materials.\nLecturers review the assignment.",
      );
      expect(normalized).toContain("Lecturers review the assignment.");
      expect(JSON.stringify([result, normalized])).not.toContain("Marker");
    },
  );

  it.each([
    "Nº of credits 4-6",
    "Nº of credits 4 - 6 ECTS",
    "Nº of credits: 4 to 6",
    "Nº de créditos 4 a 6",
  ])(
    "never publishes the endpoint of %s as the exact credits",
    async (line) => {
      const bytes = buildSyntheticPdf({
        pages: [["I.-Subject Identification", line]],
      });
      const result = await extractDocument({ bytes }, urjcExtractionProfile);
      expect(result.fields.credits).toBeNull();
      expect(result.qualityReport.reasons).toContain(
        "doubtful:credits:credit_range",
      );
    },
  );

  it.each([
    "Nº of credits -6",
    "Nº of credits 6 plus 4",
    "Nº of credits: about 4",
    "Nº of credits 6/9",
    "Nº of credits 4.5 hr",
  ])("does not infer an exact credit value from %s", async (line) => {
    const bytes = buildSyntheticPdf({
      pages: [["I.-Subject Identification", line]],
    });
    const result = await extractDocument({ bytes }, urjcExtractionProfile);
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
  });

  it("keeps Spanish numbered topics and a line ending in a staff reference before V", async () => {
    const bytes = buildSyntheticPdf({
      pages: [
        [
          "IV.-Contenidos",
          "I.-Tema inicial",
          "II.-Otro tema",
          "III.-Tema final",
          "Material facilitado por el",
          "profesorado.",
          "Trabajo individual.",
          "V.-Dedicación",
          "Horas.",
          "VII.-Profesorado",
          "Private Marker",
        ],
      ],
    });
    const result = await extractDocument({ bytes }, urjcExtractionProfile);
    expect(result.fields.contents).toContain("I.-Tema inicial");
    expect(result.fields.contents).toContain("III.-Tema final");
    expect(result.fields.contents).toContain("profesorado.");
    expect(result.fields.contents).toContain("Trabajo individual.");
    expect(result.fields.contents).not.toContain("Horas.");
    expect(JSON.stringify(result)).not.toContain("Marker");
  });

  it.each(["Profesorado.", "Profesorado", "Equipo docente."])(
    "keeps the directory %s private even before V",
    async (label) => {
      const bytes = buildSyntheticPdf({
        pages: [
          [
            "IV.-Contenidos",
            "Primer tema.",
            label,
            "D. Marcador Ficticio. Área de ejemplo.",
            "Dra. Persona Ficticia. Profesora asociada.",
            "V.-Dedicación",
            "Horas.",
          ],
        ],
      });
      const result = await extractDocument({ bytes }, urjcExtractionProfile);
      const normalized = await urjcPdfNormalizer.normalize({
        bytes,
        url: "https://example.test/guide",
        contentType: "application/pdf",
      });
      expect(result.fields.contents).toBe("Primer tema.");
      expect(JSON.stringify([result, normalized])).not.toMatch(/Fictici[oa]/);
      expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
    },
  );

  it.each([
    "II.- Faculty members",
    "II.- Faculty directory",
    "II.- Faculty contacts",
    "II.- Faculty information",
    "II.- Faculty members and roles",
    "II.- Faculty governance: teaching staff",
  ])("does not treat %s as an academic topic", async (label) => {
    const bytes = buildSyntheticPdf({
      pages: [
        [
          "IV.-Contents",
          "First topic.",
          label,
          "Private Marker",
          "V.-Student workload",
          "Hours.",
        ],
      ],
    });
    const result = await extractDocument({ bytes }, urjcExtractionProfile);
    const normalized = await urjcPdfNormalizer.normalize({
      bytes,
      url: "https://example.test/guide",
      contentType: "application/pdf",
    });
    expect(result.fields.contents).toBe("First topic.");
    expect(JSON.stringify([result, normalized])).not.toContain("Marker");
    expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
  });

  it("keeps a numbered academic topic about faculty governance", async () => {
    const bytes = buildSyntheticPdf({
      pages: [
        [
          "IV.-Contents",
          "First topic.",
          "II.- Faculty governance",
          "Theory of organizations.",
          "V.-Student workload",
          "Hours.",
        ],
      ],
    });
    const result = await extractDocument({ bytes }, urjcExtractionProfile);
    expect(result.fields.contents).toBe(
      "First topic.\nII.- Faculty governance\nTheory of organizations.",
    );
    expect(
      result.fragments.some((f) => f.text.includes("Theory of organizations.")),
    ).toBe(true);
  });

  it("strips a signature without an issuer number before forming a fragment", async () => {
    const bytes = buildSyntheticPdf({
      pages: [
        [
          "IV.-Contents",
          "Syllabus.",
          "UNIVERSIDAD REY JUAN CARLOS Fecha firma: 12/12/2026 10:34 | Hash: aabbccdd.",
          "More text.",
        ],
      ],
    });
    const result = await extractDocument({ bytes }, urjcExtractionProfile);
    expect(result.fields.contents).toBe("Syllabus.\nMore text.");
    expect(JSON.stringify(result)).not.toContain("aabbccdd");
  });

  it("keeps numbered topics inside IV and their page anchors until the next section", async () => {
    const bytes = buildSyntheticPdf({
      pages: [
        [
          "IV.-Contents",
          "Syllabus",
          "I.- Introducción",
          "Conjuntos.",
          "II.- Juegos y contenidos",
          "Particiones.",
        ],
        ["Operaciones.", "V.-Student workload", "Hours."],
      ],
    });
    const result = await extractDocument({ bytes }, urjcExtractionProfile);
    expect(result.fields.contents).toContain("Conjuntos.");
    expect(result.fields.contents).toContain("Particiones.");
    expect(result.fields.contents).not.toContain("Hours.");
    expect(
      result.fragments
        .filter((f) => f.field === "contents")
        .map((f) => f.locator.page),
    ).toEqual([1, 2]);
  });

  it.each([
    ["Castellano", "español", ["Castellano"]],
    ["Castellano", "Spanish.", ["Castellano"]],
    ["English and French", "French / English", ["English", "French"]],
  ] as const)(
    "keeps the first literal list for matching declarations %s and %s",
    async (first, second, expected) => {
      const bytes = buildSyntheticPdf({
        pages: [
          [
            "I.-Subject Identification",
            `Idioma: ${first}`,
            `Language in which the subject is taught: ${second}`,
          ],
        ],
      });
      const result = await extractDocument({ bytes }, urjcExtractionProfile);
      expect(result.fields.languages).toEqual(expected);
      expect(
        result.fragments
          .filter((f) => f.field === "languages")
          .map((f) => f.text),
      ).toEqual([first, second]);
    },
  );

  it.each([
    "Language in which the subject is taught: Spanish.",
    "Idioma en el que se imparte Castellano",
    "Idioma: Castellano",
  ])(
    "quotes both conflicting declarations and requires review for %s",
    async (second) => {
      const bytes = buildSyntheticPdf({
        pages: [
          [
            "I.-Subject Identification",
            "Language in wich the subject is taught English",
          ],
          ["II.-Introduction", second],
        ],
      });
      const output = await extractDocument({ bytes }, urjcExtractionProfile);
      expect(output.fields.languages).toEqual([]);
      expect(output.qualityReport.reasons).toContain(
        "doubtful:languages:conflicting_values",
      );
      const quotes = output.fragments.filter((f) => f.field === "languages");
      expect(quotes.map((q) => [q.locator.page, q.text])).toEqual([
        [1, "English"],
        [2, second.endsWith("Castellano") ? "Castellano" : "Spanish."],
      ]);
    },
  );

  it("retains a repeated declaration and a single explicit list", async () => {
    const bytes = buildSyntheticPdf({
      pages: [
        [
          "I.-Subject Identification",
          "Language in wich the subject is taught English and French",
        ],
        [
          "II.-Introduction",
          "Language in which the subject is taught: english and french",
        ],
      ],
    });
    const output = await extractDocument({ bytes }, urjcExtractionProfile);
    expect(output.fields.languages).toEqual(["English", "French"]);
    expect(
      output.fragments.filter((f) => f.field === "languages"),
    ).toHaveLength(2);
  });

  it.each(["which", "wich"])(
    "extracts an English cover, exact credits and quoted language (%s) and discards staff pages",
    async (word) => {
      const bytes = buildSyntheticPdf({
        pages: [
          [
            "TEACHING GUIDE",
            "FICTITIOUS SOFTWARE",
            "QUALITY",
            "GRADO EN ESTUDIOS FICTICIOS",
            "ACADEMIC YEAR 2026-27",
            "I.-Subject Identification",
            "Teaching period 2 course, 1Q semester",
            "Nº of credits 4.5",
            `Language in ${word} the subject is taught English`,
            "III.-Learning outcomes",
            "Justify a test design.",
            "IV.-Contents",
            "IV.A.-Syllabus",
            "Reliability metrics.",
            "IX.-Professors",
            "Synthetic Staff Marker",
            "staff@example.test",
          ],
          ["Another Staff Marker"],
        ],
      });
      const input = {
        bytes,
        sourceUrl: "https://example.test/pdfGuia.jsp?txtAsignatura=999001",
      };
      const output = await extractDocument(input, urjcExtractionProfile);
      expect(output.fields).toMatchObject({
        code: "999001",
        title: "FICTITIOUS SOFTWARE QUALITY",
        credits: { value: "4.5", system: "ECTS" },
        period: "2 course, 1Q semester",
        languages: ["English"],
        learningOutcomes: "Justify a test design.",
      });
      expect(output.fields.contents).toContain("Reliability metrics.");
      for (const field of [
        "title",
        "credits",
        "period",
        "languages",
        "contents",
        "learningOutcomes",
      ]) {
        expect(
          output.fragments.some(
            (f) => f.field === field && f.locator.page === 1,
          ),
        ).toBe(true);
      }
      const normalized = await urjcPdfNormalizer.normalize({
        ...input,
        url: input.sourceUrl,
        contentType: "application/pdf",
      });
      expect(normalized).toContain("Reliability metrics.");
      expect(JSON.stringify([output, normalized])).not.toMatch(
        /Staff Marker|staff@example\.test/i,
      );
    },
  );

  it("does not infer teaching language from the English cover or the degree name", async () => {
    const bytes = buildSyntheticPdf({
      pages: [
        [
          "TEACHING GUIDE",
          "FICTITIOUS COURSE",
          "GRADO EN ESTUDIOS (ENGLISH)",
          "I.-Subject Identification",
          "Nº of credits 6",
          "III.-Learning outcomes",
          "Example.",
          "IV.-Contents",
          "Topic.",
          "IX.-Teaching staff",
          "Staff Marker",
        ],
      ],
    });
    const output = await extractDocument({ bytes }, urjcExtractionProfile);
    expect(output.fields.languages).toEqual([]);
    expect(JSON.stringify(output)).not.toContain("Staff Marker");
  });
});

function buildFictitiousUrjcPdf(signatureTimestamp: string, hash: string) {
  return buildSyntheticPdf({
    author: "Prof. Metadato Ficticio URJC",
    title: "Guía Docente Ficticia URJC",
    pages: [
      [
        "Guía Docente - Curso 2026-27",
        "Fecha de publicación: 01-07-2026",
        "I.-Identificación de la Asignatura",
        "Código: 2034030",
        "Nombre de la asignatura: Calidad del Software Ficticia",
        "Tipo: Obligatoria",
        "Período de impartición: 3 curso, 2Q semestre",
        "Nº de créditos: 6",
        "Idioma en el que se imparte: Castellano",
        "II.-Presentación",
        "Asignatura ficticia sobre aseguramiento de calidad y pruebas.",
        "II.B-Presentación en inglés",
        "Fictitious course on software quality assurance and testing.",
        `Fecha firma: ${signatureTimestamp} | Hash: ${hash}`,
        "Página 1 de 3",
      ],
      [
        "III.-Resultados de Aprendizaje",
        "RA1: Aplicar técnicas de verificación, validación y pruebas automatizadas.",
        "RA2: Evaluar métricas de mantenibilidad y fiabilidad del software.",
        "IV.-Contenido",
        "Tema 1: Fundamentos de calidad y modelos de proceso.",
        "Tema 2: Pruebas unitarias, de integración y análisis estático.",
        "Consultas técnicas en contacto.ficticio@urjc.test o +34 91 555 44 33.",
        `Fecha firma: ${signatureTimestamp} | Hash: ${hash}`,
        "Página 2 de 3",
      ],
      [
        "IX.-Profesorado",
        "Nombre y apellidos: Dra. Docente Ficticia Uno",
        "Correo electrónico: docente.uno@urjc.test",
        "Departamento: Ciencias de la Computación Ficticio",
        "Campus: Móstoles",
        "Perfil: https://gestion2.urjc.es/pdi/ver/docente-ficticia-uno",
        "Teléfono: +34 91 555 00 99",
        "Responsable de la asignatura: Sí",
        "Evaluaciones Docentia: Excelente",
        `Fecha firma: ${signatureTimestamp} | Hash: ${hash}`,
        "Página 3 de 3",
      ],
    ],
  });
}

describe("URJC PDF connector parsers, normalizer and extraction profile (I1-09, FU-01)", () => {
  const extractSyntheticGuide = ([firstPage, ...otherPages]: [
    string[],
    ...string[][],
  ]) =>
    extractDocument(
      {
        bytes: buildSyntheticPdf({
          pages: [
            [
              "GUÍA DOCENTE",
              "VERIFICACIÓN FICTICIA",
              "GRADO FICTICIO",
              "I.-Identificación de la asignatura",
              "Código: 99000001",
              "Créditos: 6 ECTS",
              ...firstPage,
            ],
            ...otherPages,
          ],
        }),
      },
      urjcExtractionProfile,
    );

  it.each([
    {
      tutorValue: "MARCADOR DOCENTE FICTICIO",
      needsReview: true,
      partial: true,
      reasons: ["ambiguous_name_boundary"],
    },
    {
      tutorValue: "Nombre:MARCADOR DOCENTE FICTICIO",
      needsReview: false,
      partial: false,
      reasons: [],
    },
  ])(
    "removes a tutor value across pages and retains the following topic ($tutorValue)",
    async ({ tutorValue, needsReview, partial, reasons }) => {
      const bytes = buildSyntheticPdf({
        pages: [
          [
            "GUÍA DOCENTE",
            "VERIFICACIÓN FICTICIA",
            "GRADO FICTICIO",
            "I.-Identificación de la asignatura",
            "Código: 99000001",
            "Créditos: 6 ECTS",
            "IV.-Contenidos",
            "Tema anterior.",
            "Tutor:",
            "Página 1 de 2",
          ],
          [tutorValue, "Tema siguiente."],
        ],
      });
      const output = await extractDocument({ bytes }, urjcExtractionProfile);
      const fingerprints = await computeFingerprints(
        {
          bytes,
          url: "https://example.invalid/guide",
          contentType: "application/pdf",
        },
        urjcPdfNormalizer,
      );

      expect(JSON.stringify(output)).not.toContain("MARCADOR DOCENTE FICTICIO");
      expect(output.fields.contents).toBe("Tema anterior.\n\nTema siguiente.");
      expect(
        output.fragments.find((fragment) => fragment.text === "Tema siguiente.")
          ?.locator.page,
      ).toBe(2);
      expect(output.pii.breakdown.inlineZones).toBe(1);
      expect(output.qualityReport.needsReview).toBe(needsReview);
      expect(output.qualityReport.reasons).toEqual(reasons);
      expect(isPartialNormalizer(fingerprints.normalizerVersion)).toBe(partial);
    },
  );

  it("keeps the first academic line below a new heading after a tutor label", async () => {
    const output = await extractSyntheticGuide([
      ["Tutorías:"],
      ["IV.-Contenidos", "Tema siguiente."],
    ]);

    expect(output.fields.contents).toBe("Tema siguiente.");
  });

  it("retains a conditional language citation and abstains from asserting languages", async () => {
    const output = await extractSyntheticGuide([
      ["Idioma: Inglés si procede", "IV.-Contenidos", "Tema ficticio."],
    ]);

    expect(output.fields.languages).toEqual([]);
    expect(output.qualityReport.reasons).toContain(
      "doubtful:languages:conditional_language",
    );
    expect(output.qualityReport.needsReview).toBe(true);
    expect(output.fragments).toContainEqual(
      expect.objectContaining({
        field: "languages",
        text: "Inglés si procede",
      }),
    );
  });

  it("treats a standalone No procede as missing content", async () => {
    const output = await extractSyntheticGuide([
      [
        "Idioma: Español",
        "IV.-Contenidos",
        "No procede.",
        "V.-Orientación",
        "Orientación ficticia.",
      ],
    ]);

    expect(output.fields.contents).toBeNull();
    expect(output.fragments.some(({ field }) => field === "contents")).toBe(
      false,
    );
    expect(output.qualityReport.reasons).toContain(
      "doubtful:contents:placeholder",
    );
    expect(output.qualityReport.needsReview).toBe(true);
  });

  it("retains unconditional languages and academic prose containing No procede", async () => {
    const output = await extractSyntheticGuide([
      [
        "Idioma: Español y Francés",
        "IV.-Contenidos",
        "Tema ficticio: cuándo no procede un cálculo.",
      ],
    ]);

    expect(output.fields.languages).toEqual(["Español", "Francés"]);
    expect(output.fields.contents).toBe(
      "Tema ficticio: cuándo no procede un cálculo.",
    );
    expect(output.qualityReport.needsReview).toBe(false);
  });

  it("parses URJC subject XML and mostrarGuias status HTML cleanly", () => {
    const xml = `<?xml version="1.0" encoding="ISO-8859-1"?>
      <asignaturas>
        <asignatura cod='Todas'>Todas</asignatura>
        <asignatura cod='2034030'>CALIDAD DEL SOFTWARE &amp; PRUEBAS</asignatura>
        <asignatura cod="2034031">ARQUITECTURA DEL SOFTWARE</asignatura>
        <asignatura cod='2034030'>DUPLICADA</asignatura>
      </asignaturas>`;

    expect(parseUrjcSubjectsXml(xml)).toEqual([
      { code: "2034030", title: "CALIDAD DEL SOFTWARE & PRUEBAS" },
      { code: "2034031", title: "ARQUITECTURA DEL SOFTWARE" },
    ]);

    const statusHtml = `<html><body>
      <table>
        <thead><tr><th>Código</th><th>Asignatura</th><th>Estado</th></tr></thead>
        <tbody>
          <tr>
            <td>2034030<input type="hidden" name="txtAsignatura" value="2034030" /></td>
            <td>CALIDAD DEL SOFTWARE &amp; PRUEBAS</td>
            <td>Finalizada</td>
          </tr>
          <tr>
            <td>2034031</td>
            <td>ARQUITECTURA DEL SOFTWARE</td>
            <td>Pendiente</td>
          </tr>
        </tbody>
      </table>
    </body></html>`;

    expect(parseUrjcGuideStatusesHtml(statusHtml)).toEqual([
      {
        code: "2034030",
        title: "CALIDAD DEL SOFTWARE & PRUEBAS",
        status: "Finalizada",
        finalized: true,
      },
      {
        code: "2034031",
        title: "ARQUITECTURA DEL SOFTWARE",
        status: "Pendiente",
        finalized: false,
      },
    ]);
  });

  it("builds and parses canonical URJC guide URLs", () => {
    const url = buildUrjcGuideUrl({
      baseUrl: "https://servicios.urjc.es/guiasdocentes/",
      academicYear: "2026-27",
      planCode: "2034",
      subjectCode: "2034030",
    });

    expect(url).toBe(
      "https://servicios.urjc.es/guiasdocentes/pdfGuia.jsp?txtAsignatura=2034030&txtCursoAcademico=2026-27&txtTitulacion=2034",
    );
    expect(parseUrjcGuideUrl(url)).toEqual({
      endpointUrl: "https://servicios.urjc.es/guiasdocentes/pdfGuia.jsp",
      directoryUrl: "https://servicios.urjc.es/guiasdocentes/",
      academicYear: "2026-27",
      planCode: "2034",
      subjectCode: "2034030",
    });
  });

  it("produces identical normalizedTextSha256 for two URJC PDFs differing only in signing footer (AR-13)", async () => {
    const pdf1 = buildFictitiousUrjcPdf(
      "01-12-2026 10:00:01",
      "aaaaaaaaaaaaaaaa1111111111111111",
    );
    const pdf2 = buildFictitiousUrjcPdf(
      "01-12-2026 10:05:42",
      "bbbbbbbbbbbbbbbb2222222222222222",
    );

    const fp1 = await computeFingerprints(
      {
        bytes: pdf1,
        contentType: "application/pdf",
        url: "https://servicios.urjc.es/guiasdocentes/pdfGuia.jsp",
      },
      urjcPdfNormalizer,
    );
    const fp2 = await computeFingerprints(
      {
        bytes: pdf2,
        contentType: "application/pdf",
        url: "https://servicios.urjc.es/guiasdocentes/pdfGuia.jsp",
      },
      urjcPdfNormalizer,
    );

    expect(fp1.fileSha256).not.toBe(fp2.fileSha256);
    expect(fp1.normalizedTextSha256).toBe(fp2.normalizedTextSha256);
    expect(fp1.normalizerVersion).toBe(URJC_NORMALIZER_VERSION);
    expect(fp2.normalizerVersion).toBe(URJC_NORMALIZER_VERSION);

    // Falls back safely to raw-bytes when input is not a valid PDF.
    const invalidBytes = new TextEncoder().encode("not a pdf");
    const invalidFp = await computeFingerprints(
      {
        bytes: invalidBytes,
        contentType: "application/pdf",
        url: "https://servicios.urjc.es/guiasdocentes/pdfGuia.jsp",
      },
      urjcPdfNormalizer,
    );
    expect(invalidFp.normalizedTextSha256).toBe(invalidFp.fileSha256);
  });

  it("extracts exact URJC fields and removes IX.-Profesorado and all PII completely (FU-01)", async () => {
    const pdf = buildFictitiousUrjcPdf(
      "01-12-2026 11:00:00",
      "cccccccccccccccc3333333333333333",
    );

    const output = await extractDocument(
      { bytes: pdf, contentType: "application/pdf" },
      urjcExtractionProfile,
    );

    expect(output.profileId).toBe(URJC_CONNECTOR_ID);
    expect(output.fields.code).toBe("2034030");
    expect(output.fields.title).toBe("Calidad del Software Ficticia");
    expect(output.fields.credits).toEqual({
      value: "6",
      system: "ECTS",
      raw: "6",
    });
    expect(output.fields.period).toBe("3 curso, 2Q semestre");
    expect(output.fields.languages).toEqual(["Castellano"]);
    expect(output.fields.learningOutcomes).toContain("RA1:");
    expect(output.fields.contents).toContain("Tema 1:");
    expect(output.qualityReport.needsReview).toBe(false);
    expect(output.qualityReport.missingFields).toEqual([]);
    expect(output.qualityReport.doubtfulFields).toEqual([]);

    const serialized = JSON.stringify({
      fields: output.fields,
      fragments: output.fragments,
      document: output.document,
    });
    for (const forbidden of [
      "Metadato Ficticio",
      "IX.-Profesorado",
      "Docente Ficticia Uno",
      "docente.uno@urjc.test",
      "contacto.ficticio@urjc.test",
      "gestion2.urjc.es/pdi",
      "555 00 99",
      "555 44 33",
      "Docentia",
      "Fecha firma",
      "cccccccccccccccc",
    ]) {
      expect(serialized).not.toContain(forbidden);
    }

    expect(output.pii.breakdown.metadata).toBe(1);
    expect(output.pii.breakdown.sections).toBeGreaterThanOrEqual(1);
    expect(output.pii.breakdown.emails).toBeGreaterThanOrEqual(1);
    expect(output.pii.breakdown.phones).toBeGreaterThanOrEqual(1);
  });

  it("preserves horizontal text sharing a baseline with a split vertical signature", async () => {
    const body = "Examples from a synthetic topic stay visible.";
    const bytes = buildSyntheticPdf({
      pages: [
        [
          "IV.-Contents",
          { text: "First topic.", x: 55, y: 350 },
          { text: body, x: 270, y: 295 },
          {
            text: "FICTITIOUS UNIVERSIDAD REY JUAN CARLOS",
            x: 12,
            y: 293,
            vertical: true,
          },
          {
            text: "Fecha firma: 01/01/2026 10:23 | Hash: deadbeef12345678.",
            x: 21,
            y: 293,
            vertical: true,
          },
          { text: "Second topic.", x: 55, y: 252 },
        ],
      ],
    });
    const result = await extractDocument({ bytes }, urjcExtractionProfile);
    const normalized = await urjcPdfNormalizer.normalize({
      bytes,
      url: "https://example.test/guide",
      contentType: "application/pdf",
    });
    expect(result.fields.contents).toBe(
      ["First topic.", body, "Second topic."].join("\n"),
    );
    expect(result.fragments).toContainEqual(
      expect.objectContaining({
        field: "contents",
        text: result.fields.contents,
        locator: expect.objectContaining({
          page: 1,
          startOffset: 0,
          endOffset: result.fields.contents?.length,
        }),
      }),
    );
    expect(normalized).toContain(body);
    expect(JSON.stringify([result, normalized])).not.toMatch(
      /FICTITIOUS|Fecha firma|deadbeef/i,
    );
  });

  it("extracts space-separated URJC PDF I.-Identificación fields, strips glued signature stamp and ignores bibliography 'Título' lines (FU-01)", async () => {
    const liveShapedPdf = buildSyntheticPdf({
      pages: [
        [
          "I.-Identificación de la Asignatura",
          "Código: 2034014",
          "Nombre de la asignatura: BASES DE DATOS FICTICIA",
          "Tipo OBLIGATORIA",
          "Período de impartición 2 curso, 1Q semestre",
          "Nº de créditos 6",
          "Idioma en el que se imparte Castellano",
          "Q2803011B UNIVERSIDAD REY JUAN CARLOSFecha firma: 03/12/2026 10:23 | Hash: 615737c54f3ee12b10aad589461a66e8.",
          "IV.-Contenidos",
          "Tema 1: Modelo relacional y consultas SQL.",
          "VII.-Bibliografía",
          "Título: Libro de Referencia Que No Es La Asignatura",
        ],
      ],
    });

    const output = await extractDocument(
      { bytes: liveShapedPdf, contentType: "application/pdf" },
      urjcExtractionProfile,
    );

    expect(output.fields.title).toBe("BASES DE DATOS FICTICIA");
    expect(output.fields.credits).toEqual({
      value: "6",
      system: "ECTS",
      raw: "6",
    });
    expect(output.fields.period).toBe("2 curso, 1Q semestre");
    expect(output.fields.languages).toEqual(["Castellano"]);
    expect(output.fields.contents).toContain("Modelo relacional");
    expect(JSON.stringify(output.document)).not.toContain("615737c54f3ee12b");
    expect(JSON.stringify(output.document)).not.toContain("Fecha firma");
  });

  it.each([
    { count: 2, header: "PROYECTO FICTICIO" },
    { count: 3, header: "Docente: marcador sintético" },
    { count: 3, header: "Docente" },
  ])(
    "keeps the footer for $count pages headed by $header and sanitizes teaching labels",
    async ({ count, header }) => {
      const footer = "Vicerrectorado de Ejemplos";
      const pages = Array.from({ length: count }, (_, i) => [
        header,
        ...(i === 0
          ? ["GUÍA DOCENTE", "PROYECTO", "GRADO EN EJEMPLOS"]
          : [
              header === "Docente" ? "marcador sintético" : "Introducción.",
              "IV.-Contenido",
              "Métodos.",
            ]),
        footer,
      ]);
      const result = await extractDocument(
        { bytes: buildSyntheticPdf({ pages }) },
        urjcExtractionProfile,
      );
      expect(result.fields.contents).toContain(`Métodos.\n${footer}`);
      if (header.startsWith("Docente")) {
        expect(result.pii.breakdown.inlineZones).toBe(count);
        expect(
          result.fragments.some((f) => f.text.includes("marcador sintético")),
        ).toBe(false);
      }
    },
  );

  it("removes repeated cover margins from continued sections without dropping matching body lines", async () => {
    const header = "TALLER DE PROYECTOS FICTICIOS";
    const footer = "Vicerrectorado de Ejemplos";
    const line = (text: string, y: number) => ({ text, x: 45, y });
    const page = (...body: string[]) => [
      line(header, 770),
      ...body.map((text, i) => line(text, 705 - i * 18)),
      line(footer, 35),
    ];
    const pages = [
      page("GUÍA DOCENTE", "PROYECTO", "GRADO EN EJEMPLOS"),
      page("III.-Resultados de aprendizaje", "Comparar modelos."),
      page("Diseñar pruebas.", "IV.-Contenido", "Métodos.", header, footer),
      [
        ...page("Evaluación.", "IX.-Profesorado", "Dato sintético"),
        line("Anexo", 18),
      ],
    ];
    const extract = () =>
      extractDocument(
        { bytes: buildSyntheticPdf({ pages }), contentType: "application/pdf" },
        urjcExtractionProfile,
      );
    const result = await extract();
    expect(result.fields.title).toBe("PROYECTO");
    expect(result.fields.learningOutcomes).toBe(
      "Comparar modelos.\n\nDiseñar pruebas.",
    );
    expect(result.fields.contents).toBe(
      `Métodos.\n${header}\n${footer}\n\nEvaluación.`,
    );
    expect(
      result.fragments.some((f) => f.text.includes("Dato sintético")),
    ).toBe(false);
    for (const fragment of result.fragments.filter(
      (f) => f.field === "contents" || f.field === "learningOutcomes",
    )) {
      const { page, section, startOffset, endOffset } = fragment.locator;
      const part = result.document.sections.find(
        (s) => s.page === page && s.heading === section,
      );
      expect(part?.text.slice(startOffset ?? 0, endOffset ?? 0)).toBe(
        fragment.text,
      );
    }

    const normalize = () =>
      urjcPdfNormalizer.normalize({
        bytes: buildSyntheticPdf({ pages }),
        contentType: "application/pdf",
        url: "https://example.test/guide.pdf",
      });
    const normalized = await normalize();
    expect(normalized).toContain("Diseñar pruebas.");
    for (const lines of pages) lines[0] = line("OTRA CABECERA", 770);
    expect(await normalize()).toBe(normalized);
    for (const lines of pages) lines[0] = line(header, 770);

    // Identical words alone are insufficient when the position changes.
    pages[2] = [
      line(header, 745),
      line("IV.-Contenido", 705),
      line(footer, 35),
    ];
    expect((await extract()).fields.learningOutcomes).toContain(header);

    // Keep a structural PII heading even when it repeats at the same position.
    for (const lines of pages) lines[0] = line("IX.-Profesorado", 770);
    const protectedSection = await extract();
    expect(protectedSection.fields.learningOutcomes).toBe(
      `Comparar modelos.\n${footer}`,
    );
    for (const lines of pages) lines[0] = line(header, 770);

    // A missing footer and a changing heading are not running matter.
    pages[2] = [
      line("Contenido distinto", 770),
      line("IV.-Contenido", 705),
      line(footer, 35),
    ];
    pages[3] = [line(header, 770), line("Evaluación.", 705)];
    const changed = await extract();
    expect(changed.fields.learningOutcomes).toContain("Contenido distinto");
    expect(changed.fields.contents).toContain(footer);
    expect(changed.fields.contents).toContain(header);
  });

  it("extracts live-shaped URJC cover-page title and sourceUrl code when the PDF omits code/title labels and strips Vicerrectorado page footers (FU-01)", async () => {
    const buildLiveCoverPdf = (signatureTimestamp: string, hash: string) =>
      buildSyntheticPdf({
        pages: [
          [
            "GUÍA DOCENTE",
            "ANÁLISIS E INGENIERÍA DE REQUISITOS FICTICIA",
            "GRADO EN INGENIERÍA DEL SOFTWARE",
            "CURSO 2026-27",
            `Q2803011B UNIVERSIDAD REY JUAN CARLOSFecha firma: ${signatureTimestamp} | Hash: ${hash}.`,
            "Fecha de publicación: 30-06-2026",
            "Vicerrectorado de Calidad, Títulaciones y Enseñanzas Propias",
          ],
          [
            "ANÁLISIS E INGENIERÍA DE REQUISITOS FICTICIA",
            "I.-Identificación de la Asignatura",
            "Tipo OBLIGATORIA",
            "Período de impartición 2 curso, 2Q semestre",
            "Nº de créditos 6",
            "Idioma en el que se imparte Castellano",
            "III.-Resultados de Aprendizaje",
            "CG01. Concebir y planificar sistemas software ficticios.",
            "IV.-Contenido",
            "IV.A.-Temario de la asignatura",
            "Tema 1. Fundamentos de ingeniería de requisitos ficticios.",
            `Q2803011B UNIVERSIDAD REY JUAN CARLOSFecha firma: ${signatureTimestamp} | Hash: ${hash}.`,
            "Vicerrectorado de Calidad, Títulaciones y Enseñanzas Propias Página 2",
          ],
          [
            "IX.-Profesorado",
            "Nombre y apellidos: Prof. Docente Ficticio URJC",
            "Correo electrónico: docente.ficticio@urjc.test",
            `Q2803011B UNIVERSIDAD REY JUAN CARLOSFecha firma: ${signatureTimestamp} | Hash: ${hash}.`,
            "Vicerrectorado de Calidad, Títulaciones y Enseñanzas Propias Página 3",
          ],
        ],
      });

    const pdf1 = buildLiveCoverPdf(
      "09/12/2026 01:40",
      "11111111222222223333333344444444",
    );
    const pdf2 = buildLiveCoverPdf(
      "09/12/2026 01:45",
      "55555555666666667777777788888888",
    );
    const canonicalUrl = buildUrjcGuideUrl({
      academicYear: "2026-27",
      planCode: "2034",
      subjectCode: "2034016",
    });

    const output = await extractDocument(
      {
        bytes: pdf1,
        contentType: "application/pdf;charset=UTF-8",
        sourceUrl: canonicalUrl,
      },
      urjcExtractionProfile,
    );

    expect(output.fields.code).toBe("2034016");
    expect(output.fields.title).toBe(
      "ANÁLISIS E INGENIERÍA DE REQUISITOS FICTICIA",
    );
    expect(output.fields.credits).toEqual({
      value: "6",
      system: "ECTS",
      raw: "6",
    });
    expect(output.fields.period).toBe("2 curso, 2Q semestre");
    expect(output.fields.languages).toEqual(["Castellano"]);
    expect(output.fields.learningOutcomes).toContain("CG01.");
    expect(output.fields.contents).toContain("Tema 1.");
    expect(output.qualityReport.needsReview).toBe(false);
    expect(output.qualityReport.missingFields).toEqual([]);
    expect(output.qualityReport.doubtfulFields).toEqual([]);

    const codeFrag = output.fragments.find((f) => f.field === "code");
    expect(codeFrag).toMatchObject({
      field: "code",
      text: "2034016",
      locator: {
        page: null,
        section: "source_url",
        selector: "query:txtAsignatura",
      },
    });
    const titleFrag = output.fragments.find((f) => f.field === "title");
    expect(titleFrag).toMatchObject({
      field: "title",
      text: "ANÁLISIS E INGENIERÍA DE REQUISITOS FICTICIA",
      locator: {
        page: 1,
        section: "GUÍA DOCENTE",
      },
    });

    const serialized = JSON.stringify({
      fields: output.fields,
      fragments: output.fragments,
      document: output.document,
    });
    for (const forbidden of [
      "Página 2",
      "Página 3",
      "Fecha firma",
      "1111111122222222",
      "IX.-Profesorado",
      "Docente Ficticio URJC",
      "docente.ficticio@urjc.test",
    ]) {
      expect(serialized).not.toContain(forbidden);
    }

    // Wildcard sourceUrl parameter ("Todas") must never be accepted as a course code.
    const wildcardOutput = await extractDocument(
      {
        bytes: pdf1,
        contentType: "application/pdf",
        sourceUrl: buildUrjcGuideUrl({
          academicYear: "2026-27",
          planCode: "2034",
          subjectCode: "Todas",
        }),
      },
      urjcExtractionProfile,
    );
    expect(wildcardOutput.fields.code).toBeNull();
    expect(wildcardOutput.qualityReport.needsReview).toBe(true);
    expect(wildcardOutput.qualityReport.missingFields).toContain("code");

    // AR-13 dedup remains deterministic across differently signed downloads.
    const fp1 = await computeFingerprints(
      { bytes: pdf1, contentType: "application/pdf", url: canonicalUrl },
      urjcPdfNormalizer,
    );
    const fp2 = await computeFingerprints(
      { bytes: pdf2, contentType: "application/pdf", url: canonicalUrl },
      urjcPdfNormalizer,
    );
    expect(fp1.fileSha256).not.toBe(fp2.fileSha256);
    expect(fp1.normalizedTextSha256).toBe(fp2.normalizedTextSha256);
    expect(fp1.normalizerVersion).toBe(URJC_NORMALIZER_VERSION);
  });

  it("normalizes a wrapped two-line URJC cover title into a single-line field while keeping literal page-1 fragment text (FU-01)", async () => {
    const wrappedTitlePdf = buildSyntheticPdf({
      pages: [
        [
          "GUÍA DOCENTE",
          "PROGRAMACIÓN DECLARATIVA Y",
          "CONCURRENTE FICTICIA",
          "GRADO EN INGENIERÍA DEL SOFTWARE",
          "CURSO 2026-27",
          "Fecha de publicación: 30-06-2026",
        ],
        [
          "I.-Identificación de la Asignatura",
          "Tipo OBLIGATORIA",
          "Período de impartición 3 curso, 2Q semestre",
          "Nº de créditos 6",
          "Idioma en el que se imparte Castellano",
          "IV.-Contenido",
          "Tema 1. Concurrencia, actores y programación funcional ficticia.",
        ],
      ],
    });

    const canonicalUrl = buildUrjcGuideUrl({
      academicYear: "2026-27",
      planCode: "2034",
      subjectCode: "2034031",
    });

    const output = await extractDocument(
      {
        bytes: wrappedTitlePdf,
        contentType: "application/pdf",
        sourceUrl: canonicalUrl,
      },
      urjcExtractionProfile,
    );

    expect(output.fields.code).toBe("2034031");
    expect(output.fields.title).toBe(
      "PROGRAMACIÓN DECLARATIVA Y CONCURRENTE FICTICIA",
    );
    expect(output.qualityReport.needsReview).toBe(false);

    const titleFrag = output.fragments.find((f) => f.field === "title");
    expect(titleFrag).toMatchObject({
      field: "title",
      text: "PROGRAMACIÓN DECLARATIVA Y\nCONCURRENTE FICTICIA",
      locator: {
        page: 1,
        section: "GUÍA DOCENTE",
        startOffset: 0,
      },
    });
    const coverSection = output.document.sections.find(
      (s) => s.page === 1 && s.heading === "GUÍA DOCENTE",
    );
    expect(
      coverSection?.text.slice(
        titleFrag?.locator.startOffset ?? 0,
        titleFrag?.locator.endOffset ?? 0,
      ),
    ).toBe(titleFrag?.text);
  });
});

describe("discoverUrjcGuides against a local simulated HTTP server (I1-09)", () => {
  type RouteHandler = (
    req: IncomingMessage,
    body: string,
    res: ServerResponse,
  ) => void;

  let baseUrl = "";
  let closeServer: () => Promise<void>;
  const routes = new Map<string, RouteHandler>();
  const requests: {
    method: string | undefined;
    url: string;
    cookie: string | undefined;
    userAgent: string | undefined;
    body: string;
  }[] = [];

  beforeAll(async () => {
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        const reqUrl = req.url ?? "/";
        requests.push({
          method: req.method,
          url: reqUrl,
          cookie: req.headers.cookie,
          userAgent: req.headers["user-agent"],
          body,
        });
        const pathname = reqUrl.split("?", 1)[0] ?? "/";
        const handler = routes.get(reqUrl) ?? routes.get(pathname);
        if (handler) {
          handler(req, body, res);
          return;
        }
        res.writeHead(404, { "content-type": "text/plain" });
        res.end("Not Found");
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}/guiasdocentes`;
    closeServer = () =>
      new Promise((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
  });

  afterAll(async () => {
    await closeServer();
  });

  function virtualClock() {
    let clock = 500_000;
    const waited: number[] = [];
    const now = () => clock;
    const sleep = async (ms: number) => {
      waited.push(ms);
      clock += ms;
    };
    return {
      now,
      sleep,
      waited,
      rateLimiter: new HostRateLimiter({ now, sleep }),
      robotsCache: new RobotsCache({ now }),
    };
  }

  it("discovers Finalizada guides via technical cookie + XML + mostrarGuias.jsp enforcing 10s rate limit", async () => {
    routes.clear();
    requests.length = 0;

    routes.set("/robots.txt", (_req, _body, res) => {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Not Found");
    });
    routes.set("/guiasdocentes/", (_req, _body, res) => {
      res.writeHead(200, {
        "content-type": "text/html; charset=ISO-8859-1",
        "set-cookie":
          "JSESSIONID=TECHSESSION123; Path=/guiasdocentes; HttpOnly",
      });
      res.end("<html><body>Selector de guías ficticio</body></html>");
    });
    routes.set(
      "/guiasdocentes/getAsignaturasAlumnoAjax.jsp",
      (req, _body, res) => {
        if (req.headers.cookie !== "JSESSIONID=TECHSESSION123") {
          res.writeHead(403, { "content-type": "text/plain" });
          res.end("Missing session cookie");
          return;
        }
        res.writeHead(200, {
          "content-type": "application/xml; charset=ISO-8859-1",
        });
        res.end(
          Buffer.from(
            `<?xml version="1.0" encoding="ISO-8859-1"?><asignaturas>
              <asignatura cod='2034030'>CALIDAD DEL SOFTWARE</asignatura>
              <asignatura cod='2034031'>SEGURIDAD INFORMÁTICA</asignatura>
            </asignaturas>`,
            "latin1",
          ),
        );
      },
    );
    routes.set("/guiasdocentes/mostrarGuias.jsp", (req, body, res) => {
      if (req.headers.cookie !== "JSESSIONID=TECHSESSION123") {
        res.writeHead(403, { "content-type": "text/plain" });
        res.end("Missing session cookie");
        return;
      }
      const params = new URLSearchParams(body);
      expect(params.get("txtCursoAcademico")).toBe("2026-27");
      expect(params.get("txtTitulacion")).toBe("2034");
      expect(params.get("txtAsignatura")).toBe("Todas");
      res.writeHead(200, { "content-type": "text/html; charset=ISO-8859-1" });
      res.end(
        Buffer.from(
          `<html><body><table>
            <tr><th>Código</th><th>Asignatura</th><th>Estado</th></tr>
            <tr><td>2034030</td><td>CALIDAD DEL SOFTWARE</td><td>Finalizada</td></tr>
            <tr><td>2034031</td><td>SEGURIDAD INFORMÁTICA</td><td>Pendiente</td></tr>
          </table></body></html>`,
          "latin1",
        ),
      );
    });

    const { now, sleep, waited, rateLimiter, robotsCache } = virtualClock();
    const result = await discoverUrjcGuides({
      baseUrl,
      planCode: "2034",
      academicYear: "2026-27",
      allowPrivateAddresses: true,
      rateLimiter,
      robotsCache,
      now,
      sleep,
    });

    expect(result.outcome).toBe("ok");
    expect(result.totalListed).toBe(2);
    expect(result.finalizedCount).toBe(1);
    expect(result.guides).toEqual([
      {
        code: "2034030",
        title: "CALIDAD DEL SOFTWARE",
        academicYear: "2026-27",
        planCode: "2034",
        status: "Finalizada",
        finalized: true,
        guideUrl: `${baseUrl}/pdfGuia.jsp?txtAsignatura=2034030&txtCursoAcademico=2026-27&txtTitulacion=2034`,
      },
    ]);

    // Every request used the project bot User-Agent and respected the 10-second floor.
    expect(requests.every((r) => r.userAgent === DEFAULT_USER_AGENT)).toBe(
      true,
    );
    expect(waited.length).toBeGreaterThanOrEqual(3);
    expect(waited.every((ms) => ms >= URJC_MIN_INTERVAL_SECONDS * 1_000)).toBe(
      true,
    );
  });

  it("only accepts unambiguous Finalizada statuses for the listed subject code", async () => {
    routes.clear();
    requests.length = 0;
    routes.set("/guiasdocentes/", (_req, _body, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<html>Selector de guías ficticio</html>");
    });
    routes.set(
      "/guiasdocentes/getAsignaturasAlumnoAjax.jsp",
      (_req, _body, res) => {
        res.writeHead(200, {
          "content-type": "application/xml; charset=utf-8",
        });
        res.end(`<asignaturas>
        <asignatura cod="2034010">Materia única</asignatura>
        <asignatura cod="2034011">Materia homónima</asignatura>
        <asignatura cod="2034012">Materia homónima</asignatura>
        <asignatura cod="2034013">Materia negada</asignatura>
        <asignatura cod="2034014">Materia contradictoria</asignatura>
        <asignatura cod="2034015">Materia con código ajeno</asignatura>
        <asignatura cod="2034016">Materia duplicada</asignatura>
        <asignatura cod="2034017">Materia con dos títulos</asignatura>
        <asignatura cod="2034017">Otro título para el mismo código</asignatura>
      </asignaturas>`);
      },
    );
    routes.set("/guiasdocentes/mostrarGuias.jsp", (_req, _body, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<table>
        <tr><th>Código</th><th>Asignatura</th><th>Estado</th></tr>
        <tr><td></td><td>Materia única</td><td>Finalizada</td></tr>
        <tr><td></td><td>Materia homónima</td><td>Finalizada</td></tr>
        <tr><td>2034013</td><td>Materia negada</td><td>No finalizada</td></tr>
        <tr><td>2034014</td><td>Materia contradictoria</td><td>Pendiente</td></tr>
        <tr><td>2034014</td><td>Materia contradictoria</td><td>Finalizada</td></tr>
        <tr><td>2034020</td><td>Materia con código ajeno</td><td>Finalizada</td></tr>
        <tr><td></td><td>Materia con código ajeno</td><td>Finalizada</td></tr>
        <tr><td>2034016</td><td>Materia duplicada</td><td>Finalizada</td></tr>
        <tr><td>2034016</td><td>Materia duplicada</td><td>FINALIZADA</td></tr>
        <tr><td>2034017</td><td>Materia con dos títulos</td><td>Finalizada</td></tr>
      </table>`);
    });

    const { now, sleep, rateLimiter, robotsCache } = virtualClock();
    const result = await discoverUrjcGuides({
      baseUrl,
      planCode: "2034",
      academicYear: "2026-27",
      allowPrivateAddresses: true,
      onlyFinalized: false,
      rateLimiter,
      robotsCache,
      now,
      sleep,
    });

    expect(result.outcome).toBe("ok");
    expect(result.totalListed).toBe(8);
    expect(result.finalizedCount).toBe(2);
    expect(
      result.guides.map(({ code, status, finalized }) => [
        code,
        status,
        finalized,
      ]),
    ).toEqual([
      ["2034010", "Finalizada", true],
      ["2034011", "Desconocido", false],
      ["2034012", "Desconocido", false],
      ["2034013", "No finalizada", false],
      ["2034014", "Desconocido", false],
      ["2034015", "Desconocido", false],
      ["2034016", "Finalizada", true],
      ["2034017", "Desconocido", false],
    ]);
    expect(result.guides.at(-1)?.conflictingTitles).toEqual([
      "Materia con dos títulos",
      "Otro título para el mismo código",
    ]);
  });

  it("stops immediately when robots.txt disallows /guiasdocentes/ or TDM is reserved", async () => {
    routes.clear();
    requests.length = 0;

    routes.set("/robots.txt", (_req, _body, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("User-agent: *\nDisallow: /guiasdocentes/\n");
    });

    const clock1 = virtualClock();
    const blocked = await discoverUrjcGuides({
      baseUrl,
      planCode: "2034",
      academicYear: "2026-27",
      allowPrivateAddresses: true,
      rateLimiter: clock1.rateLimiter,
      robotsCache: clock1.robotsCache,
      now: clock1.now,
      sleep: clock1.sleep,
    });
    expect(blocked.outcome).toBe("robots_disallowed");
    expect(requests.map((r) => r.url)).toEqual(["/robots.txt"]);

    // TDM reservation header stops discovery before reading XML or HTML.
    routes.clear();
    requests.length = 0;
    routes.set("/robots.txt", (_req, _body, res) => {
      res.writeHead(404);
      res.end();
    });
    routes.set("/guiasdocentes/", (_req, _body, res) => {
      res.writeHead(200, {
        "content-type": "text/html",
        "tdm-reservation": "1",
      });
      res.end("<html>reserved</html>");
    });

    const clock2 = virtualClock();
    const reserved = await discoverUrjcGuides({
      baseUrl,
      planCode: "2034",
      academicYear: "2026-27",
      allowPrivateAddresses: true,
      rateLimiter: clock2.rateLimiter,
      robotsCache: clock2.robotsCache,
      now: clock2.now,
      sleep: clock2.sleep,
    });
    expect(reserved.outcome).toBe("reserved");
    expect(requests.map((r) => r.url)).toEqual([
      "/robots.txt",
      "/guiasdocentes/",
    ]);
  });
});
