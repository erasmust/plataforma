import type { AnalysisDetailRecord } from "@ea/engine";
import type { HomeSources } from "../_home/build-home";

/**
 * Situations of a made-up student for `traps.test.ts`: fictional courses,
 * destinations and results, with no real data of anybody.
 */

export const NOW = new Date("2026-12-04T10:00:00Z");
type Block = AnalysisDetailRecord["blocks"][number];
type World = HomeSources;

const edition = (
  courseId: string,
  title: string,
  credits = "6",
  side = "o",
) => ({
  editionId: `${side}-${courseId}`,
  courseId,
  code: `C-${courseId}`,
  title,
  creditsValue: credits,
  creditsSystem: "ECTS",
  extractionId: `x-${side}-${courseId}`,
});

function block(
  analysisId: string,
  blockIndex: number,
  status: Block["status"],
  origin: string[],
  destination: string[],
  credits: [origin: string, destination: string],
  extra: Partial<Block> = {},
): Block {
  return {
    id: `${analysisId}-${blockIndex}`,
    analysisId,
    blockIndex,
    originCourseEditionIds: origin,
    destinationCourseEditionIds: destination,
    status,
    originCreditsTotal: credits[0],
    destinationCreditsTotal: credits[1],
    creditsSystem: "ECTS",
    ruleVerdicts: [],
    claims: [],
    doubts: [],
    ...extra,
  };
}

const quote = (blockId: string, fragmentId: string, quotedText: string) => ({
  id: `${blockId}-${fragmentId}`,
  blockId,
  fragmentId,
  quotedText,
  rationale: "r",
});

const COURSES = [
  edition("est", "Estadística II"),
  edition("red", "Redes I"),
  edition("so", "Sistemas Operativos"),
  edition("is", "Ingeniería del Software"),
  edition("ia", "Inteligencia Artificial"),
];

const analysis = (
  id: string,
  destination: string,
  status: AnalysisDetailRecord["status"],
  blocks: Block[],
  at: string,
): AnalysisDetailRecord => ({
  id,
  userId: "u",
  originInstitutionId: "origin",
  destinationInstitutionId: destination,
  contextId: "ctx",
  inputFingerprint: "f",
  status,
  isPartial: false,
  similarityModelVersion: "s",
  llmModelVersion: null,
  promptVersion: null,
  ruleVerdicts: [],
  disclaimer: "Decide tu universidad.",
  createdAt: new Date(at),
  completedAt:
    status === "completed" || status === "needs_review" ? new Date(at) : null,
  blocks,
  doubts: [],
  inputEditionIds: COURSES.map((c) => c.editionId),
});

const bologna = analysis(
  "a-bo",
  "bo",
  "completed",
  [
    block("a-bo", 1, "recomendada", ["o-est", "o-ia"], ["d-sl"], ["12", "12"], {
      claims: [
        quote("a-bo-1", "f-origin", "Inferencia estadística"),
        quote("a-bo-1", "f-dest", "Statistical inference"),
      ],
    }),
    block("a-bo", 2, "condicional", ["o-red"], ["d-ret"], ["6", "6"], {
      doubts: [
        {
          id: "q",
          analysisId: "a-bo",
          blockId: "a-bo-2",
          code: "LAB",
          message: "Sin laboratorio",
          sourceUrl: null,
        },
      ],
    }),
    block("a-bo", 3, "recomendada", ["o-so"], ["d-sis"], ["6", "6"]),
  ],
  "2026-12-02T10:00:00Z",
);
const brno = analysis(
  "a-br",
  "br",
  "needs_review",
  [block("a-br", 1, "condicional", ["o-est"], ["d-pro"], ["6", "5"])],
  "2026-12-01T10:00:00Z",
);

const offer = {
  offerId: "A",
  callId: "call",
  callTitle: "Convocatoria A",
  applicationOpensAt: null,
  applicationClosesAt: null,
  callSourceUrl: "https://example.test/a",
  callSourceQuote: "Convocatoria A.",
  callDeadlines: [
    {
      key: "la",
      label: "Learning Agreement",
      startsAt: null,
      endsAt: "2026-12-13",
      sourceUrl: "https://example.test/c",
      sourceQuote: "Hasta el 13 de diciembre.",
    },
  ],
};
const saved = (id: string, name: string, country: string, at: number) => ({
  interest: {
    destinationInstitutionId: id,
    offerId: null,
    priority: null,
    createdAt: new Date(2026, 10, at),
  },
  institution: { id, code: id.toUpperCase(), name, country },
});
const places = (...list: ReturnType<typeof saved>[]) => ({
  interests: list.map((p) => p.interest),
  institutions: list.map((p) => p.institution),
});

