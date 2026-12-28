import { randomUUID } from "node:crypto";
import {
  type AnalysisCourseEdition,
  listCurrentAnalysisEditions,
  listEditionSnapshotsByIds,
} from "@ea/catalog";
import { closeDb } from "@ea/db";
import { getAuth, loadUserActorByEmail } from "@ea/identity";
import {
  MAX_PROPOSAL_DRAFT_BYTES,
  type ProposalBlock,
  saveStudentContext,
} from "@ea/mobility";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  GET as readDraft,
  PUT as updateDraft,
} from "../../apps/web/src/app/api/estudiante/propuestas/borradores/[draftId]/route.ts";
import { PUT as createDraft } from "../../apps/web/src/app/api/estudiante/propuestas/borradores/route.ts";
import { GET as readVersion } from "../../apps/web/src/app/api/estudiante/propuestas/versiones/[versionId]/route.ts";
import { POST as createVersion } from "../../apps/web/src/app/api/estudiante/propuestas/versiones/route.ts";
import { draftFields, fillDraft } from "../fixtures/large-draft.ts";
import { seedPublicCatalog } from "../fixtures/public-catalog.ts";
import {
  closeSql,
  cookieHeaders,
  newEmail,
  PASSWORD,
  sql,
  verificationTokenFor,
} from "./helpers.ts";

function item(edition: AnalysisCourseEdition) {
  return {
    editionId: edition.editionId,
    courseId: edition.courseId,
    code: edition.code,
    title: edition.title,
    creditsValue: edition.creditsValue,
    creditsSystem: edition.creditsSystem,
    academicYear: edition.academicYear,
    extractionId: edition.extractionId,
    sourceUrl: edition.sourceUrl,
    sourceDate: data.capturedAt.get(edition.editionId) ?? null,
    period: edition.periodNormalized,
  };
}

async function catalogues() {
  const origin = await seedPublicCatalog();
  const destination = await seedPublicCatalog();
  const [home] = await listCurrentAnalysisEditions(origin);
  const [host, replacement] = await listCurrentAnalysisEditions(destination);
  const fragmentId = host?.fieldFragmentRefs.title?.[0];
  if (!home || !host?.sourceUrl || !replacement || !fragmentId) {
    throw new Error("Missing synthetic editions or host title");
  }
  const citation = {
    fragmentId,
    quote: host.title,
    sourceUrl: host.sourceUrl,
    capturedAt: null,
    locator: null,
    textFingerprint: null,
  };
  const editions = await listEditionSnapshotsByIds([
    home.editionId,
    host.editionId,
    replacement.editionId,
  ]);
  const capturedAt = new Map(
    editions.map((ed) => [ed.editionId, ed.capturedAt?.toISOString()]),
  );
  return { origin, home, host, replacement, citation, capturedAt };
}

let data: Awaited<ReturnType<typeof catalogues>>;

beforeAll(async () => {
  data = await catalogues();
});

afterAll(async () => {
  await closeDb();
  await closeSql();
});

async function student() {
  const email = newEmail();
  const auth = getAuth().api;
  await auth.signUpEmail({ body: { email, password: PASSWORD, name: "" } });
  await auth.verifyEmail({ query: { token: verificationTokenFor(email) } });
  const { headers } = await auth.signInEmail({
    body: { email, password: PASSWORD },
    returnHeaders: true,
  });
  const { institutionId, degreeId, studyPlanId } = data.origin;
  const result = await saveStudentContext(await loadUserActorByEmail(email), {
    institutionId,
    degreeId,
    studyPlanId,
    period: "S1",
    originCourseIds: [data.home.courseId],
  });
  if (!result.ok) throw new Error(result.error);
  return { context: result.context, headers: cookieHeaders(headers) };
}

