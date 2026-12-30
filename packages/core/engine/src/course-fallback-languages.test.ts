import { describe, expect, it, vi } from "vitest";
import type { AnalysisEditionInput } from "./analysis-types.ts";
import {
  academicEvidenceOf,
  EVIDENCE_CACHE_SIZE,
} from "./candidate-ranking.ts";
import { semesterFallback } from "./course-fallback.ts";

// The real one, counting its calls.
vi.mock("./candidate-ranking.ts", { spy: true });

/**
 * Whether two guides talk about the same, one in Spanish and one in English.
 * Fictional guides: a title, a syllabus and nothing taken from a university.
 */
type Text = [title: string, contents: string];

/** The same subject in both languages, with the usual filling of a guide. */
const SUBJECTS: Record<string, { es: Text; en: Text }> = {
  learning: {
    es: [
      "Aprendizaje automático",
      "Introducción al curso. Regresión logística, árboles de decisión, redes neuronales y validación cruzada. Proyecto en grupo.",
    ],
    en: [
      "Introduction to Machine Learning",
      "Course overview. Logistic regression, decision trees, neural networks and cross-validation. Group project.",
    ],
  },
  systems: {
    es: [
      "Sistemas operativos",
      "Procesos e hilos, planificación, memoria virtual y sistemas de ficheros. Prácticas de laboratorio.",
    ],
    en: [
      "Operating Systems",
      "Processes and threads, scheduling, virtual memory and file systems. Laboratory exercises.",
    ],
  },
  networks: {
    es: [
      "Redes de ordenadores",
      "Protocolos de red, encaminamiento, control de congestión y seguridad en redes. Trabajo final.",
    ],
    en: [
      "Computer Networks",
      "Network protocols, routing, congestion control and network security. Final project.",
    ],
  },
  databases: {
    es: [
      "Bases de datos",
      "Modelo relacional, álgebra relacional, diseño de bases de datos y optimización de consultas.",
    ],
    en: [
      "Database Management",
      "Relational model, relational algebra, database design and query optimization.",
    ],
  },
  inference: {
    es: [
      "Estadística II",
      "Intervalos de confianza, contraste de hipótesis, máxima verosimilitud y regresión lineal.",
    ],
    en: [
      "Statistical Inference",
      "Confidence intervals, hypothesis testing, maximum likelihood and linear regression.",
    ],
  },
  algebra: {
    es: [
      "Álgebra lineal",
      "Espacios vectoriales, aplicaciones lineales, valores propios y diagonalización.",
    ],
    en: [
      "Linear Algebra",
      "Vector spaces, linear maps, eigenvalues and diagonalization.",
    ],
  },
  vision: {
    es: [
      "Visión artificial",
      "Procesamiento de imágenes, reconocimiento de patrones y convolución.",
    ],
    en: [
      "Computer Vision",
      "Image processing, pattern recognition and convolution.",
    ],
  },
  macro: {
    es: [
      "Macroeconomía",
      "Inflación, desempleo, política monetaria y política fiscal.",
    ],
    en: [
      "Macroeconomics",
      "Inflation, unemployment, monetary policy and fiscal policy.",
    ],
  },
};
const names = Object.keys(SUBJECTS);

/** They have the words of any guide and the subject of none above. */
const DISTRACTORS: Text[] = [
  [
    "Introduction to the Course",
    "Course overview, introduction, group project and final project.",
  ],
  [
    "Project Work",
    "The project is developed in groups. Methods, tools, analysis and evaluation.",
  ],
  [
    "Seminar in Data and Systems",
    "Data, models, systems, processes, information and design.",
  ],
  [
    "Introduction to Norwegian Culture",
    "Society, history and literature. Introduction to the main problems and methods.",
  ],
  [
    "Applied Research Methods",
    "Research design, analysis of results, methods, tools and laboratory work.",
  ],
  [
    "Management Project",
    "Management, control, structure, information and technology in a project.",
  ],
  [
    "Marine Biology",
    "Plankton, fjords, currents, ecosystems and sampling at sea.",
  ],
];

