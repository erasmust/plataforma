import type { EditionSnapshotRecord } from "@ea/catalog";
import type { Actor } from "@ea/identity";
import type { FragmentSnapshotRecord } from "@ea/sources";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  editionOwnsFragment,
  hasUniqueEditionIdsPerSide,
  isLiteralQuoteOfFragment,
  normalizeUuid,
  validateProposalEvidence,
} from "./proposal-evidence.ts";
import { renderProposalPdf } from "./proposal-pdf.ts";
import { renderReadableProposalPdf } from "./proposal-pdf-readable.ts";
import { readText } from "./proposal-pdf-reader-fixture.ts";
import {
  PROPOSAL_RECOMMENDATION_NOTICE,
  PROPOSAL_UNOFFICIAL_MARK,
  type ProposalBlock,
  type ProposalBlockItem,
  type ProposalSnapshot,
} from "./proposal-types.ts";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  listInstitutionsByIds: vi.fn(),
  listRulesByIds: vi.fn(),
  listEditionSnapshotsByIds: vi.fn(),
  listFragmentsByIds: vi.fn(),
  recordAuditEvent: vi.fn(),
}));

vi.mock("@ea/db", () => ({ getDb: mocks.getDb }));
// The account exists: integration tests cover the lock with PostgreSQL.
vi.mock("@ea/identity", async (original) => ({
  ...(await original<typeof import("@ea/identity")>()),
  lockAccountForWrite: vi.fn().mockResolvedValue(true),
}));
vi.mock("@ea/institutions", () => ({
  listInstitutionsByIds: mocks.listInstitutionsByIds,
  listRulesByIds: mocks.listRulesByIds,
}));
vi.mock("@ea/catalog", () => ({
  listEditionSnapshotsByIds: mocks.listEditionSnapshotsByIds,
}));
vi.mock("@ea/sources", () => ({
  listFragmentsByIds: mocks.listFragmentsByIds,
}));
vi.mock("@ea/audit", () => ({
  recordAuditEvent: mocks.recordAuditEvent,
}));

const { saveProposalDraft } = await import("./proposal-drafts.ts");
const { getProposalVersion, listProposalVersions, saveProposalVersion } =
  await import("./proposal-versions.ts");

function uid(n: number): string {
  return `11111111-2222-4333-8444-${n.toString(16).padStart(12, "0")}`;
}

const ORIGIN_INST_ID = uid(1);
const DEST_INST_ID = uid(2);
const OTHER_INST_ID = uid(3);
const RULE_ID = uid(4);
const ANALYSIS_ID = uid(5);
const DRAFT_ID = uid(6);
const VERSION_ID = uid(7);
const SHA256 = "a".repeat(64);
const CAPTURED_AT = new Date("2026-09-10T10:00:00.000Z");

type SyntheticEdition = {
  edition: EditionSnapshotRecord;
  fragments: Record<
    "code" | "title" | "credits" | "contents" | "learningOutcomes" | "section",
    FragmentSnapshotRecord
  >;
};

function makeSyntheticEdition(
  seed: number,
  institutionId: string,
  code: string,
  title: string,
  creditsValue: string,
  contents: string,
  outcomes: string,
): SyntheticEdition {
  const editionId = uid(seed);
  const courseId = uid(seed + 100);
  const extractionId = uid(seed + 200);
  const captureId = uid(seed + 300);
  const sourceUrl = `https://guides.example.test/${code.toLowerCase()}`;

  const mkFrag = (
    offset: number,
    field: FragmentSnapshotRecord["field"],
    text: string,
  ): FragmentSnapshotRecord => ({
    id: uid(seed + 400 + offset),
    extractionId,
    captureId,
    field,
    orderIndex: offset,
    text,
    locator: {
      page: 1,
      section: field,
      selector: `#${field}`,
      startOffset: 0,
      endOffset: text.length,
    },
    sourceUrl,
    capturedAt: CAPTURED_AT,
    textFingerprint: SHA256,
  });

  const fragments = {
    code: mkFrag(1, "code", code),
    title: mkFrag(2, "title", title),
    credits: mkFrag(3, "credits", `${creditsValue} ECTS`),
    contents: mkFrag(4, "contents", contents),
    learningOutcomes: mkFrag(5, "learningOutcomes", outcomes),
    section: mkFrag(6, "section", `Sección general de ${title}`),
  };

  const edition: EditionSnapshotRecord = {
    editionId,
    courseId,
    institutionId,
    code,
    title,
    academicYear: "2026-27",
    creditsValue,
    creditsSystem: "ECTS",
    periodRaw: "Primer semestre",
    periodNormalized: "S1",
    languages: ["Español"],
    extractionId,
    status: "published",
    publishedAt: CAPTURED_AT,
    sourceUrl,
    capturedAt: CAPTURED_AT,
    fieldFragmentRefs: {
      code: [fragments.code.id],
      title: [fragments.title.id],
      credits: [fragments.credits.id],
      contents: [fragments.contents.id],
      learningOutcomes: [fragments.learningOutcomes.id],
    },
  };

  return { edition, fragments };
}

