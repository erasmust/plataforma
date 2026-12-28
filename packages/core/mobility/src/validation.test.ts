import { describe, expect, it } from "vitest";
import {
  containsForbiddenAcademicStatusTerm,
  destinationInterestAddInput,
  destinationInterestUpdateInput,
  draftIdSchema,
  forbiddenAcademicStatusWords,
  interestIdSchema,
  ownerUserIdSchema,
  proposalDraftSaveInput,
  proposalDraftUpdateInput,
  proposalVersionCreateBodyInput,
  proposalVersionSaveInput,
  studentContextInput,
  studentOriginCoursesInput,
  versionIdSchema,
} from "./validation.ts";

const instId = "872f9363-64a8-4241-bb88-1d5891e9336b";
const degreeId = "11111111-2222-4333-8444-555555555555";
const planId = "22222222-3333-4444-8555-666666666666";
const courseA = "33333333-4444-4555-8666-777777777777";
const courseB = "44444444-5555-4666-8777-888888888888";

describe("studentContextInput validation (I2-08)", () => {
  it("accepts valid selections and deduplicates languages and origin courses", () => {
    const parsed = studentContextInput.parse({
      institutionId: instId,
      degreeId,
      studyPlanId: planId,
      planCohortId: "",
      academicYear: "2026-27",
      period: "S1",
      languages: ["Inglés", "inglés", "Alemán"],
      originCourseIds: [courseA, courseB, courseA],
    });
    expect(parsed).toEqual({
      institutionId: instId,
      degreeId,
      studyPlanId: planId,
      planCohortId: null,
      academicYear: "2026-27",
      period: "S1",
      languages: ["Inglés", "Alemán"],
      originCourseIds: [courseA, courseB],
    });
  });

  it("rejects unknown fields (no file uploads, transcripts, grades or ownership spoofing)", () => {
    const base = {
      institutionId: instId,
      degreeId,
      period: "S2" as const,
      languages: ["Inglés"],
      originCourseIds: [],
    };
    for (const extra of [
      { userId: "victim-user" },
      { ownerUserId: "victim-user" },
      { transcript: "notas.pdf" },
      { grades: [9.5] },
      { file: "base64..." },
    ]) {
      expect(studentContextInput.safeParse({ ...base, ...extra }).success).toBe(
        false,
      );
    }
  });

  it("rejects invalid period and non-consecutive academic years", () => {
    const base = {
      institutionId: instId,
      degreeId,
      period: "S1" as const,
      languages: [],
      originCourseIds: [],
    };
    expect(
      studentContextInput.safeParse({ ...base, period: "verano" }).success,
    ).toBe(false);
    expect(
      studentContextInput.safeParse({ ...base, academicYear: "2026-28" })
        .success,
    ).toBe(false);
  });

  it("accepts optional expectedUpdatedAt ISO datetime and rejects malformed timestamps", () => {
    const base = {
      institutionId: instId,
      degreeId,
      period: "S1" as const,
      languages: [],
      originCourseIds: [],
    };
    expect(
      studentContextInput.parse({
        ...base,
        expectedUpdatedAt: "2026-12-10T14:30:00.123Z",
      }).expectedUpdatedAt,
    ).toBe("2026-12-10T14:30:00.123Z");
    expect(
      studentContextInput.safeParse({
        ...base,
        expectedUpdatedAt: "not-a-date",
      }).success,
    ).toBe(false);
  });
});