const guide = (
  courseId: string,
  [title, contents]: Text,
  language: string,
): AnalysisEditionInput => ({
  editionId: `edition-${courseId}`,
  courseId,
  institutionId: language,
  code: courseId,
  title,
  academicYear: "2026-27",
  creditsValue: "6",
  creditsSystem: "ECTS",
  periodRaw: null,
  periodNormalized: "S1",
  languages: [language],
  contents,
  learningOutcomes: null,
  extractionId: `extraction-${courseId}`,
  fieldFragmentRefs: {},
  sourceUrl: `https://example.test/${courseId}`,
});

/**
 * The course that falls has nothing to compare with, so that only the origin
 * guide, in the other language, can find a replacement. Also the partial ones.
 */
const replacements = (...of: Parameters<typeof falls>) =>
  falls(...of)?.alternatives.map((a) => ({
    key: a.courses.map((c) => c.courseId).join("+"),
    words: a.words,
  }));

function falls(
  origin: Text,
  destination: Record<string, Text>,
  lost: Text = ["Xylography", "Woodcuts."],
) {
  const o = guide("o", origin, "origin");
  const d = guide("lost", lost, "destination");
  const item = (e: AnalysisEditionInput) => ({
    key: e.courseId,
    title: e.title,
    creditsValue: "6",
    creditsSystem: "ECTS",
    period: "S1" as const,
  });
  const [fallback] = semesterFallback({
    blocks: [{ id: "b", origin: [item(o)], destination: [item(d)] }],
    originEditions: [o],
    destinationEditions: [
      d,
      ...Object.entries(destination).map(([key, text]) =>
        guide(key, text, "destination"),
      ),
    ],
    evaluated: [],
    rules: [],
    asOf: "2026-12-29",
    scope: {
      institutionId: "origin",
      centreId: null,
      degreeId: "degree",
      studyPlanId: null,
    },
    mobilityPeriod: "S1",
    academicYear: "2026-27",
    studentLanguages: [],
    speaks: () => true,
  }).courses;
  return fallback;
}

const catalogue = (language: "es" | "en"): Record<string, Text> => ({
  ...Object.fromEntries(
    names.map((name) => [name, SUBJECTS[name]?.[language] ?? ["", ""]]),
  ),
  ...Object.fromEntries(DISTRACTORS.map((text, i) => [`distractor${i}`, text])),
});

/** Sentences that the guides of any subject have. */
const FILLING = [
  "Students work in small groups and write a report",
  "The course discusses current debates and historical background",
  "After the course the student can explain central terms and compare different approaches",
  "The candidate can plan an experiment and present the results in oral and written form",
  "Emphasis is placed on critical reflection",
  "The course gives insight into environmental impact and sustainability",
  "Previous experience is an advantage but not required",
  "The candidate is able to identify risks and discuss safety",
  "The student can carry out independent studies under supervision",
  "Ethical aspects and the legal framework are considered",
  "The course explores behaviour, change and society",
  "The candidate can document and justify choices",
  "The course deals with production, resources and planning",
  "Guest speakers from public institutions",
  "The course combines theory with relevant examples from professional life",
];
const filled = (own: string, i: number) =>
  `${own} ${Array.from({ length: 9 }, (_, k) => FILLING[(i + k * (1 + (i % 4))) % FILLING.length]).join(". ")}.`;

/** Four subjects with nothing in common but the way a guide is written. */
const APART: Text[] = [
  [
    "Organic Chemistry",
    "Structure and reactivity of organic compounds. Alkanes, aromatic rings and stereochemistry. The student can explain the behaviour of molecules.",
  ],
  [
    "Corporate Finance",
    "Valuation of companies, capital structure and dividends. The student can explain the behaviour of investors and compare decisions.",
  ],
  [
    "Roman History",
    "The republic and the empire, society, religion and the army. The course discusses the behaviour of elites.",
  ],
  [
    "Nursing Ethics",
    "Autonomy, consent, dignity and care of the patient. After the course the student can compare positions.",
  ],
];

describe("everyday words", () => {
  it.each([10, 40, 100, 300])(
    "do not make a replacement among %i guides of other subjects",
    (size) => {
      for (const [i, [title, own]] of APART.entries()) {
        const others = APART.filter((_, k) => k !== i);
        const guides = Object.fromEntries(
          Array.from({ length: size }, (_, k): [string, Text] => {
            const [name, text] = others[k % 3] ?? ["", ""];
            return [`g${k}`, [`${name} ${k}`, filled(text, k)]];
          }),
        );
        expect(replacements([title, filled(own, i)], guides)).toEqual([]);
        // Neither like the one that falls.
        expect(
          replacements(["Zzz", ""], guides, [title, filled(own, i + 1)]),
        ).toEqual([]);
      }
    },
  );
});