function itemOf(
  ed: EditionSnapshotRecord,
  overrides: Partial<ProposalBlockItem> = {},
): ProposalBlockItem {
  return {
    editionId: ed.editionId,
    courseId: ed.courseId,
    code: ed.code,
    title: ed.title,
    creditsValue: ed.creditsValue,
    creditsSystem: ed.creditsSystem,
    period: ed.periodNormalized,
    academicYear: ed.academicYear,
    sourceUrl: ed.sourceUrl,
    sourceDate: ed.capturedAt?.toISOString() ?? null,
    extractionId: ed.extractionId,
    ...overrides,
  };
}

function manualItem(
  code: string,
  title: string,
  creditsValue = "3",
): ProposalBlockItem {
  return {
    editionId: null,
    courseId: null,
    code,
    title,
    creditsValue,
    creditsSystem: "ECTS",
    period: "S1",
    academicYear: "2026-27",
    sourceUrl: `https://manual.example.test/${code.toLowerCase()}`,
    sourceDate: "2026-09-01",
    extractionId: null,
  };
}

const orig1 = makeSyntheticEdition(
  1000,
  ORIGIN_INST_ID,
  "ALG-101",
  "Algoritmos I",
  "4.5",
  "Grafos dirigidos, árboles generadores y programación dinámica.",
  "Diseñar algoritmos voraces y demostrar su corrección.",
);
const orig2 = makeSyntheticEdition(
  2000,
  ORIGIN_INST_ID,
  "EST-102",
  "Estructuras de Datos",
  "4.5",
  "Tablas hash, montículos binarios y árboles balanceados.",
  "Elegir estructuras de datos según coste asintótico.",
);
const dest1 = makeSyntheticEdition(
  3000,
  DEST_INST_ID,
  "CS-201",
  "Algorithms and Data Structures v1",
  "6",
  "Directed graphs, dynamic programming and balanced search trees.",
  "Analyse time complexity of graph algorithms.",
);
const dest1V2 = makeSyntheticEdition(
  4000,
  DEST_INST_ID,
  "CS-201",
  "Algorithms and Data Structures v2",
  "6",
  "Flow networks, amortized analysis and randomized algorithms.",
  "Implement randomized data structures.",
);
const dest2 = makeSyntheticEdition(
  5000,
  DEST_INST_ID,
  "CS-202",
  "Discrete Optimization",
  "3",
  "Linear programming, simplex method and duality.",
  "Formulate combinatorial optimization models.",
);
const foreignEd = makeSyntheticEdition(
  6000,
  OTHER_INST_ID,
  "EXT-999",
  "External Course",
  "6",
  "External syllabus text.",
  "External outcome text.",
);

const allEditions = [orig1, orig2, dest1, dest1V2, dest2, foreignEd];
const editionsById = new Map(
  allEditions.map((entry) => [
    normalizeUuid(entry.edition.editionId),
    entry.edition,
  ]),
);
const fragmentsById = new Map(
  allEditions.flatMap((entry) =>
    Object.values(entry.fragments).map((frag) => [
      normalizeUuid(frag.id),
      frag,
    ]),
  ),
);
const institutionIds = new Set([ORIGIN_INST_ID, DEST_INST_ID]);
const ruleIdsFound = new Set([RULE_ID]);

function validate(blocks: ProposalBlock[]) {
  return validateProposalEvidence({
    originInstitutionId: ORIGIN_INST_ID,
    destinationInstitutionId: DEST_INST_ID,
    blocks,
    institutionIds,
    editionsById,
    ruleIdsFound,
    fragmentsById,
  });
}