async function analysedBlock() {
  const { home, host, citation, replacement } = data;
  const { context, headers } = await student();
  const analysisId = randomUUID();
  const id = randomUUID();
  await sql().query(
    `INSERT INTO engine.analysis
       (id, user_id, origin_institution_id, destination_institution_id, context_id,
        input_fingerprint, status, completed_at, similarity_model_version, llm_model_version,
        prompt_version, disclaimer)
     VALUES ($1, $2, $3, $4, $5, repeat('a', 64), 'completed', now(), 'synthetic', 'fake',
             'v1', 'Esto es una recomendación. Decide tu universidad.')`,
    [
      analysisId,
      context.userId,
      home.institutionId,
      host.institutionId,
      context.id,
    ],
  );
  await sql().query(
    `INSERT INTO engine.analysis_block
       (id, analysis_id, block_index, origin_course_edition_ids, destination_course_edition_ids,
        status, origin_credits_total, destination_credits_total, credits_system)
     VALUES ($1, $2, 0, $3, $4, 'condicional', $5, $6, $7)`,
    [
      id,
      analysisId,
      [home.editionId],
      [host.editionId],
      home.creditsValue,
      host.creditsValue,
      host.creditsSystem,
    ],
  );
  await sql().query(
    `INSERT INTO engine.analysis_claim (block_id, fragment_id, quoted_text, rationale)
     VALUES ($1, $2, $3, 'Título de la guía ficticia')`,
    [id, citation.fragmentId, citation.quote],
  );
  const exact: ProposalBlock = {
    id,
    analysisId,
    status: "condicional",
    originItems: [item(home)],
    destinationItems: [item(host)],
    citations: [citation],
    notes: null,
    ruleIds: [],
  };
  const changed = {
    ...exact,
    destinationItems: [item(replacement)],
    citations: [],
  };
  return { headers, exact, changed };
}

function request(
  headers: Headers,
  path: string,
  method = "GET",
  body?: unknown,
) {
  const h = new Headers(headers);
  if (body) h.set("content-type", "application/json");
  return new Request(
    `http://localhost:3000/api/estudiante/propuestas/${path}`,
    {
      method,
      headers: h,
      body: JSON.stringify(body),
    },
  );
}

function draftBody(block: ProposalBlock) {
  return {
    destinationInstitutionId: data.host.institutionId,
    title: "Propuesta ficticia",
    period: "S1",
    blocks: [{ ...block, status: "recomendada" }],
  };
}

async function saveNew(headers: Headers, block: ProposalBlock) {
  const response = await createDraft(
    request(headers, "borradores", "PUT", draftBody(block)),
  );
  expect(response.status).toBe(201);
  const { draft } = (await response.json()) as {
    draft: { id: string; blocks: ProposalBlock[] };
  };
  return draft;
}

const unattributed = { status: "sin_evaluar", analysisId: null };