describe("two titles with a word in common", () => {
  it.each([
    ["Transportes", "Translation studies"],
    ["Materiales", "Maternal care"],
    ["Programación", "Programación lineal"],
    ["Cálculo", "Cálculo de estructuras"],
    ["Ética y legislación", "Ética animal"],
    ["Computer networks", "Social networks"],
    ["Bases de datos", "Bases neurobiológicas de la conducta"],
    ["Contabilidad", "Contaminación atmosférica"],
    ["Lógica", "Logistics"],
    ["Machine learning", "Machine elements"],
  ])("«%s» and «%s» are not the same subject", (a, b) => {
    expect(replacements([a, ""], { x: [b, ""] })).toEqual([]);
    expect(replacements([b, ""], { x: [a, ""] })).toEqual([]);
  });

  it.each([
    ["Microeconomía avanzada", "Advanced Microeconomics"],
    ["Estadística II", "Statistics"],
    ["Fundamentos de termodinámica", "Thermodynamics"],
    ["Visión artificial", "Computer Vision for Robots"],
  ])("«%s» and «%s» are", (a, b) => {
    expect(replacements([a, ""], { x: [b, ""] })).toHaveLength(1);
    expect(replacements([b, ""], { x: [a, ""] })).toHaveLength(1);
  });
});

