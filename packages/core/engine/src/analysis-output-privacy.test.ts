import {
  createAiPort,
  createInMemoryAiPortStore,
  FakeAiAdapter,
  type InMemoryAiPortStoreOptions,
} from "@ea/ai-port";
import { describe, expect, it, vi } from "vitest";
import { computeDestinationAnalysis } from "./analysis-llm.ts";
import type { AnalysisEditionInput } from "./analysis-types.ts";
import {
  isSafeAnalysisSourceUrl,
  type LlmAnalysisOutput,
  llmAnalysisOutputSchema,
} from "./analysis-validation.ts";

const originId = "11111111-1111-4111-8111-111111111111";
const destinationId = "22222222-2222-4222-8222-222222222222";
const fragmentId = "33333333-3333-4333-8333-333333333333";
const sourceUrl =
  "https://guides.example.test/sql?topic=Modelo+relacional#tema%202";
const quote = "Modelo relacional, SQL y transacciones ACID.";
const email = "student-fixture@example.test";
const encodedEmail = "student-fixture%40example%2Etest";
const doubleEncodedEmail = encodeURIComponent(encodedEmail);
const personalNameUrl =
  "https://guides.example.test/sql?studentName=Persona+Inventada";
const localPhoneUrl = "https://guides.example.test/sql?phone=2025550100";
const cleanClaim = {
  fragmentId,
  quotedText: quote,
  rationale: "Ambos temarios incluyen el modelo relacional y SQL.",
};
const cleanDoubt = {
  code: "technical_detail",
  message: "Consultar el apartado 2.4 de la guía de SQL.",
  sourceUrl,
};

function makeOutput({
  claim = {},
  blockDoubt = {},
  analysisDoubt = {},
}: {
  claim?: Partial<LlmAnalysisOutput["blocks"][number]["claims"][number]>;
  blockDoubt?: Partial<LlmAnalysisOutput["doubts"][number]>;
  analysisDoubt?: Partial<LlmAnalysisOutput["doubts"][number]>;
} = {}): LlmAnalysisOutput {
  return {
    blocks: [
      {
        originCourseEditionIds: [originId],
        destinationCourseEditionIds: [destinationId],
        proposedStatus: "condicional",
        claims: [{ ...cleanClaim, ...claim }],
        doubts: [{ ...cleanDoubt, ...blockDoubt }],
      },
    ],
    doubts: [{ ...cleanDoubt, ...analysisDoubt }],
  };
}

function makeEdition(
  editionId: string,
  institutionId: string,
): AnalysisEditionInput {
  return {
    editionId,
    courseId: `course-${editionId}`,
    institutionId,
    code: "SQL-101",
    title: "Bases de datos",
    academicYear: "2026-27",
    creditsValue: "6",
    creditsSystem: "ECTS",
    periodRaw: "S1",
    periodNormalized: "S1",
    languages: ["Español"],
    contents: quote,
    learningOutcomes: "Diseñar bases de datos relacionales.",
    extractionId: editionId,
    fieldFragmentRefs: {},
    sourceUrl,
  };
}

async function runAnalysis(rawOutput: LlmAnalysisOutput, cached = false) {
  const adapter = new FakeAiAdapter({ onGenerateStructured: () => rawOutput });
  const findCache = vi.fn<
    NonNullable<InMemoryAiPortStoreOptions["onFindCache"]>
  >(() => (cached ? { responseJson: rawOutput } : null));
  const saveCache =
    vi.fn<NonNullable<InMemoryAiPortStoreOptions["onSaveCache"]>>();
  const insertRun =
    vi.fn<NonNullable<InMemoryAiPortStoreOptions["onInsertRun"]>>();
  const backingStore = createInMemoryAiPortStore({
    onFindCache: findCache,
    onSaveCache: saveCache,
    onInsertRun: insertRun,
  });
  const originInstitutionId = "44444444-4444-4444-8444-444444444444";
  const aiPort = createAiPort({
    adapter,
    store: backingStore,
    config: {
      aiEnabled: true,
      monthlyBudgetMicroEur: 1_000_000,
      budgetWarningRatio: 0.8,
    },
  });
  const store = { findCache, saveCache, insertRun };
  const outcome = await computeDestinationAnalysis({
    aiPort,
    originEditions: [makeEdition(originId, originInstitutionId)],
    destinationEditions: [
      makeEdition(destinationId, "55555555-5555-4555-8555-555555555555"),
    ],
    fragments: [
      {
        id: fragmentId,
        extractionId: destinationId,
        field: "contents",
        text: quote,
        sourceUrl,
      },
    ],
    rules: [],
    asOf: "2026-10-01",
    scope: {
      institutionId: originInstitutionId,
      centreId: null,
      degreeId: "66666666-6666-4666-8666-666666666666",
      studyPlanId: null,
    },
    mobilityPeriod: "S1",
    studentLanguages: ["Español"],
  });

  return { outcome, adapter, store };
}