describe("proposal attribution over HTTP (I2-10, D21)", () => {
  it("keeps the engine verdict only for the exact editions, even with both ids unchanged", async () => {
    const { headers, exact, changed } = await analysedBlock();
    const draft = await saveNew(headers, exact);
    expect(draft.blocks).toEqual([exact]);

    const path = `borradores/${draft.id}`;
    const params = Promise.resolve({ draftId: draft.id });
    const response = await updateDraft(
      request(headers, path, "PUT", {
        ...draftBody(changed),
        expectedRevision: 1,
      }),
      { params },
    );
    expect(response.status).toBe(200);
    const saved = {
      draft: { revision: 2, blocks: [{ ...changed, ...unattributed }] },
    };
    expect(await response.json()).toMatchObject(saved);
    const read = await readDraft(request(headers, path), { params });
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject(saved);
  });

  it.each(["originItems", "destinationItems"] as const)(
    "restores catalog fields for %s and keeps exact attribution on PUT and GET (#450)",
    async (side) => {
      const { headers, exact } = await analysedBlock();
      const draft = await saveNew(headers, exact);
      const tampered = {
        ...exact,
        [side]: exact[side].map((course) => ({
          ...course,
          courseId: randomUUID(),
          code: "FALSE-CODE",
          title: "Título ficticio alterado",
          creditsValue: "97",
          sourceDate: "2020-01-01",
          sourceUrl: "https://example.org/other",
        })),
      };

      const path = `borradores/${draft.id}`;
      const params = Promise.resolve({ draftId: draft.id });
      const response = await updateDraft(
        request(headers, path, "PUT", {
          ...draftBody(tampered),
          expectedRevision: 1,
        }),
        { params },
      );
      const saved = { draft: { revision: 2, blocks: [exact] } };
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject(saved);

      const read = await readDraft(request(headers, path), { params });
      expect(read.status).toBe(200);
      expect(await read.json()).toMatchObject(saved);
    },
  );

  it("ignores missing and invalid client statuses on both draft routes", async () => {
    const { headers, exact } = await analysedBlock();
    const body = draftBody(exact);
    const create = await createDraft(
      request(headers, "borradores", "PUT", {
        ...body,
        blocks: [{ ...exact, status: undefined }],
      }),
    );
    expect(create.status).toBe(201);
    const { draft } = await create.json();
    expect(draft.blocks).toEqual([exact]);
    const edit = await updateDraft(
      request(headers, `borradores/${draft.id}`, "PUT", {
        ...body,
        blocks: [{ ...exact, analysisId: null, status: "invalid" }],
        expectedRevision: 1,
      }),
      { params: Promise.resolve({ draftId: draft.id }) },
    );
    expect(edit.status).toBe(200);
    expect(await edit.json()).toMatchObject({
      draft: { blocks: [unattributed] },
    });
  });

  it.each(["foreign", "missing"])(
    "drops a %s analysis even when the editions match",
    async (source) => {
      const { exact, headers: owner } = await analysedBlock();
      const headers = source === "foreign" ? (await student()).headers : owner;
      const analysisId = source === "foreign" ? exact.analysisId : randomUUID();
      const draft = await saveNew(headers, { ...exact, analysisId });
      expect(draft.blocks).toMatchObject([{ id: exact.id, ...unattributed }]);
    },
  );

  it("preserves exact attribution in the snapshot and denies both reads to another student", async () => {
    const { headers, exact } = await analysedBlock();
    const { id: draftId } = await saveNew(headers, exact);
    const response = await createVersion(
      request(headers, "versiones", "POST", {
        draftId,
        idempotencyKey: randomUUID(),
      }),
    );
    expect(response.status).toBe(201);
    const { version } = await response.json();
    const versionId = version.id;
    expect(version.snapshot).toMatchObject({
      blocks: [
        { id: exact.id, analysisId: exact.analysisId, status: exact.status },
      ],
      analyses: [{ analysisId: exact.analysisId, blockIds: [exact.id] }],
      fragments: [{ fragmentId: data.citation.fragmentId }],
    });

    const other = await student();
    for (const denied of [
      await readDraft(request(other.headers, `borradores/${draftId}`), {
        params: Promise.resolve({ draftId }),
      }),
      await readVersion(request(other.headers, `versiones/${versionId}`), {
        params: Promise.resolve({ versionId }),
      }),
    ]) {
      expect(denied.status).toBe(403);
      expect(await denied.json()).toEqual({ error: "forbidden" });
    }
  });

  it("rechecks a legacy draft before freezing it and replays the same snapshot", async () => {
    const { headers, exact, changed } = await analysedBlock();
    const draft = await saveNew(headers, exact);
    // Reproduce a draft saved before D21 checked edition identity.
    await sql().query(
      "UPDATE mobility.proposal_draft SET blocks = $1 WHERE id = $2",
      [JSON.stringify([changed]), draft.id],
    );
    const body = { draftId: draft.id, idempotencyKey: randomUUID() };
    const save = () =>
      createVersion(request(headers, "versiones", "POST", body));
    const first = await save();
    expect(first.status).toBe(201);
    const { version } = await first.json();
    expect(version.snapshot).toMatchObject({
      blocks: [
        {
          id: exact.id,
          ...unattributed,
          destinationItems: [{ editionId: data.replacement.editionId }],
          citations: [],
        },
      ],
      analyses: [],
      fragments: [],
    });
    const replay = await save();
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ created: false, version });
  });
});