describe("how much of a guide is about the subject", () => {
  /** Eleven sentences of a general course, which name nothing we know. */
  const GENERAL = FILLING.slice(0, 11).join(". ");
  const PASSING: [name: string, origin: Text, general: Text][] = [
    [
      "databases",
      [
        "Bases de datos",
        "Modelo relacional, almacenamiento de datos, redes de ordenadores.",
      ],
      [
        "Independent Studies",
        `${GENERAL}. We touch on databases, data storage and computer networks.`,
      ],
    ],
    [
      "economics",
      [
        "Microeconomía",
        "Oferta y demanda, teoría del consumidor, desempleo, inflación.",
      ],
      [
        "Life in the Modern City",
        `${GENERAL}. Some microeconomics. Inflation and unemployment.`,
      ],
    ],
    [
      "physics",
      ["Termodinámica", "Entropía, entalpía, transferencia de calor."],
      [
        "Great Inventions",
        `The steam engine and thermodynamics. ${GENERAL}. Entropy. Heat transfer.`,
      ],
    ],
    [
      "humanities",
      ["Sociología", "Etnografía, demografía, antropología."],
      [
        "Reading the Newspaper",
        `${GENERAL}. Sociology, demography and anthropology in the press.`,
      ],
    ],
  ];

  it.each(PASSING)(
    "a general course that names %s in passing is not a replacement",
    (_, origin, general) => {
      const f = falls(origin, { general });
      expect(f?.alternatives[0]).toMatchObject({
        strength: "parcial",
        doubts: expect.arrayContaining([
          { code: "comun_en_parte", courses: [origin[0]] },
        ]),
      });
      expect(f).toMatchObject({ level: "parcial", reserve: null });
    },
  );

  it.each(PASSING)(
    "nor when only the course that falls has a guide with %s",
    (_, lost, general) => {
      const f = falls(["Zzz", ""], { general }, lost);
      expect(f).toMatchObject({ level: "parcial", reserve: null });
    },
  );

  it("two subjects that mention each other are not the same", () => {
    const f = falls(
      ["Bases de datos", "Modelo relacional, SQL, redes de ordenadores."],
      {
        x: ["Computer Networks", "Routing, switching, congestion, databases."],
      },
    );
    expect(f?.level).not.toBe("propio");
    expect(f?.reserve).toBeNull();
  });

  it.each<[string, Text, Text]>([
    [
      "the health sector",
      ["Microeconomía", "Fundamentos de microeconomía."],
      [
        "Introduction to Microeconomics in the Health Sector",
        "Hospitals, patients, microeconomics of care.",
      ],
    ],
    [
      "living organisms",
      ["Termodinámica", "Leyes de la termodinámica."],
      [
        "Thermodynamics of Living Organisms",
        "Cells, membranes, thermodynamics of growth.",
      ],
    ],
    [
      "tourism",
      ["Marketing", "Plan de marketing, precios."],
      ["Tourism Destination Marketing", "Places, visitors, marketing online."],
    ],
    // The other words of the title are a subject too: no syllabus is needed.
    [
      "another subject",
      ["Sociología", ""],
      ["Computer Networks and Sociology", ""],
    ],
  ])("the same subject applied to %s is shown, for a part", (_, a, b) => {
    for (const [origin, x] of [
      [a, b],
      [b, a],
    ] as const) {
      const f = falls(origin, { x });
      expect(f?.alternatives).toHaveLength(1);
      expect(f?.alternatives[0]?.strength).toBe("parcial");
      expect(f?.reserve).toBeNull();
    }
  });

  it.each([
    ["Aprendizaje automático", "Applied Machine Learning for Factories"],
    ["Ingeniería del software", "Mobile Software Engineering in Practice"],
    ["Redes de ordenadores: diseño e integración", "Computer Networks"],
    ["Estadística II", "Principles of Statistics"],
  ])("«%s» and «%s» are about the same", (a, b) => {
    for (const [origin, x] of [
      [a, b],
      [b, a],
    ] as const)
      expect(falls([origin, ""], { x: [x, ""] })).toMatchObject({
        level: "propio",
        alternatives: [{ strength: "completa" }],
      });
  });

  it.each<[string, Text, Text]>([
    [
      "Television Programming",
      ["Programación", "Fundamentos de programación."],
      ["Television Programming", "Programming a channel, audiences."],
    ],
    [
      "Sports Psychology",
      ["Psicología", "Historia de la psicología."],
      ["Sports Psychology", "Psychology of the athlete, stress."],
    ],
    [
      "Health Economics",
      ["Economía", "Principios de economía."],
      ["Health Economics", "Economics of hospitals, insurance."],
    ],
    [
      "Sports Statistics",
      ["Estadística", "Historia de la estadística."],
      ["Sports Statistics", "Statistics of a season, rankings."],
    ],
    [
      "Wine Marketing",
      ["Marketing", "Plan de marketing, precios."],
      ["Wine Marketing", "Marketing of a winery, tastings."],
    ],
  ])("«%s» takes one word of the subject: only a part", (_, a, b) => {
    for (const [origin, x] of [
      [a, b],
      [b, a],
    ] as const) {
      const f = falls(origin, { x });
      expect(f?.alternatives[0]).toMatchObject({
        strength: "parcial",
        doubts: expect.arrayContaining([
          { code: "comun_en_parte", courses: [origin[0]] },
        ]),
      });
      expect(f?.reserve).toBeNull();
    }
  });

  it("without titles, the syllabus decides", () => {
    const f = falls(
      ["Unidad primera", "Entropía, entalpía, transferencia de calor."],
      { x: ["Unidad cuarta", "Entropy, enthalpy, heat transfer, engines."] },
    );
    expect(f?.alternatives[0]?.strength).toBe("completa");
  });
});

describe("what is kept in memory of a guide", () => {
  const e = guide("cached", ["Linear Algebra", "Vector spaces."], "x");

  it("is read once while its texts are the same", () => {
    const first = academicEvidenceOf(e);
    expect(academicEvidenceOf({ ...e })).toBe(first);
    const other = academicEvidenceOf({ ...e, contents: "Entropy." });
    expect([...other.keys()]).toEqual(["linear-algebra", "entropy"]);
  });

  it("has a limit", () => {
    const first = academicEvidenceOf(e);
    for (let i = 0; i < EVIDENCE_CACHE_SIZE; i++)
      academicEvidenceOf({ ...e, editionId: `other-${i}`, contents: null });
    expect(academicEvidenceOf(e)).not.toBe(first);
    expect(academicEvidenceOf(e)).toEqual(first);
  });
});