describe("studentOriginCoursesInput validation (M6-13)", () => {
  it("deduplicates originCourseIds and requires expectedUpdatedAt", () => {
    expect(
      studentOriginCoursesInput.parse({
        originCourseIds: [courseA, courseB, courseA],
        expectedUpdatedAt: "2026-12-10T14:30:00.000Z",
      }),
    ).toEqual({
      originCourseIds: [courseA, courseB],
      expectedUpdatedAt: "2026-12-10T14:30:00.000Z",
    });

    expect(
      studentOriginCoursesInput.safeParse({
        originCourseIds: [courseA],
      }).success,
    ).toBe(false);
  });

  it("rejects profile fields, unknown properties, and invalid UUIDs", () => {
    const base = {
      originCourseIds: [courseA],
      expectedUpdatedAt: "2026-12-10T14:30:00.000Z",
    };
    for (const extra of [
      { institutionId: instId },
      { degreeId },
      { period: "S1" },
      { ownerUserId: "victim-user" },
      { transcript: "notas.pdf" },
    ]) {
      expect(
        studentOriginCoursesInput.safeParse({ ...base, ...extra }).success,
      ).toBe(false);
    }
    expect(
      studentOriginCoursesInput.safeParse({
        ...base,
        originCourseIds: ["not-a-uuid"],
      }).success,
    ).toBe(false);
  });
});

describe("destinationInterest validation (I3-03)", () => {
  const destInstId = "55555555-6666-4777-8888-999999999999";
  const offerId = "66666666-7777-4888-8999-aaaaaaaaaaaa";

  it("accepts minimal and full add payloads and normalizes blank optional strings", () => {
    expect(
      destinationInterestAddInput.parse({
        destinationInstitutionId: destInstId,
      }),
    ).toEqual({
      destinationInstitutionId: destInstId,
      offerId: null,
      priority: null,
      notes: null,
    });

    expect(
      destinationInterestAddInput.parse({
        destinationInstitutionId: destInstId,
        offerId,
        priority: 1,
        notes: "  Buena oferta en inglés  ",
      }),
    ).toEqual({
      destinationInstitutionId: destInstId,
      offerId,
      priority: 1,
      notes: "Buena oferta en inglés",
    });

    expect(
      destinationInterestAddInput.parse({
        destinationInstitutionId: destInstId,
        offerId: "   ",
        priority: null,
        notes: "   ",
      }),
    ).toEqual({
      destinationInstitutionId: destInstId,
      offerId: null,
      priority: null,
      notes: null,
    });
  });

  it("rejects unknown, ownership-spoofing, origin-spoofing and dossier fields on add", () => {
    const base = { destinationInstitutionId: destInstId };
    for (const extra of [
      { files: ["expediente.pdf"] },
      { file: "base64..." },
      { grades: [9.2] },
      { expediente: "notas" },
      { transcript: "notas.pdf" },
      { ownerUserId: "victim-user" },
      { userId: "victim-user" },
      { originInstitutionId: instId },
      { id: offerId },
    ]) {
      expect(
        destinationInterestAddInput.safeParse({ ...base, ...extra }).success,
      ).toBe(false);
    }
  });

  it("rejects non-positive, fractional or non-numeric priorities and overlong notes on add", () => {
    const base = { destinationInstitutionId: destInstId };
    for (const badPriority of [0, -1, 1.5, 1001, "1", Number.NaN]) {
      expect(
        destinationInterestAddInput.safeParse({
          ...base,
          priority: badPriority,
        }).success,
      ).toBe(false);
    }
    expect(
      destinationInterestAddInput.safeParse({
        ...base,
        notes: "x".repeat(1001),
      }).success,
    ).toBe(false);
    expect(
      destinationInterestAddInput.safeParse({
        destinationInstitutionId: "not-a-uuid",
      }).success,
    ).toBe(false);
  });

  it("supports partial updates and explicit null/blank clearing on update", () => {
    expect(destinationInterestUpdateInput.parse({ priority: 2 })).toEqual({
      priority: 2,
    });
    expect(destinationInterestUpdateInput.parse({ notes: "" })).toEqual({
      notes: null,
    });
    expect(destinationInterestUpdateInput.parse({ offerId: null })).toEqual({
      offerId: null,
    });
    expect(
      destinationInterestUpdateInput.parse({
        offerId,
        priority: null,
        notes: "  Revisar plazos  ",
      }),
    ).toEqual({
      offerId,
      priority: null,
      notes: "Revisar plazos",
    });
  });

  it("rejects empty updates, immutable fields and unknown/dossier fields on update", () => {
    expect(destinationInterestUpdateInput.safeParse({}).success).toBe(false);
    for (const bad of [
      { destinationInstitutionId: destInstId },
      { originInstitutionId: instId },
      { ownerUserId: "victim-user" },
      { userId: "victim-user" },
      { files: [] },
      { grades: [8] },
      { expediente: "doc" },
      { priority: 0 },
      { priority: -3 },
      { priority: 2.5 },
      { notes: "a".repeat(1001) },
    ]) {
      expect(destinationInterestUpdateInput.safeParse(bad).success).toBe(false);
    }
  });

  it("validates interest IDs strictly as UUIDs", () => {
    expect(interestIdSchema.safeParse(destInstId).success).toBe(true);
    expect(interestIdSchema.safeParse("not-a-uuid").success).toBe(false);
  });
});