describe("proposal evidence validation (I2-10, #411)", () => {
  it("detects duplicate editions per side within and across blocks, including equivalent UUID casings", () => {
    const baseBlock: ProposalBlock = {
      id: "b1",
      status: "recomendada",
      originItems: [itemOf(orig1.edition)],
      destinationItems: [itemOf(dest1.edition)],
      analysisId: null,
      ruleIds: [],
      citations: [],
      notes: null,
    };

    expect(hasUniqueEditionIdsPerSide([baseBlock])).toBe(true);

    // Repeated origin edition inside a 2:1 block (uppercase vs lowercase).
    expect(
      validate([
        {
          ...baseBlock,
          originItems: [
            itemOf(orig1.edition),
            itemOf(orig1.edition, {
              editionId: orig1.edition.editionId.toUpperCase(),
            }),
          ],
        },
      ]),
    ).toEqual({ ok: false, error: "invalid" });

    // Repeated destination edition across two blocks (uppercase vs lowercase).
    expect(
      validate([
        baseBlock,
        {
          ...baseBlock,
          id: "b2",
          originItems: [itemOf(orig2.edition)],
          destinationItems: [
            itemOf(dest1.edition, {
              editionId: dest1.edition.editionId.toUpperCase(),
            }),
          ],
        },
      ]),
    ).toEqual({ ok: false, error: "invalid" });

    // Repeated origin edition across two blocks.
    expect(
      validate([
        baseBlock,
        {
          ...baseBlock,
          id: "b2",
          originItems: [
            itemOf(orig1.edition, {
              editionId: orig1.edition.editionId.toUpperCase(),
            }),
          ],
          destinationItems: [itemOf(dest2.edition)],
        },
      ]),
    ).toEqual({ ok: false, error: "invalid" });
  });

  it("validates N:M blocks with literal quotes from origin and destination editions and equivalent UUIDs", () => {
    const nmBlock: ProposalBlock = {
      id: "nm-2-2",
      status: "recomendada",
      originItems: [
        itemOf(orig1.edition, {
          editionId: orig1.edition.editionId.toUpperCase(),
        }),
        itemOf(orig2.edition),
      ],
      destinationItems: [
        itemOf(dest1.edition),
        itemOf(dest2.edition, {
          editionId: dest2.edition.editionId.toUpperCase(),
        }),
      ],
      analysisId: ANALYSIS_ID.toUpperCase(),
      ruleIds: [RULE_ID.toUpperCase()],
      citations: [
        {
          fragmentId: orig1.fragments.contents.id.toUpperCase(),
          quote: "programación dinámica",
          sourceUrl: orig1.fragments.contents.sourceUrl,
          capturedAt: CAPTURED_AT.toISOString(),
          locator: "Contenidos",
          textFingerprint: SHA256,
        },
        {
          fragmentId: orig2.fragments.learningOutcomes.id,
          quote: "coste asintótico",
          sourceUrl: orig2.fragments.learningOutcomes.sourceUrl,
          capturedAt: CAPTURED_AT.toISOString(),
          locator: "Resultados",
          textFingerprint: SHA256,
        },
        {
          fragmentId: dest1.fragments.contents.id,
          quote: "Directed graphs, dynamic programming",
          sourceUrl: dest1.fragments.contents.sourceUrl,
          capturedAt: CAPTURED_AT.toISOString(),
          locator: "Syllabus",
          textFingerprint: SHA256,
        },
        {
          fragmentId: dest2.fragments.credits.id,
          quote: "3 ECTS",
          sourceUrl: dest2.fragments.credits.sourceUrl,
          capturedAt: CAPTURED_AT.toISOString(),
          locator: "Credits",
          textFingerprint: SHA256,
        },
        {
          fragmentId: dest2.fragments.code.id,
          quote: "CS-202",
          sourceUrl: dest2.fragments.code.sourceUrl,
          capturedAt: CAPTURED_AT.toISOString(),
          locator: "Code",
          textFingerprint: SHA256,
        },
        {
          // Manual citation without fragment remains allowed alongside catalog citations.
          fragmentId: null,
          quote: "Anotación manual con enlace a guía pública.",
          sourceUrl: "https://guides.example.test/manual-note",
          capturedAt: null,
          locator: null,
          textFingerprint: null,
        },
      ],
      notes: "Bloque 2:2 sintético.",
    };

    expect(validate([nmBlock])).toEqual({ ok: true });
  });

  it("rejects stale fragments after substituting an edition and accepts updated evidence", () => {
    // Substituting dest1 -> dest1V2 (or dest2) while keeping dest1's fragment fails.
    const staleAfterSuperseded: ProposalBlock = {
      id: "b-sub",
      status: "condicional",
      originItems: [itemOf(orig1.edition)],
      destinationItems: [itemOf(dest1V2.edition)],
      analysisId: null,
      ruleIds: [],
      citations: [
        {
          fragmentId: dest1.fragments.contents.id,
          quote: "Directed graphs, dynamic programming",
          sourceUrl: dest1.fragments.contents.sourceUrl,
          capturedAt: CAPTURED_AT.toISOString(),
          locator: null,
          textFingerprint: SHA256,
        },
      ],
      notes: null,
    };
    expect(validate([staleAfterSuperseded])).toEqual({
      ok: false,
      error: "reference",
    });

    const staleAfterCourseSwap: ProposalBlock = {
      ...staleAfterSuperseded,
      destinationItems: [itemOf(dest2.edition)],
    };
    expect(validate([staleAfterCourseSwap])).toEqual({
      ok: false,
      error: "reference",
    });

    // Updating the citation to dest1V2's own fragment with literal text succeeds.
    expect(
      validate([
        {
          ...staleAfterSuperseded,
          citations: [
            {
              fragmentId: dest1V2.fragments.contents.id,
              quote: "Flow networks, amortized analysis",
              sourceUrl: dest1V2.fragments.contents.sourceUrl,
              capturedAt: CAPTURED_AT.toISOString(),
              locator: null,
              textFingerprint: SHA256,
            },
          ],
        },
      ]),
    ).toEqual({ ok: true });

    // Replacing a catalog edition with a manual item rejects leftover catalog fragmentId,
    // while switching to a manual citation without fragment succeeds.
    const manualWithLeftoverFragment: ProposalBlock = {
      ...staleAfterSuperseded,
      originItems: [manualItem("M-ORIG", "Origen manual")],
      destinationItems: [manualItem("M-DEST", "Destino manual")],
    };
    expect(validate([manualWithLeftoverFragment])).toEqual({
      ok: false,
      error: "reference",
    });
    expect(
      validate([
        {
          ...manualWithLeftoverFragment,
          citations: [
            {
              fragmentId: null,
              quote: "Cita manual sin fragmento tras sustitución manual.",
              sourceUrl: "https://manual.example.test/m-dest",
              capturedAt: null,
              locator: null,
              textFingerprint: null,
            },
          ],
        },
      ]),
    ).toEqual({ ok: true });
  });

  it("enforces exact block edition, extraction, field binding and verbatim literal quote", () => {
    // Cross-block fragment: block 1 cites a fragment belonging only to block 2.
    expect(
      validate([
        {
          id: "b1",
          status: "recomendada",
          originItems: [itemOf(orig1.edition)],
          destinationItems: [itemOf(dest1.edition)],
          analysisId: null,
          ruleIds: [],
          citations: [
            {
              fragmentId: dest2.fragments.contents.id,
              quote: "Linear programming",
              sourceUrl: dest2.fragments.contents.sourceUrl,
              capturedAt: CAPTURED_AT.toISOString(),
              locator: null,
              textFingerprint: SHA256,
            },
          ],
          notes: null,
        },
        {
          id: "b2",
          status: "recomendada",
          originItems: [itemOf(orig2.edition)],
          destinationItems: [itemOf(dest2.edition)],
          analysisId: null,
          ruleIds: [],
          citations: [],
          notes: null,
        },
      ]),
    ).toEqual({ ok: false, error: "reference" });

    // Section fragment from the same extraction is NOT bound in fieldFragmentRefs.
    expect(editionOwnsFragment(dest1.edition, dest1.fragments.section)).toBe(
      false,
    );
    expect(
      validate([
        {
          id: "b-section",
          status: "recomendada",
          originItems: [itemOf(orig1.edition)],
          destinationItems: [itemOf(dest1.edition)],
          analysisId: null,
          ruleIds: [],
          citations: [
            {
              fragmentId: dest1.fragments.section.id,
              quote: dest1.fragments.section.text,
              sourceUrl: dest1.fragments.section.sourceUrl,
              capturedAt: CAPTURED_AT.toISOString(),
              locator: null,
              textFingerprint: SHA256,
            },
          ],
          notes: null,
        },
      ]),
    ).toEqual({ ok: false, error: "reference" });

    // Fragment listed under the wrong field key in fieldFragmentRefs fails.
    expect(
      editionOwnsFragment(
        {
          extractionId: dest1.edition.extractionId,
          fieldFragmentRefs: { title: [dest1.fragments.contents.id] },
        },
        dest1.fragments.contents,
      ),
    ).toBe(false);

    // Fragment listed under matching field key but belonging to another extraction fails.
    expect(
      editionOwnsFragment(
        {
          extractionId: dest1V2.edition.extractionId,
          fieldFragmentRefs: { contents: [dest1.fragments.contents.id] },
        },
        dest1.fragments.contents,
      ),
    ).toBe(false);

    // Same extraction and matching field, but fragmentId not listed in fieldFragmentRefs fails.
    expect(
      editionOwnsFragment(
        {
          extractionId: dest1.edition.extractionId,
          fieldFragmentRefs: { contents: [uid(9999)] },
        },
        dest1.fragments.contents,
      ),
    ).toBe(false);

    // Equivalent uppercase UUIDs in extractionId and fieldFragmentRefs pass.
    expect(
      editionOwnsFragment(
        {
          extractionId: dest1.edition.extractionId.toUpperCase(),
          fieldFragmentRefs: {
            contents: [dest1.fragments.contents.id.toUpperCase()],
          },
        },
        dest1.fragments.contents,
      ),
    ).toBe(true);

    // Literal quote verification rejects paraphrases, case drift, and vacuous punctuation.
    expect(
      isLiteralQuoteOfFragment(
        "dynamic programming",
        dest1.fragments.contents.text,
      ),
    ).toBe(true);
    expect(
      isLiteralQuoteOfFragment(
        "Dynamic programming",
        dest1.fragments.contents.text,
      ),
    ).toBe(false);
    expect(isLiteralQuoteOfFragment(".", dest1.fragments.contents.text)).toBe(
      false,
    );
    expect(isLiteralQuoteOfFragment("   ", dest1.fragments.contents.text)).toBe(
      false,
    );
    expect(isLiteralQuoteOfFragment("\u200b", "foo\u200bbar")).toBe(false);

    expect(
      validate([
        {
          id: "b-paraphrase",
          status: "recomendada",
          originItems: [itemOf(orig1.edition)],
          destinationItems: [itemOf(dest1.edition)],
          analysisId: null,
          ruleIds: [],
          citations: [
            {
              fragmentId: dest1.fragments.contents.id,
              quote: "Dynamic programming and trees (paraphrased)",
              sourceUrl: dest1.fragments.contents.sourceUrl,
              capturedAt: CAPTURED_AT.toISOString(),
              locator: null,
              textFingerprint: SHA256,
            },
          ],
          notes: null,
        },
      ]),
    ).toEqual({ ok: false, error: "reference" });
  });
});