describe("the size of a draft over HTTP (I2-10)", () => {
  it("has one limit, for what is stored, and a stored draft can be saved again", async () => {
    const { headers, exact } = await analysedBlock();
    const saved = await saveNew(headers, exact);
    const path = `borradores/${saved.id}`;
    const params = Promise.resolve({ draftId: saved.id });
    const read = async () => {
      const response = await readDraft(request(headers, path), { params });
      expect(response.status).toBe(200);
      const { draft } = (await response.json()) as {
        draft: Parameters<typeof draftFields>[0] & { revision: number };
      };
      return draft;
    };
    const put = (body: object) =>
      updateDraft(request(headers, path, "PUT", body), { params });
    const small = await read();

    // Read and sent again, the largest draft is the same draft.
    const largest = fillDraft(small, MAX_PROPOSAL_DRAFT_BYTES);
    expect((await put({ ...largest, expectedRevision: 1 })).status).toBe(200);
    const stored = await read();
    expect(draftFields(stored)).toEqual(largest);
    expect(
      (await put({ ...draftFields(stored), expectedRevision: 2 })).status,
    ).toBe(200);

    const over = fillDraft(small, MAX_PROPOSAL_DRAFT_BYTES + 1);
    // Below the limit as sent, above it with the fields of the catalog.
    const abbreviated = {
      ...over,
      blocks: over.blocks.map((block) =>
        block.id === exact.id
          ? {
              ...exact,
              destinationItems: exact.destinationItems.map((course) => ({
                ...course,
                title: "A",
                sourceUrl: null,
              })),
            }
          : block,
      ),
    };
    expect(Buffer.byteLength(JSON.stringify(abbreviated))).toBeLessThan(
      MAX_PROPOSAL_DRAFT_BYTES,
    );
    // More than the API reads.
    const huge = { ...over, title: "x".repeat(2 * 1024 * 1024) };
    for (const body of [over, abbreviated, huge]) {
      const response = await put({ ...body, expectedRevision: 3 });
      expect(response.status).toBe(413);
      expect(await response.json()).toEqual({ error: "too_large" });
    }
    expect(await read()).toMatchObject({ ...largest, revision: 3 });

    // The first save has the same limit and leaves nothing behind.
    const other = await student();
    const first = await createDraft(
      request(other.headers, "borradores", "PUT", {
        ...fillDraft(small, MAX_PROPOSAL_DRAFT_BYTES + 1000),
        destinationInstitutionId: data.host.institutionId,
      }),
    );
    expect(first.status).toBe(413);
    expect(await first.json()).toEqual({ error: "too_large" });
    const { rows } = await sql().query(
      "SELECT 1 FROM mobility.proposal_draft WHERE user_id = $1",
      [other.context.userId],
    );
    expect(rows).toEqual([]);
  });

  it("lets a draft stored above the limit get smaller step by step", async () => {
    const { headers, exact } = await analysedBlock();
    const saved = await saveNew(headers, exact);
    const path = `borradores/${saved.id}`;
    const params = Promise.resolve({ draftId: saved.id });
    const first = (await (
      await readDraft(request(headers, path), { params })
    ).json()) as { draft: Parameters<typeof draftFields>[0] };
    const old = fillDraft(first.draft, MAX_PROPOSAL_DRAFT_BYTES + 400_000);
    await sql().query(
      "UPDATE mobility.proposal_draft SET blocks = $1, doubts = $2 WHERE id = $3",
      [JSON.stringify(old.blocks), JSON.stringify(old.doubts), saved.id],
    );
    const same = { ...old, title: `${old.title.slice(0, -1)}x` };
    const larger = { ...old, title: `${old.title}x` };
    const smaller = { ...old, blocks: old.blocks.slice(0, -1) };
    const byDraft = (body: object) =>
      updateDraft(request(headers, path, "PUT", body), { params });
    const byDestination = (body: object) =>
      createDraft(
        request(headers, "borradores", "PUT", {
          ...body,
          destinationInstitutionId: data.host.institutionId,
        }),
      );
    for (const put of [byDraft, byDestination])
      for (const body of [same, larger]) {
        const response = await put({ ...body, expectedRevision: 1 });
        expect(response.status).toBe(413);
        expect(await response.json()).toEqual({ error: "too_large" });
      }

    // Still above the limit, but less than before.
    expect(Buffer.byteLength(JSON.stringify(smaller))).toBeGreaterThan(
      MAX_PROPOSAL_DRAFT_BYTES,
    );
    expect((await byDraft({ ...smaller, expectedRevision: 1 })).status).toBe(
      200,
    );
    const doubts = smaller.doubts.slice(0, -1);
    expect(
      (await byDestination({ ...smaller, doubts, expectedRevision: 2 })).status,
    ).toBe(200);
    expect((await byDraft({ ...smaller, expectedRevision: 3 })).status).toBe(
      413,
    );
  });
});