describe("proposal draft and version validation (I2-10)", () => {
  const destInstId = "55555555-6666-4777-8888-999999999999";
  const editionOriginId = "77777777-8888-4999-8aaa-bbbbbbbbbbbb";
  const editionDestId = "88888888-9999-4aaa-8bbb-cccccccccccc";
  const ruleId = "99999999-aaaa-4bbb-8ccc-dddddddddddd";
  const analysisId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const fragmentId = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
  const sha256 = "a".repeat(64);

  const validDraft = {
    destinationInstitutionId: destInstId,
    academicYear: "2026-27",
    period: "S1" as const,
    title: "Propuesta orientativa S1 — Bergen",
    expectedRevision: 1,
    blocks: [
      {
        id: "block-1",
        status: "recomendada" as const,
        originItems: [
          {
            editionId: editionOriginId,
            code: "10234",
            title: "Algoritmos y Estructuras",
            creditsValue: "4.35",
            creditsSystem: "ECTS",
            period: "S1" as const,
            sourceUrl: "https://origen.example.test/guia-10234",
            sourceDate: "2026-09-01",
          },
          {
            code: "10235",
            title: "Laboratorio de Algoritmos",
            creditsValue: "1.1",
            creditsSystem: "ECTS",
            period: "S1" as const,
          },
        ],
        destinationItems: [
          {
            editionId: editionDestId,
            code: "INF234",
            title: "Algorithms",
            creditsValue: "6",
            creditsSystem: "ECTS",
            period: "S1" as const,
            sourceUrl: "https://destino.example.test/inf234",
            sourceDate: "2026-09-10",
          },
        ],
        analysisId,
        ruleIds: [ruleId, ruleId],
        citations: [
          {
            fragmentId,
            quote:
              "Se estudian algoritmos voraces, grafos y programación dinámica.",
            sourceUrl: "https://destino.example.test/inf234",
            capturedAt: "2026-09-10T10:00:00Z",
            locator: "Sección 3 · Contenidos",
            textFingerprint: sha256,
          },
        ],
        notes: "Bloque 2:1 pendiente de confirmar prácticas en inglés.",
      },
    ],
    doubts: [
      {
        id: "doubt-1",
        text: "¿El laboratorio requiere matrícula separada en destino?",
        resolved: false,
        blockId: "block-1",
        sourceUrl: "https://destino.example.test/inf234",
      },
    ],
  };

  it("accepts a valid N:M proposal draft preserving exact decimal credits and deduplicating ruleIds", () => {
    const parsed = proposalDraftSaveInput.parse(validDraft);
    expect(parsed.blocks[0]?.originItems[0]?.creditsValue).toBe("4.35");
    expect(parsed.blocks[0]?.originItems[1]?.creditsValue).toBe("1.1");
    expect(parsed.blocks[0]?.ruleIds).toEqual([ruleId]);
    expect(parsed.doubts).toHaveLength(1);
  });

  it("keeps a real source date and stores an unreadable one as unknown", () => {
    const [block] = validDraft.blocks;
    const dateOf = (sourceDate: string) =>
      proposalDraftSaveInput.parse({
        ...validDraft,
        blocks: [
          {
            ...block,
            originItems: [{ ...block?.originItems[0], sourceDate }],
          },
        ],
      }).blocks[0]?.originItems[0]?.sourceDate;
    for (const date of [
      "2026-09-01",
      "2026-09-01T10:00:00.000Z",
      "2026-09-01T10:00:00+02:00",
    ])
      expect(dateOf(date)).toBe(date);
    for (const date of ["s/f.", "2026", "2026-02-30", "01/09/2026"])
      expect(dateOf(date), date).toBeNull();
  });

  it("rejects unknown, uploaded-file, transcript, grade and ownership-spoofing fields", () => {
    for (const extra of [
      { files: ["expediente.pdf"] },
      { file: "base64..." },
      { transcript: "notas.pdf" },
      { grades: [8.5] },
      { expediente: "documento" },
      { ownerUserId: "victim-user" },
      { userId: "victim-user" },
      { originInstitutionId: instId },
      { revision: 99 },
      { id: destInstId },
    ]) {
      expect(
        proposalDraftSaveInput.safeParse({ ...validDraft, ...extra }).success,
      ).toBe(false);
    }
  });

  it("rejects forbidden academic endorsement terms in block statuses, titles, notes and doubts", () => {
    for (const word of [
      "aprobado",
      "aprobada",
      "APROBADOS",
      "convalidado",
      "convalidadas",
      "reconocido",
      "reconocida",
    ]) {
      expect(containsForbiddenAcademicStatusTerm(`Bloque ${word}`)).toBe(true);
      expect(
        proposalDraftSaveInput.safeParse({
          ...validDraft,
          title: `Acuerdo ${word}`,
        }).success,
      ).toBe(false);
      expect(
        proposalDraftSaveInput.safeParse({
          ...validDraft,
          blocks: [{ ...validDraft.blocks[0], status: word }],
        }).success,
      ).toBe(false);
      expect(
        proposalDraftSaveInput.safeParse({
          ...validDraft,
          blocks: [{ ...validDraft.blocks[0], notes: `Ya ${word}` }],
        }).success,
      ).toBe(false);
      expect(
        proposalDraftSaveInput.safeParse({
          ...validDraft,
          doubts: [{ ...validDraft.doubts[0], text: `Está ${word}` }],
        }).success,
      ).toBe(false);
    }
    // As they are seen: a space of no width, a soft hyphen, an accent apart,
    // letters of full width, Cyrillic letters with the same drawing and an i
    // without its dot.
    for (const word of [
      "a\u200bprobada",
      "conva\u00adlidado",
      "reco\u2060nocido",
      "apróbada",
      "ａｐｒｏｂａｄａ",
      "\u0430pr\u043eb\u0430d\u043e",
      "\u0410PRO\u0412ADA",
      "conval\u0131dado",
    ])
      expect(
        proposalDraftSaveInput.safeParse({
          ...validDraft,
          title: `Propuesta ${word}`,
        }).success,
      ).toBe(false);
    expect(containsForbiddenAcademicStatusTerm("Основы и анализ")).toBe(false);
    expect(
      containsForbiddenAcademicStatusTerm(
        "Propuesta orientativa recomendada en revisión de coordinación",
      ),
    ).toBe(false);
  });

  it("names the forbidden words once, as the student wrote them", () => {
    expect(
      forbiddenAcademicStatusWords([
        "¿Está Aprobada? Redes (conval\u0131dada), re\u00adconocido",
        "APROBADA y `aprobada`, por revisar",
        "convalidado+reconocida=Redes",
      ]),
    ).toEqual({
      words: [
        "Aprobada",
        "conval\u0131dada",
        "reconocido",
        "convalidado",
        "reconocida",
      ],
      moreWords: false,
    });
    expect(forbiddenAcademicStatusWords(["Propuesta por revisar"])).toEqual({
      words: [],
      moreWords: false,
    });
  });

  it.each([
    "apro`bado",
    "apro^bado",
    "apro·bado",
    "\u24d0probado",
    "aprob\u00e1do",
  ])("names %s, that is refused for how it reads", (word) => {
    expect(containsForbiddenAcademicStatusTerm(word)).toBe(true);
    expect(forbiddenAcademicStatusWords([`Redes (${word}) = 6`]).words).toEqual(
      [word],
    );
  });

  it("names no more than five forbidden words, and says there are more", () => {
    const words = ["aprobad", "convalidad"].flatMap((stem) =>
      ["o", "a", "os", "as"].map((ending) => stem + ending),
    );
    const named = (count: number) =>
      forbiddenAcademicStatusWords([words.slice(0, count).join(" ")]);
    expect(named(5)).toEqual({ words: words.slice(0, 5), moreWords: false });
    expect(named(6)).toEqual({ words: words.slice(0, 5), moreWords: true });
  });

  it("rejects float, zero, negative or malformed credits and duplicate block/doubt IDs", () => {
    for (const badCredits of [0, 6, -3, "0", "0.00", "-4.5", "6,5", "abc"]) {
      expect(
        proposalDraftSaveInput.safeParse({
          ...validDraft,
          blocks: [
            {
              ...validDraft.blocks[0],
              originItems: [
                {
                  ...validDraft.blocks[0]?.originItems[0],
                  creditsValue: badCredits,
                },
              ],
            },
          ],
        }).success,
      ).toBe(false);
    }

    expect(
      proposalDraftSaveInput.safeParse({
        ...validDraft,
        blocks: [validDraft.blocks[0], validDraft.blocks[0]],
      }).success,
    ).toBe(false);

    expect(
      proposalDraftSaveInput.safeParse({
        ...validDraft,
        doubts: [validDraft.doubts[0], validDraft.doubts[0]],
      }).success,
    ).toBe(false);
  });

  it("canonicalizes equivalent UUID casings and rejects duplicate editions per side within or across blocks", () => {
    const editionOrigin2 = "77777777-8888-4999-8aaa-bbbbbbbbbb02";
    const editionDest2 = "88888888-9999-4aaa-8bbb-cccccccccc02";
    const firstBlock = validDraft.blocks[0];
    const firstOrigin = firstBlock?.originItems[0];
    const secondOrigin = firstBlock?.originItems[1];
    const firstDest = firstBlock?.destinationItems[0];
    const firstCitation = firstBlock?.citations[0];
    if (
      !firstBlock ||
      !firstOrigin ||
      !secondOrigin ||
      !firstDest ||
      !firstCitation
    ) {
      throw new Error("Expected validDraft fixture block");
    }

    // Equivalent uppercase UUIDs are normalized to lowercase and deduplicated.
    const upperParsed = proposalDraftSaveInput.parse({
      ...validDraft,
      destinationInstitutionId: destInstId.toUpperCase(),
      blocks: [
        {
          ...firstBlock,
          originItems: [
            {
              ...firstOrigin,
              editionId: editionOriginId.toUpperCase(),
            },
            secondOrigin,
          ],
          destinationItems: [
            {
              ...firstDest,
              editionId: editionDestId.toUpperCase(),
            },
          ],
          analysisId: analysisId.toUpperCase(),
          ruleIds: [ruleId, ruleId.toUpperCase()],
          citations: [
            {
              ...firstCitation,
              fragmentId: fragmentId.toUpperCase(),
            },
          ],
        },
      ],
    });
    expect(upperParsed.destinationInstitutionId).toBe(destInstId);
    expect(upperParsed.blocks[0]?.originItems[0]?.editionId).toBe(
      editionOriginId,
    );
    expect(upperParsed.blocks[0]?.destinationItems[0]?.editionId).toBe(
      editionDestId,
    );
    expect(upperParsed.blocks[0]?.analysisId).toBe(analysisId);
    expect(upperParsed.blocks[0]?.ruleIds).toEqual([ruleId]);
    expect(upperParsed.blocks[0]?.citations[0]?.fragmentId).toBe(fragmentId);

    // Valid N:M draft across multiple blocks with distinct editions per side + manual items.
    const validNM = {
      ...validDraft,
      blocks: [
        {
          ...firstBlock,
          id: "block-1",
          originItems: [
            firstOrigin,
            {
              ...secondOrigin,
              editionId: editionOrigin2,
            },
          ],
          destinationItems: [firstDest],
        },
        {
          ...firstBlock,
          id: "block-2",
          originItems: [
            {
              code: "MAN-1",
              title: "Asignatura manual 1",
              creditsValue: "3",
              creditsSystem: "ECTS",
              period: "S1" as const,
            },
          ],
          destinationItems: [
            {
              ...firstDest,
              editionId: editionDest2,
              code: "INF235",
              title: "Advanced Algorithms",
            },
            {
              code: "MAN-2",
              title: "Asignatura manual destino",
              creditsValue: "3",
              creditsSystem: "ECTS",
              period: "S1" as const,
            },
          ],
          citations: [
            {
              quote: "Cita manual sin fragmento de catálogo.",
              sourceUrl: "https://destino.example.test/inf235",
            },
          ],
        },
      ],
    };
    expect(proposalDraftSaveInput.safeParse(validNM).success).toBe(true);

    // Repeated origin edition within the same block (mixed casing).
    expect(
      proposalDraftSaveInput.safeParse({
        ...validDraft,
        blocks: [
          {
            ...firstBlock,
            originItems: [
              firstOrigin,
              {
                ...firstOrigin,
                editionId: editionOriginId.toUpperCase(),
              },
            ],
          },
        ],
      }).success,
    ).toBe(false);

    // Repeated destination edition within the same block (mixed casing).
    expect(
      proposalDraftSaveInput.safeParse({
        ...validDraft,
        blocks: [
          {
            ...firstBlock,
            destinationItems: [
              firstDest,
              {
                ...firstDest,
                editionId: editionDestId.toUpperCase(),
              },
            ],
          },
        ],
      }).success,
    ).toBe(false);

    // Repeated origin edition across different blocks (save and update schemas).
    const crossBlockDuplicateOrigin = {
      ...validDraft,
      blocks: [
        firstBlock,
        {
          ...firstBlock,
          id: "block-2",
          originItems: [
            {
              ...firstOrigin,
              editionId: editionOriginId.toUpperCase(),
            },
          ],
          destinationItems: [
            {
              ...firstDest,
              editionId: editionDest2,
            },
          ],
        },
      ],
    };
    expect(
      proposalDraftSaveInput.safeParse(crossBlockDuplicateOrigin).success,
    ).toBe(false);
    expect(
      proposalDraftUpdateInput.safeParse(crossBlockDuplicateOrigin).success,
    ).toBe(false);

    // Repeated destination edition across different blocks (save and update schemas).
    const crossBlockDuplicateDest = {
      ...validDraft,
      blocks: [
        firstBlock,
        {
          ...firstBlock,
          id: "block-2",
          originItems: [
            {
              ...firstOrigin,
              editionId: editionOrigin2,
            },
          ],
          destinationItems: [
            {
              ...firstDest,
              editionId: editionDestId.toUpperCase(),
            },
          ],
        },
      ],
    };
    expect(
      proposalDraftSaveInput.safeParse(crossBlockDuplicateDest).success,
    ).toBe(false);
    expect(
      proposalDraftUpdateInput.safeParse(crossBlockDuplicateDest).success,
    ).toBe(false);
  });

  it("allows omitting destinationInstitutionId on draft updates while staying strict", () => {
    const { destinationInstitutionId: _ignored, ...updateBody } = validDraft;
    expect(proposalDraftUpdateInput.safeParse(updateBody).success).toBe(true);
    expect(
      proposalDraftUpdateInput.safeParse({
        ...updateBody,
        ownerUserId: "spoof",
      }).success,
    ).toBe(false);
  });

  it("validates version creation inputs, UUIDs and strict idempotency keys", () => {
    expect(
      proposalVersionSaveInput.parse({ idempotencyKey: "save-v1-abc" }),
    ).toEqual({ idempotencyKey: "save-v1-abc" });
    expect(
      proposalVersionSaveInput.safeParse({
        idempotencyKey: "has space",
      }).success,
    ).toBe(false);
    expect(
      proposalVersionSaveInput.safeParse({
        idempotencyKey: "save-v1",
        extra: true,
      }).success,
    ).toBe(false);

    expect(
      proposalVersionCreateBodyInput.safeParse({
        draftId: destInstId,
        idempotencyKey: "key-1",
      }).success,
    ).toBe(true);
    expect(
      proposalVersionCreateBodyInput.safeParse({
        draftId: "not-a-uuid",
        idempotencyKey: "key-1",
      }).success,
    ).toBe(false);
    expect(draftIdSchema.safeParse(destInstId).success).toBe(true);
    expect(versionIdSchema.safeParse("bad").success).toBe(false);
  });
});