describe("analysis model output privacy", () => {
  it.each([
    {
      field: "claim quote",
      path: ["blocks", 0, "claims", 0, "quotedText"],
      output: makeOutput({ claim: { quotedText: `SQL y ${email}` } }),
    },
    {
      field: "claim rationale",
      path: ["blocks", 0, "claims", 0, "rationale"],
      output: makeOutput({ claim: { rationale: `Consultar a ${email}` } }),
    },
    {
      field: "block doubt code",
      path: ["blocks", 0, "doubts", 0, "code"],
      output: makeOutput({ blockDoubt: { code: email } }),
    },
    {
      field: "block doubt message",
      path: ["blocks", 0, "doubts", 0, "message"],
      output: makeOutput({
        blockDoubt: { message: "Teléfono: +1 202 555 0100" },
      }),
    },
    {
      field: "block doubt URL",
      path: ["blocks", 0, "doubts", 0, "sourceUrl"],
      output: makeOutput({
        blockDoubt: { sourceUrl: `https://guides.example.test/sql?q=${email}` },
      }),
    },
    {
      field: "analysis doubt code",
      path: ["doubts", 0, "code"],
      output: makeOutput({ analysisDoubt: { code: encodedEmail } }),
    },
    {
      field: "analysis doubt message",
      path: ["doubts", 0, "message"],
      output: makeOutput({
        analysisDoubt: { message: `Consultar a ${email}` },
      }),
    },
    {
      field: "analysis doubt URL",
      path: ["doubts", 0, "sourceUrl"],
      output: makeOutput({
        analysisDoubt: {
          sourceUrl: `https://guides.example.test/sql?q=${encodedEmail}`,
        },
      }),
    },
  ])(
    "rejects personal data in $field with a generic issue",
    ({ output, path }) => {
      const parsed = llmAnalysisOutputSchema.safeParse(output);
      expect(parsed.error?.issues).toEqual([
        {
          code: "custom",
          path,
          message: "Personal data is forbidden in analysis model output",
        },
      ]);
    },
  );

  it.each([
    ["username", "https://fixture-user@guides.example.test/sql"],
    ["password", "https://:fixture%2Dpassword@guides.example.test/sql"],
    ["encoded path", `https://guides.example.test/sql/${encodedEmail}`],
    ["encoded fragment", `https://guides.example.test/sql#${encodedEmail}`],
    ["personal name field", personalNameUrl],
    [
      "literal slash in key",
      "https://guides.example.test/sql?student/name=Fixture",
    ],
    [
      "literal semicolon in key",
      "https://guides.example.test/sql?student;name=Fixture",
    ],
    [
      "literal question mark in key",
      "https://guides.example.test/sql?student?name=Fixture",
    ],
    [
      "encoded ampersand in key",
      "https://guides.example.test/sql?student%2526name=Fixture",
    ],
    [
      "encoded separator in nested key",
      "https://guides.example.test/sql?next=%2Fguide%3Fstudent%2Fname%3DFixture",
    ],
    [
      "punctuated key in a nested form",
      "https://guides.example.test/sql?next=student%3Bname%3DFixture",
    ],
    [
      "query delimiter inside a nested key",
      "https://guides.example.test/sql?next=%2Fguide%3Fstudent%3Fname%3DFixture",
    ],
    [
      "encoded separator inside a nested form",
      "https://guides.example.test/sql?next=student%2526name%3DFixture",
    ],
    [
      "repeated mixed keys",
      "https://guides.example.test/sql?topic=sql&student/name=Fixture&topic=plan",
    ],
    ["local phone field", localPhoneUrl],
    [
      "nested URL with a personal parameter",
      `https://guides.example.test/sql?to=${encodeURIComponent(localPhoneUrl)}`,
    ],
    [
      "nested path with a personal parameter",
      "https://guides.example.test/sql?to=%252Fguide%253Fstudent_name%253DFixture",
    ],
    [
      "nested parameters without a path",
      "https://guides.example.test/sql?q=phone%3D2025550100",
    ],
    [
      "nested credentials",
      "https://guides.example.test/sql?to=https%3A%2F%2Ffixture%3Apass%40example.test",
    ],
    [
      "duplicate personal fields",
      "https://guides.example.test/sql?q=SQL&phone=2025550100&phone=",
    ],
    [
      "encoded personal field",
      "https://guides.example.test/sql?student%255Fname=Persona+Inventada",
    ],
    [
      "field in a fragment query",
      "https://guides.example.test/sql#chapter?%70hone=2025550100",
    ],
    [
      "field in a path parameter",
      "https://guides.example.test/sql;%70hone=2025550100",
    ],
    [
      "field in a path before normalization",
      "https://guides.example.test/phone=2025550100/../sql",
    ],
    [
      "double-encoded path",
      `https://guides.example.test/sql/${doubleEncodedEmail}`,
    ],
    [
      "double-encoded fragment",
      `https://guides.example.test/sql#${doubleEncodedEmail}`,
    ],
    [
      "nested encoded query",
      "https://guides.example.test/sql?q=student-fixture%2540example.test",
    ],
    [
      "encoded email next to invalid UTF-8",
      "https://guides.example.test/sql/%FF%73tudent-fixture%40example.test",
    ],
    [
      "form-encoded phone",
      "https://guides.example.test/sql?q=%2B1+202+555+0100",
    ],
    ["malformed escape", "https://guides.example.test/sql#tema%2G"],
    ["invalid UTF-8", "https://guides.example.test/sql?q=%FF"],
    [
      "nesting beyond the decoding limit",
      "https://guides.example.test/sql#tema%252525202",
    ],
  ])("rejects a doubt URL containing %s", (_label, unsafeUrl) => {
    const output = makeOutput({ analysisDoubt: { sourceUrl: unsafeUrl } });
    expect(llmAnalysisOutputSchema.safeParse(output).success).toBe(false);
  });

  it.each([
    ["an embedded personal query", `Consultar ${localPhoneUrl}`],
    [
      "a punctuated query key",
      "Consultar https://guides.example.test/sql?student/name=Fixture",
    ],
    [
      "a question mark in a key",
      "Consultar https://guides.example.test/sql?student?name=Fixture",
    ],
    ["a double-encoded email", `Consultar a ${doubleEncodedEmail}`],
    ["invalid UTF-8", "Consultar la guía %FF"],
    ["nesting beyond the decoding limit", "Consultar la guía %25252520"],
    [
      "a zero-prefixed course code shaped like a phone number",
      "Código interno 0012345678.",
    ],
    ["an academic code shaped like a national ID", "Código interno 12345678R."],
  ])("rejects a rationale containing %s", (_label, rationale) => {
    const output = makeOutput({ claim: { rationale } });
    expect(llmAnalysisOutputSchema.safeParse(output).success).toBe(false);
  });

  it("keeps common course codes, dates and literal percent signs in prose", () => {
    const rationale =
      "SQL-101 y 201234 entre 2026-01-10 y 12/12/2026. Cubren el 100%.";
    const output = makeOutput({ claim: { rationale } });
    expect(llmAnalysisOutputSchema.safeParse(output).data).toEqual(output);
  });

  it("retains clean source URLs, technical text and the verified literal quote", async () => {
    const output = makeOutput();
    const { outcome, adapter, store } = await runAnalysis(output);

    expect(adapter.callCount).toBe(1);
    expect(outcome).toMatchObject({
      isPartial: false,
      partialReason: null,
      blocks: [
        {
          claims: [{ ...cleanClaim, sourceUrl }],
          doubts: expect.arrayContaining([{ blockIndex: 0, ...cleanDoubt }]),
        },
      ],
    });
    expect(outcome.doubts).toEqual(
      expect.arrayContaining([{ blockIndex: null, ...cleanDoubt }]),
    );
    expect(store.saveCache).toHaveBeenCalledWith(
      expect.any(Object),
      output,
      expect.any(Date),
    );
  });

  it.each([
    {
      field: "the adapter rationale",
      output: makeOutput({ claim: { rationale: `Consultar a ${email}` } }),
      cached: false,
    },
    {
      field: "the adapter doubt URL",
      output: makeOutput({
        analysisDoubt: {
          sourceUrl: `https://guides.example.test/sql?q=${email}`,
        },
      }),
      cached: false,
    },
    {
      field: "a cached doubt URL",
      output: makeOutput({
        blockDoubt: {
          sourceUrl: `https://guides.example.test/sql?q=${encodedEmail}`,
        },
      }),
      cached: true,
    },
    {
      field: "the adapter doubt URL with a personal field",
      output: makeOutput({ analysisDoubt: { sourceUrl: personalNameUrl } }),
      cached: false,
    },
    {
      field: "a cached doubt URL with a double-encoded fragment",
      output: makeOutput({
        blockDoubt: {
          sourceUrl: `https://guides.example.test/sql#${doubleEncodedEmail}`,
        },
      }),
      cached: true,
    },
  ])(
    "returns partial mode without keeping data from $field",
    async ({ output, cached }) => {
      const { outcome, adapter, store } = await runAnalysis(output, cached);

      expect(adapter.callCount).toBe(cached ? 0 : 1);
      expect(outcome).toMatchObject({
        isPartial: true,
        partialReason: "invalid_output",
        llmModelVersion: null,
        promptVersion: null,
        blocks: [{ status: "sin_evaluar", claims: [] }],
        discardedClaims: [],
      });
      expect(outcome.doubts.map(({ code }) => code)).toEqual([
        "ai_failed_partial_mode",
        "minimum_load_not_verifiable",
      ]);
      expect(store.saveCache).not.toHaveBeenCalled();
      expect(store.insertRun).toHaveBeenCalledWith(
        expect.objectContaining({ status: "failed", cacheHit: cached }),
      );
      const recorded = JSON.stringify({
        outcome,
        runs: store.insertRun.mock.calls,
      });
      expect(recorded).not.toContain(email);
      expect(recorded).not.toContain(encodedEmail);
      expect(recorded).not.toContain(doubleEncodedEmail);
      expect(recorded).not.toContain("Persona+Inventada");
    },
  );
});

