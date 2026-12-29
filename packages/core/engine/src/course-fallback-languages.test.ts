import { describe, expect, it } from "vitest";
import type { AnalysisEditionInput } from "./analysis-types.ts";
import { semesterFallback } from "./course-fallback.ts";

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
 * guide, in the other language, can find a replacement.
 */
function replacements(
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
  return fallback?.alternatives.map((a) => ({
    key: a.courses.map((c) => c.courseId).join("+"),
    words: a.words,
  }));
}

const catalogue = (language: "es" | "en"): Record<string, Text> => ({
  ...Object.fromEntries(
    names.map((name) => [name, SUBJECTS[name]?.[language] ?? ["", ""]]),
  ),
  ...Object.fromEntries(DISTRACTORS.map((text, i) => [`distractor${i}`, text])),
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