describe("text PostgreSQL cannot store", () => {
  const withNull = (value: string) => `${value}\0x`;
  const item = {
    code: "ALG-1",
    title: "Álgebra",
    creditsValue: "6",
    creditsSystem: "ECTS",
    period: "S1",
    sourceUrl: "https://example.test/guide",
    sourceDate: "2026-09-01",
  };
  const citation = {
    quote: "6 ECTS",
    sourceUrl: "https://example.test/guide",
    capturedAt: "2026-09-01",
    locator: "p. 1",
  };
  const block = {
    id: "b1",
    status: "sin_evaluar",
    originItems: [item],
    destinationItems: [item],
    citations: [citation],
    notes: "Nota",
  };
  const doubt = {
    id: "d1",
    text: "¿Hay plazas?",
    blockId: "b1",
    sourceUrl: "https://example.test/faq",
  };
  const draft = {
    destinationInstitutionId: instId,
    period: "S1",
    title: "Propuesta",
    blocks: [block],
    doubts: [doubt],
  };
  const withItem = (key: keyof typeof item) => ({
    ...draft,
    blocks: [
      { ...block, originItems: [{ ...item, [key]: withNull(item[key]) }] },
    ],
  });
  const withCitation = (key: keyof typeof citation) => ({
    ...draft,
    blocks: [
      {
        ...block,
        citations: [{ ...citation, [key]: withNull(citation[key]) }],
      },
    ],
  });
  const withDoubt = (key: keyof typeof doubt) => ({
    ...draft,
    doubts: [{ ...doubt, [key]: withNull(doubt[key]) }],
  });

  it("accepts the same draft without null characters", () => {
    expect(proposalDraftSaveInput.safeParse(draft).success).toBe(true);
  });

  it.each([
    ["title", { ...draft, title: withNull("Propuesta") }],
    ["block id", { ...draft, blocks: [{ ...block, id: withNull("b1") }] }],
    ["notes", { ...draft, blocks: [{ ...block, notes: withNull("Nota") }] }],
    ["item code", withItem("code")],
    ["item title", withItem("title")],
    ["item credit system", withItem("creditsSystem")],
    ["item source", withItem("sourceUrl")],
    ["item source date", withItem("sourceDate")],
    ["quote", withCitation("quote")],
    ["citation source", withCitation("sourceUrl")],
    ["citation date", withCitation("capturedAt")],
    ["locator", withCitation("locator")],
    ["doubt id", withDoubt("id")],
    ["doubt", withDoubt("text")],
    ["doubt block", withDoubt("blockId")],
    ["doubt source", withDoubt("sourceUrl")],
  ])("rejects a null character in the %s of a draft", (_, input) => {
    expect(proposalDraftSaveInput.safeParse(input).success).toBe(false);
  });

  it("rejects it in notes, languages, idempotency keys and owner ids", () => {
    const destination = { destinationInstitutionId: instId };
    expect(
      destinationInterestAddInput.safeParse({
        ...destination,
        notes: withNull("Nota"),
      }).success,
    ).toBe(false);
    expect(
      destinationInterestUpdateInput.safeParse({ notes: withNull("Nota") })
        .success,
    ).toBe(false);
    expect(
      studentContextInput.safeParse({
        institutionId: instId,
        degreeId,
        period: "S1",
        languages: [withNull("Inglés")],
      }).success,
    ).toBe(false);
    expect(
      proposalVersionSaveInput.safeParse({ idempotencyKey: withNull("key") })
        .success,
    ).toBe(false);
    expect(ownerUserIdSchema.safeParse(withNull("user")).success).toBe(false);
    expect(ownerUserIdSchema.safeParse(undefined).success).toBe(true);
  });
});