describe("isSafeAnalysisSourceUrl", () => {
  it.each([
    sourceUrl,
    "http://guides.example.test/2026/12/12?course=SQL-101&fecha=12%2F12%2F2026",
    "https://guides.example.test/sql?topic=Modelo%252520relacional&topic=SQL#tema%2525202",
    "https://guides.example.test/sql?q=100%25&__proto__=sql",
    "https://guides.example.test/sql?course/name=SQL&topic;section=arrays&topic=search",
    "https://guides.example.test/sql?to=%2Fguide%3Fcourse%2Fname%3DSQL",
    "https://guides.example.test/sql?topic=a%3Db%3Dc%3Dd%3De%3Df",
    "https://guides.example.test/sql?topic=a=b=c=d=e=f",
  ])("accepts a source URL with clean content (%s)", (url) => {
    expect(isSafeAnalysisSourceUrl(url)).toBe(true);
    const output = makeOutput({ analysisDoubt: { sourceUrl: url } });
    expect(llmAnalysisOutputSchema.safeParse(output).data).toEqual(output);
  });

  it.each([
    ["relative", "/sql"],
    ["unsupported protocol", "ftp://guides.example.test/sql"],
    ["missing authority delimiter", "https:guides.example.test/sql"],
    ["empty authority", "https:///guides.example.test/sql"],
    ["encoded control character", "https://guides.example.test/sql#tema%00"],
    ["embedded credentials", "https://fixture@guides.example.test/sql"],
    [
      "encoded personal key",
      "https://guides.example.test/sql?student%254Eame=Persona+Inventada",
    ],
    [
      "private value with a special key",
      "https://guides.example.test/sql?__proto__=student-fixture%40example.test",
    ],
    ["overlong", `https://guides.example.test/${"x".repeat(2048)}`],
    [
      "personal field after multiple equals signs",
      "https://guides.example.test/sql?topic=a%3Db%3Dc%3Dd%3Dstudent%2Fname%3DFixture",
    ],
  ])("rejects a source URL with %s", (_label, url) => {
    expect(isSafeAnalysisSourceUrl(url)).toBe(false);
  });
});