describe("proposal draft and version service orchestration (I2-10, #411)", () => {
  const actor: Actor = {
    kind: "user",
    userId: "synthetic-student-411",
    mfaEnabled: false,
    memberships: [
      {
        role: "student",
        scopeType: "global",
        scopeId: null,
        validFrom: new Date("2025-01-01T00:00:00.000Z"),
        validUntil: null,
        revokedAt: null,
      },
    ],
  };

  const now = new Date("2026-10-20T12:00:00.000Z");

  const originInstRow = {
    id: ORIGIN_INST_ID,
    code: "ORIG-411",
    name: "Universidad Origen Sintética",
    country: "España",
    website: "https://orig.example.test",
    erasmusCode: "E MADRID99",
    sourceUrl: "https://orig.example.test/inst",
    sourceQuote: "Institución pública sintética de origen.",
  };
  const destInstRow = {
    id: DEST_INST_ID,
    code: "DEST-411",
    name: "Universidad Destino Sintética",
    country: "Noruega",
    website: "https://dest.example.test",
    erasmusCode: "N BERGEN99",
    sourceUrl: "https://dest.example.test/inst",
    sourceQuote: "Institución pública sintética de destino.",
  };
  const ruleRow = {
    id: RULE_ID,
    institutionId: ORIGIN_INST_ID,
    centreId: null,
    degreeId: null,
    studyPlanId: null,
    previousId: null,
    type: "block_credits",
    status: "published" as const,
    validFrom: "2026-09-01",
    validUntil: null,
    params: { system: "ECTS", tolerance: "1" },
    sourceUrl: "https://orig.example.test/rule",
    sourceQuote: "Diferencia máxima de 1 ECTS.",
  };

  function makeSelectChain(rows: unknown[]) {
    const chain = {
      from: vi.fn(),
      where: vi.fn(),
      orderBy: vi.fn(),
    };
    chain.from.mockReturnValue(chain);
    chain.where.mockReturnValue(
      Object.assign(Promise.resolve(rows), {
        orderBy: vi.fn().mockResolvedValue(rows),
        for: vi.fn().mockResolvedValue(rows),
      }),
    );
    return chain;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.recordAuditEvent.mockResolvedValue(undefined);
    mocks.listInstitutionsByIds.mockImplementation(async (ids: string[]) => {
      const wanted = new Set(ids.map(normalizeUuid));
      return [originInstRow, destInstRow].filter((inst) =>
        wanted.has(normalizeUuid(inst.id)),
      );
    });
    mocks.listRulesByIds.mockImplementation(async (ids: string[]) => {
      const wanted = new Set(ids.map(normalizeUuid));
      return wanted.has(RULE_ID) ? [ruleRow] : [];
    });
    mocks.listEditionSnapshotsByIds.mockImplementation(
      async (ids: string[]) => {
        const wanted = new Set(ids.map(normalizeUuid));
        return allEditions
          .map((e) => e.edition)
          .filter((ed) => wanted.has(normalizeUuid(ed.editionId)));
      },
    );
    mocks.listFragmentsByIds.mockImplementation(async (ids: string[]) => {
      const wanted = new Set(ids.map(normalizeUuid));
      return [...fragmentsById.values()].filter((frag) =>
        wanted.has(normalizeUuid(frag.id)),
      );
    });
  });

  it("rejects draft saves with stale fragments or repeated editions without mutating stored rows", async () => {
    const updateMock = vi.fn();
    const existingDraft = {
      id: DRAFT_ID,
      userId: actor.userId,
      originInstitutionId: ORIGIN_INST_ID,
      destinationInstitutionId: DEST_INST_ID,
      academicYear: "2026-27",
      period: "S1" as const,
      title: "Propuesta sintética",
      revision: 1,
      blocks: [],
      doubts: [],
      createdAt: now,
      updatedAt: now,
    };

    const tx = {
      select: vi.fn(() => makeSelectChain([existingDraft])),
      update: updateMock,
    };
    mocks.getDb.mockReturnValue({
      transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    });

    // 1. Repeated destination edition returns "invalid" without writing to DB.
    const dupRes = await saveProposalDraft(
      actor,
      {
        academicYear: "2026-27",
        period: "S1",
        title: "Propuesta con edición repetida",
        expectedRevision: 1,
        blocks: [
          {
            id: "b1",
            status: "recomendada",
            originItems: [itemOf(orig1.edition)],
            destinationItems: [itemOf(dest1.edition)],
          },
          {
            id: "b2",
            status: "recomendada",
            originItems: [itemOf(orig2.edition)],
            destinationItems: [
              itemOf(dest1.edition, {
                editionId: dest1.edition.editionId.toUpperCase(),
              }),
            ],
          },
        ],
      },
      { draftId: DRAFT_ID, now },
    );
    expect(dupRes).toEqual({ ok: false, error: "invalid" });
    expect(updateMock).not.toHaveBeenCalled();

    // 2. Substituted edition keeping the old fragment returns "reference" without writing.
    const staleRes = await saveProposalDraft(
      actor,
      {
        academicYear: "2026-27",
        period: "S1",
        title: "Propuesta con cita de edición sustituida",
        expectedRevision: 1,
        blocks: [
          {
            id: "b1",
            status: "recomendada",
            originItems: [itemOf(orig1.edition)],
            destinationItems: [itemOf(dest1V2.edition)],
            citations: [
              {
                fragmentId: dest1.fragments.contents.id,
                quote: "Directed graphs, dynamic programming",
                sourceUrl: dest1.fragments.contents.sourceUrl,
              },
            ],
          },
        ],
      },
      { draftId: DRAFT_ID, now },
    );
    expect(staleRes).toEqual({ ok: false, error: "reference" });
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("blocks new versions from legacy invalid drafts while preserving idempotent replay and historical version reads", async () => {
    const legacyBlocksWithDuplicate: ProposalBlock[] = [
      {
        id: "b1",
        status: "recomendada",
        originItems: [itemOf(orig1.edition)],
        destinationItems: [itemOf(dest1.edition)],
        analysisId: null,
        ruleIds: [],
        citations: [],
        notes: null,
      },
      {
        id: "b2",
        status: "recomendada",
        originItems: [itemOf(orig2.edition)],
        destinationItems: [
          itemOf(dest1.edition, {
            editionId: dest1.edition.editionId.toUpperCase(),
          }),
        ],
        analysisId: null,
        ruleIds: [],
        citations: [],
        notes: null,
      },
    ];

    const legacyBlocksWithStaleFragment: ProposalBlock[] = [
      {
        id: "b1",
        status: "recomendada",
        originItems: [itemOf(orig1.edition)],
        destinationItems: [itemOf(dest1V2.edition)],
        analysisId: null,
        ruleIds: [],
        citations: [
          {
            fragmentId: dest1.fragments.contents.id,
            quote: "Directed graphs, dynamic programming",
            sourceUrl: dest1.fragments.contents.sourceUrl,
            capturedAt: CAPTURED_AT.toISOString(),
            locator: null,
            textFingerprint: SHA256,
          },
        ],
        notes: null,
      },
    ];

    const historicalSnapshot: ProposalSnapshot = {
      schemaVersion: 1,
      unofficialMark: PROPOSAL_UNOFFICIAL_MARK,
      notice: PROPOSAL_RECOMMENDATION_NOTICE,
      savedAt: "2026-10-01T10:00:00.000Z",
      originInstitution: originInstRow,
      destinationInstitution: destInstRow,
      academicYear: "2026-27",
      period: "S1",
      title: "Versión histórica previa a #411",
      blocks: legacyBlocksWithDuplicate,
      editions: [],
      rules: [],
      analyses: [],
      fragments: [],
      doubts: [],
    };
    const historicalVersionRow = {
      id: VERSION_ID,
      draftId: DRAFT_ID,
      userId: actor.userId,
      originInstitutionId: ORIGIN_INST_ID,
      destinationInstitutionId: DEST_INST_ID,
      versionNumber: 1,
      idempotencyKey: "legacy-v1-key",
      snapshot: historicalSnapshot,
      createdAt: new Date("2026-10-01T10:00:00.000Z"),
    };

    const insertMock = vi.fn();

    // Case A: Creating a NEW version from a legacy draft with duplicated editions fails ("invalid").
    const legacyDupDraft = {
      id: DRAFT_ID,
      userId: actor.userId,
      originInstitutionId: ORIGIN_INST_ID,
      destinationInstitutionId: DEST_INST_ID,
      academicYear: "2026-27",
      period: "S1" as const,
      title: "Borrador heredado con duplicado",
      revision: 3,
      blocks: legacyBlocksWithDuplicate,
      doubts: [],
      createdAt: now,
      updatedAt: now,
    };
    const txDup = {
      select: vi
        .fn()
        .mockReturnValueOnce(makeSelectChain([legacyDupDraft]))
        .mockReturnValueOnce(makeSelectChain([]))
        .mockReturnValueOnce(makeSelectChain([]))
        // The context and the draft, locked.
        .mockReturnValueOnce(makeSelectChain([]))
        .mockReturnValueOnce(makeSelectChain([legacyDupDraft])),
      execute: vi.fn().mockResolvedValue(undefined),
      insert: insertMock,
    };
    mocks.getDb.mockReturnValue({
      transaction: vi.fn(async (fn: (t: typeof txDup) => unknown) => fn(txDup)),
    });
    expect(
      await saveProposalVersion(
        actor,
        DRAFT_ID,
        { idempotencyKey: "new-v2-dup", expectedRevision: 3 },
        now,
      ),
    ).toEqual({ ok: false, error: "invalid" });
    expect(insertMock).not.toHaveBeenCalled();

    // Case B: Creating a NEW version from a legacy draft with stale fragment fails ("reference").
    const legacyStaleDraft = {
      ...legacyDupDraft,
      blocks: legacyBlocksWithStaleFragment,
    };
    const txStale = {
      select: vi
        .fn()
        .mockReturnValueOnce(makeSelectChain([legacyStaleDraft]))
        .mockReturnValueOnce(makeSelectChain([]))
        .mockReturnValueOnce(makeSelectChain([]))
        // The context and the draft, locked.
        .mockReturnValueOnce(makeSelectChain([]))
        .mockReturnValueOnce(makeSelectChain([legacyStaleDraft])),
      execute: vi.fn().mockResolvedValue(undefined),
      insert: insertMock,
    };
    mocks.getDb.mockReturnValue({
      transaction: vi.fn(async (fn: (t: typeof txStale) => unknown) =>
        fn(txStale),
      ),
    });
    expect(
      await saveProposalVersion(
        actor,
        DRAFT_ID,
        { idempotencyKey: "new-v2-stale", expectedRevision: 3 },
        now,
      ),
    ).toEqual({ ok: false, error: "reference" });
    expect(insertMock).not.toHaveBeenCalled();

    // Case C: Idempotent replay of the ALREADY-SAVED historical version succeeds
    // even when called with an uppercase draftId and even though the draft has legacy data.
    const txReplay = {
      select: vi
        .fn()
        .mockReturnValueOnce(makeSelectChain([legacyDupDraft]))
        .mockReturnValueOnce(makeSelectChain([historicalVersionRow])),
      execute: vi.fn(),
      insert: insertMock,
    };
    mocks.getDb.mockReturnValue({
      transaction: vi.fn(async (fn: (t: typeof txReplay) => unknown) =>
        fn(txReplay),
      ),
    });
    const replayed = await saveProposalVersion(
      actor,
      DRAFT_ID.toUpperCase(),
      { idempotencyKey: "legacy-v1-key", expectedRevision: 2 },
      now,
    );
    expect(replayed).toEqual({
      ok: true,
      version: historicalVersionRow,
      created: false,
    });
    expect(insertMock).not.toHaveBeenCalled();

    // Case D: Historical versions remain readable via getProposalVersion/listProposalVersions
    // and renderable to PDF without re-validation.
    mocks.getDb.mockReturnValue({
      select: vi.fn(() => makeSelectChain([historicalVersionRow])),
    });
    const readOne = await getProposalVersion(
      actor,
      VERSION_ID.toUpperCase(),
      now,
    );
    expect(readOne).toEqual({ ok: true, version: historicalVersionRow });

    const listed = await listProposalVersions(
      actor,
      { destinationInstitutionId: DEST_INST_ID.toUpperCase() },
      now,
    );
    expect(listed).toEqual({ ok: true, versions: [historicalVersionRow] });

    const pdf = renderProposalPdf(
      historicalVersionRow.snapshot,
      historicalVersionRow.versionNumber,
    );
    expect(Buffer.from(pdf).toString("latin1")).toContain(
      "Versión histórica previa a #411",
    );
  });

  it("canonicalizes equivalent UUIDs when freezing a valid N:M version", async () => {
    const nmDraft = {
      id: DRAFT_ID,
      userId: actor.userId,
      originInstitutionId: ORIGIN_INST_ID,
      destinationInstitutionId: DEST_INST_ID,
      academicYear: "2026-27",
      period: "S1" as const,
      title: "Propuesta N:M con UUID equivalentes",
      revision: 2,
      blocks: [
        {
          id: "bloque-nm",
          status: "recomendada" as const,
          originItems: [
            itemOf(orig1.edition, {
              editionId: orig1.edition.editionId.toUpperCase(),
            }),
            itemOf(orig2.edition),
          ],
          destinationItems: [
            itemOf(dest1.edition),
            itemOf(dest2.edition, {
              editionId: dest2.edition.editionId.toUpperCase(),
            }),
          ],
          analysisId: ANALYSIS_ID.toUpperCase(),
          ruleIds: [RULE_ID, RULE_ID.toUpperCase()],
          citations: [
            {
              fragmentId: dest1.fragments.contents.id.toUpperCase(),
              quote: "Directed graphs, dynamic programming",
              sourceUrl: "https://stale.example.test/ignored",
              capturedAt: null,
              locator: "Syllabus",
              textFingerprint: null,
            },
            {
              fragmentId: null,
              quote: "Cita manual conservada.",
              sourceUrl: "https://manual.example.test/ref",
              capturedAt: null,
              locator: null,
              textFingerprint: null,
            },
          ],
          notes: "N:M válido",
        },
      ],
      doubts: [],
      createdAt: now,
      updatedAt: now,
    };

    let insertedSnapshot: ProposalSnapshot | null = null;
    const tx = {
      select: vi
        .fn()
        .mockReturnValueOnce(makeSelectChain([nmDraft]))
        .mockReturnValueOnce(makeSelectChain([]))
        .mockReturnValueOnce(makeSelectChain([]))
        // The context and the draft, locked.
        .mockReturnValueOnce(makeSelectChain([]))
        .mockReturnValueOnce(makeSelectChain([nmDraft]))
        .mockReturnValueOnce(makeSelectChain([{ maxVersion: 0 }])),
      execute: vi.fn().mockResolvedValue(undefined),
      insert: vi.fn(() => ({
        values: vi.fn((vals: { snapshot: ProposalSnapshot }) => {
          insertedSnapshot = vals.snapshot;
          return {
            returning: vi.fn().mockResolvedValue([
              {
                id: VERSION_ID,
                draftId: DRAFT_ID,
                userId: actor.userId,
                originInstitutionId: ORIGIN_INST_ID,
                destinationInstitutionId: DEST_INST_ID,
                versionNumber: 1,
                idempotencyKey: "nm-v1",
                snapshot: vals.snapshot,
                createdAt: now,
              },
            ]),
          };
        }),
      })),
    };
    mocks.getDb.mockReturnValue({
      transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    });

    const saved = await saveProposalVersion(
      actor,
      DRAFT_ID.toUpperCase(),
      { idempotencyKey: "nm-v1", expectedRevision: 2 },
      now,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) throw new Error(saved.error);
    expect(saved.created).toBe(true);
    expect(insertedSnapshot).not.toBeNull();
    expect(saved.version.snapshot.editions).toHaveLength(4);
    expect(saved.version.snapshot.fragments).toHaveLength(1);
    expect(saved.version.snapshot.analyses).toEqual([
      { analysisId: ANALYSIS_ID, blockIds: ["bloque-nm"] },
    ]);
    expect(saved.version.snapshot.blocks[0]?.ruleIds).toEqual([RULE_ID]);
    expect(saved.version.snapshot.blocks[0]?.citations[0]).toMatchObject({
      fragmentId: dest1.fragments.contents.id,
      sourceUrl: dest1.fragments.contents.sourceUrl,
      textFingerprint: SHA256,
    });
    expect(saved.version.snapshot.blocks[0]?.citations[1]).toMatchObject({
      fragmentId: null,
      quote: "Cita manual conservada.",
      sourceUrl: "https://manual.example.test/ref",
    });

    // Rendered PDF sums exact credits once per edition (4.5 + 4.5 = 9 ECTS, 6 + 3 = 9 ECTS).
    const pdf = readText(
      await renderReadableProposalPdf(
        saved.version.snapshot,
        saved.version.versionNumber,
      ),
    );
    expect(pdf).toContain("Origen (9 ECTS):");
    expect(pdf).toContain("Destino (9 ECTS):");
  });

  it.each<[string, { quote?: string; title?: string }, object]>([
    [
      "text for more than one PDF",
      { quote: "Ł".repeat(2000) },
      { error: "too_large" },
    ],
    [
      "a hidden academic status",
      { title: "Propuesta a\u200bprobada" },
      { error: "forbidden_wording", words: ["aprobada"], moreWords: false },
    ],
  ])(
    "does not save a version with %s",
    async (_, { quote, title }, refusal) => {
      const draft = {
        id: DRAFT_ID,
        userId: actor.userId,
        originInstitutionId: ORIGIN_INST_ID,
        destinationInstitutionId: DEST_INST_ID,
        academicYear: "2026-27",
        period: "S1" as const,
        title: title ?? "Propuesta",
        revision: 1,
        blocks: Array.from({ length: quote ? 10 : 0 }, (_, i) => ({
          id: `bloque-${i}`,
          status: "sin_evaluar" as const,
          originItems: [itemOf(orig1.edition, { editionId: null })],
          destinationItems: [itemOf(dest1.edition, { editionId: null })],
          analysisId: null,
          ruleIds: [],
          citations: Array.from({ length: 50 }, () => ({
            fragmentId: null,
            quote: quote ?? "",
            sourceUrl: "https://manual.example.test/ref",
            capturedAt: null,
            locator: null,
            textFingerprint: null,
          })),
          notes: null,
        })),
        doubts: [],
        createdAt: now,
        updatedAt: now,
      };
      const tx = {
        select: vi
          .fn()
          .mockReturnValueOnce(makeSelectChain([draft]))
          .mockReturnValueOnce(makeSelectChain([]))
          .mockReturnValueOnce(makeSelectChain([]))
          // The context and the draft, locked.
          .mockReturnValueOnce(makeSelectChain([]))
          .mockReturnValueOnce(makeSelectChain([draft]))
          .mockReturnValueOnce(makeSelectChain([{ maxVersion: 0 }])),
        execute: vi.fn().mockResolvedValue(undefined),
        insert: vi.fn(),
      };
      mocks.getDb.mockReturnValue({
        transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
      });
      expect(
        await saveProposalVersion(
          actor,
          DRAFT_ID,
          { idempotencyKey: "k", expectedRevision: 1 },
          now,
        ),
      ).toEqual({ ok: false, ...refusal });
      expect(tx.insert).not.toHaveBeenCalled();
    },
  );
});