const base: World = {
  now: NOW,
  query: {},
  context: {
    id: "ctx",
    updatedAt: new Date("2026-11-10T10:00:00Z"),
    academicYear: "2026-27",
    period: "S2",
    languages: [],
    originCourseIds: COURSES.map((c) => c.courseId),
  },
  originEditions: COURSES,
  ...places(
    saved("bo", "Bolonia (demostración)", "IT", 1),
    saved("br", "Brno (demostración)", "CZ", 2),
    saved("lo", "Łódź (demostración)", "PL", 3),
    saved("dr", "Dresde (demostración)", "DE", 4),
  ),
  screening: [
    {
      destinationInstitutionId: "bo",
      coverage: { status: "disponible" },
      offers: [offer],
    },
    {
      destinationInstitutionId: "dr",
      coverage: { status: "parcial" },
      offers: [],
    },
  ],
  analyses: [
    bologna,
    brno,
    analysis("a-lo", "lo", "running", [], "2026-12-03T10:00:00Z"),
  ],
  editions: [
    edition("sl", "Statistical Learning", "12", "d"),
    edition("ret", "Reti di Calcolatori", "6", "d"),
    edition("sis", "Sistemi Operativi", "6", "d"),
    edition("pro", "Probability and Statistics", "5", "d"),
  ],
  fragments: [
    {
      id: "f-origin",
      extractionId: "x-o-est",
      sourceUrl: "https://example.test/o",
    },
    {
      id: "f-dest",
      extractionId: "x-d-sl",
      sourceUrl: "https://example.test/d",
    },
  ],
  drafts: [],
  versions: [],
  provenTotals: new Map(
    ["a-bo", "a-br"].map((id) => [id, { credits: "30", system: "ECTS" }]),
  ),
};

const alike = [
  edition("mic", "Microeconomía"),
  edition("ino", "Química Inorgánica"),
  edition("est1", "Estadística II"),
];

const mixed = [
  edition("bio", "Biología Celular"),
  edition("his", "Historia de España"),
  edition("fis", "Física Cuántica"),
  edition("pen", "Derecho Penal I"),
  edition("con", "Contabilidad Financiera"),
];
const inputEditionIds = mixed.map((c) => c.editionId);

export const WORLDS = {
  /** Bolonia up to date, Brno to review, Łódź running, Dresde without any. */
  base,
  /** With two of the five courses already in the proposal for Bolonia. */
  started: {
    ...base,
    drafts: [
      {
        id: "dr",
        destinationInstitutionId: "bo",
        revision: 1,
        title: "Bolonia",
        updatedAt: new Date("2026-12-03T10:00:00Z"),
        blocks: [
          {
            analysisId: null,
            originItems: ["red", "so"].map((courseId) => ({
              courseId,
              editionId: `o-${courseId}`,
              title: courseId,
            })),
            destinationItems: [],
          },
        ],
      },
    ] as unknown as World["drafts"],
  },
  /** Everything is joined, one of them with the guide of another year. */
  oldGuide: {
    ...base,
    drafts: [
      {
        id: "dr",
        destinationInstitutionId: "bo",
        revision: 1,
        title: "Bolonia",
        updatedAt: new Date("2026-12-03T10:00:00Z"),
        blocks: [
          {
            analysisId: null,
            originItems: COURSES.map(({ courseId }, i) => ({
              courseId,
              editionId: i === 0 ? `old-${courseId}` : `o-${courseId}`,
              title: courseId,
            })),
            destinationItems: [],
          },
        ],
      },
    ] as unknown as World["drafts"],
  },
  /** The courses were chosen again after every analysis. */
  previous: {
    ...base,
    context: {
      ...base.context,
      updatedAt: new Date("2026-12-03T12:00:00Z"),
    } as World["context"],
    provenTotals: new Map(),
  },
  /** Bolonia without the automatic reading. */
  partial: {
    ...base,
    analyses: [
      {
        ...bologna,
        isPartial: true,
        blocks: bologna.blocks
          .slice(1)
          .map((b) => ({ ...b, status: "sin_evaluar" as const })),
      },
    ],
  },
  /** Names that are one letter or one prefix away from others. */
  alike: {
    ...base,
    context: {
      ...base.context,
      originCourseIds: alike.map((c) => c.courseId),
    } as World["context"],
    originEditions: alike,
    ...places(
      saved("si", "Università di Siena", "IT", 1),
      saved("lu", "Politechnika Lubelska Lublin", "PL", 2),
      saved("pa", "Università di Parma", "IT", 3),
    ),
    screening: [
      {
        destinationInstitutionId: "si",
        coverage: { status: "disponible" },
        offers: [offer],
      },
    ],
    analyses: [],
    provenTotals: new Map(),
  },
  /** Other studies, and two universities in the same city. */
  cities: {
    ...base,
    context: {
      ...base.context,
      originCourseIds: mixed.map((c) => c.courseId),
    } as World["context"],
    originEditions: mixed,
    ...places(
      saved("lis", "Universidade de Lisboa", "PT", 1),
      saved("nov", "Universidade NOVA de Lisboa", "PT", 2),
      saved("leu", "KU Leuven", "BE", 3),
      saved("tur", "University of Turku", "FI", 4),
    ),
    screening: [
      {
        destinationInstitutionId: "leu",
        coverage: { status: "disponible" },
        offers: [offer],
      },
    ],
    analyses: [
      {
        ...analysis(
          "a-leu",
          "leu",
          "completed",
          [
            block("a-leu", 1, "recomendada", ["o-bio"], ["d-cel"], ["6", "6"]),
            block("a-leu", 2, "condicional", ["o-pen"], ["d-law"], ["6", "6"]),
          ],
          "2026-12-02T10:00:00Z",
        ),
        inputEditionIds,
      },
    ],
    editions: [
      edition("cel", "Cell Biology", "6", "d"),
      edition("law", "Criminal Law", "6", "d"),
    ],
    fragments: [],
    provenTotals: new Map([["a-leu", { credits: "30", system: "ECTS" }]]),
  },
} satisfies Record<string, World>;