describe("a catalogue larger than the memory", () => {
  it("is read once, however many courses fall", () => {
    const read = vi.mocked(academicEvidenceOf);
    read.mockClear();
    const origin = guide("o", ["Linear Algebra", "Vector spaces."], "origin");
    const lost = ["a", "b", "c"].map((key) =>
      guide(`lost-${key}`, ["Linear Algebra", "Vector spaces."], "away"),
    );
    const free = Array.from({ length: EVIDENCE_CACHE_SIZE + 100 }, (_, i) =>
      guide(`free-${i}`, ["Xylography", "Woodcuts."], "away"),
    );
    const item = (e: AnalysisEditionInput) => ({
      key: e.courseId,
      title: e.title,
      creditsValue: "6",
      creditsSystem: "ECTS",
      period: "S1" as const,
    });
    semesterFallback({
      blocks: lost.map((e) => ({
        id: e.courseId,
        origin: [item(origin)],
        destination: [item(e)],
      })),
      originEditions: [origin],
      destinationEditions: [...lost, ...free],
      evaluated: [],
      rules: [],
      asOf: "2026-12-29",
      scope: {
        institutionId: "origin",
        centreId: null,
        degreeId: "degree",
        studyPlanId: null,
      },
      mobilityPeriod: "S1",
      academicYear: "2026-27",
      studentLanguages: [],
      speaks: () => true,
    });
    const ids = read.mock.calls.map(([e]) => e.editionId);
    expect(ids).toHaveLength(new Set(ids).size);
  });
});

describe("a replacement in another language", () => {
  it.each(names)("finds «%s» and nothing else, both ways", (name) => {
    const { es, en } = SUBJECTS[name] ?? { es: ["", ""], en: ["", ""] };
    expect(replacements(es, catalogue("en"))?.map((r) => r.key)).toEqual([
      name,
    ]);
    expect(replacements(en, catalogue("es"))?.map((r) => r.key)).toEqual([
      name,
    ]);
  });

  it("shows the words of each guide as they are written", () => {
    const [found] =
      replacements(SUBJECTS.networks?.es ?? ["", ""], catalogue("en")) ?? [];
    expect(found?.words).toContainEqual({
      word: "Computer Networks",
      other: "Redes de ordenadores",
      with: "origen",
    });
    expect(found?.words).toContainEqual({
      word: "routing",
      other: "encaminamiento",
      with: "origen",
    });
    const text = (t: Text) => t.join(" ");
    for (const { word, other } of found?.words ?? []) {
      expect(text(SUBJECTS.networks?.en ?? ["", ""])).toContain(word);
      expect(text(SUBJECTS.networks?.es ?? ["", ""])).toContain(other);
    }
  });

  it("does not need a syllabus when both titles name the subject", () => {
    expect(
      replacements(["Álgebra lineal", ""], {
        same: ["Linear Algebra", ""],
        other: ["Abstract Algebra", ""],
      })?.map((r) => r.key),
    ).toEqual(["same"]);
  });

  it("a word inside two different names does not join them", () => {
    expect(
      replacements(["Redes neuronales", ""], {
        networks: ["Redes de ordenadores", ""],
        distributed: ["Sistemas distribuidos", ""],
      }),
    ).toEqual([]);
    expect(
      replacements(["Operating Systems", ""], {
        distributed: ["Distributed Systems", ""],
        control: ["Control Systems", ""],
      }),
    ).toEqual([]);
  });

  it("the words of any guide are not a subject, in either language", () => {
    for (const [title, contents] of DISTRACTORS.slice(0, 6))
      expect(
        replacements([title, contents], {
          a: ["Introducción al proyecto", "Curso, proyecto, métodos y datos."],
          b: ["Course Project", "Introduction, course, project and methods."],
        }),
      ).toEqual([]);
  });

  it("does not add a word of one guide to those of another", () => {
    // One mention with the origin course and two with the one that falls.
    expect(
      replacements(
        ["Unidad primera", "Entropía."],
        { x: ["Unidad cuarta", "Entropy, routing and inflation."] },
        ["Unidad segunda", "Routing and inflation."],
      ),
    ).toEqual([]);
  });

  it("a subject that half the catalogue mentions tells nothing", () => {
    const many = Object.fromEntries(
      Array.from({ length: 12 }, (_, i): [string, Text] => [
        `m${i}`,
        [`Unidad ${"abcdefghijkl"[i]}`, "Statistics, probability, algorithms."],
      ]),
    );
    expect(
      replacements(
        ["Unidad primera", "Estadística, probabilidad y algoritmos."],
        many,
      ),
    ).toEqual([]);
  });
});
