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
import { listFragmentsByIds } from "@ea/sources";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  DELETE as deleteDraft,
  GET as readDraft,
  PUT as updateDraft,
} from "../../apps/web/src/app/api/estudiante/propuestas/borradores/[draftId]/route.ts";
import { PUT as createDraft } from "../../apps/web/src/app/api/estudiante/propuestas/borradores/route.ts";
import { POST as exportPdf } from "../../apps/web/src/app/api/estudiante/propuestas/versiones/[versionId]/exportar/route.ts";
import { GET as readVersion } from "../../apps/web/src/app/api/estudiante/propuestas/versiones/[versionId]/route.ts";
import { POST as createVersion } from "../../apps/web/src/app/api/estudiante/propuestas/versiones/route.ts";
import { readText } from "../../packages/core/mobility/src/proposal-pdf-reader-fixture.ts";
import { draftFields, fillDraft } from "../fixtures/large-draft.ts";
import { seedPublicCatalog } from "../fixtures/public-catalog.ts";
import {
  closeSql,
  cookieHeaders,
  newEmail,
  PASSWORD,
  pageHeaders,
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
  const [fragment] = await listFragmentsByIds([fragmentId]);
  if (!fragment) throw new Error("Missing synthetic fragment");
  const citation = {
    fragmentId,
    quote: host.title,
    sourceUrl: host.sourceUrl,
    capturedAt: fragment.capturedAt.toISOString(),
    locator: null,
    textFingerprint: fragment.textFingerprint,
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
  return {
    email,
    context: result.context,
    headers: await pageHeaders(cookieHeaders(headers)),
  };
}

async function analysedBlock() {
  const { home, host, citation, replacement } = data;
  const { email, context, headers } = await student();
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
  return { email, headers, exact, changed };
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
        expectedRevision: 1,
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
    const body = {
      draftId: draft.id,
      idempotencyKey: randomUUID(),
      expectedRevision: 1,
    };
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

describe("a saved block whose analysis needs review (M6-25)", () => {
  async function reviewed() {
    const { headers, exact, changed } = await analysedBlock();
    const review = () =>
      sql().query(
        "UPDATE engine.analysis SET status = 'needs_review' WHERE id = $1",
        [exact.analysisId],
      );
    const save = async (
      draftId: string,
      block: ProposalBlock,
      expectedRevision: number,
    ) => {
      const response = await updateDraft(
        request(headers, `borradores/${draftId}`, "PUT", {
          ...draftBody(block),
          expectedRevision,
        }),
        { params: Promise.resolve({ draftId }) },
      );
      expect(response.status).toBe(200);
      return (await response.json()).draft.blocks as ProposalBlock[];
    };
    return { headers, exact, changed, review, save };
  }

  it("keeps where it came from while it is untouched, and loses it with its editions", async () => {
    const { headers, exact, changed, review, save } = await reviewed();
    const { id } = await saveNew(headers, exact);
    await review();
    const noted = { ...exact, notes: "Preguntar el horario" };
    expect(await save(id, noted, 1)).toEqual([noted]);
    expect(await save(id, changed, 2)).toMatchObject([unattributed]);
    // What was lost is not recovered by sending it again.
    expect(await save(id, exact, 3)).toMatchObject([unattributed]);
  });

  it("takes its quotes from the analysis, never from the request", async () => {
    const { headers, exact, review, save } = await reviewed();
    const invented = {
      ...data.citation,
      fragmentId: null,
      quote: "Una frase que la guía no dice.",
    };
    const forged = { ...exact, citations: [invented] };
    const draft = await saveNew(headers, forged);
    expect(draft.blocks).toEqual([exact]);
    await review();
    expect(await save(draft.id, forged, 1)).toEqual([exact]);
    // Nor from a draft stored before this was checked.
    await sql().query(
      "UPDATE mobility.proposal_draft SET blocks = $1 WHERE id = $2",
      [JSON.stringify([forged]), draft.id],
    );
    const frozen = await createVersion(
      request(headers, "versiones", "POST", {
        draftId: draft.id,
        idempotencyKey: randomUUID(),
        expectedRevision: 2,
      }),
    );
    expect(frozen.status).toBe(201);
    expect((await frozen.json()).version.snapshot).toMatchObject({
      blocks: [{ analysisId: exact.analysisId, citations: exact.citations }],
      fragments: [{ fragmentId: data.citation.fragmentId }],
    });
    // A block by hand still carries the quotes the student gives it.
    expect(
      await save(draft.id, { ...forged, analysisId: null }, 2),
    ).toMatchObject([{ ...unattributed, citations: [invented] }]);
  });

  it("does not take it from a request that brings the block for the first time", async () => {
    const { headers, exact, review, save } = await reviewed();
    await review();
    const draft = await saveNew(headers, exact);
    expect(draft.blocks).toMatchObject([unattributed]);
    expect(await save(draft.id, exact, 1)).toMatchObject([unattributed]);
  });
});

describe("a new version of a proposal whose evaluation expired (M6-25)", () => {
  const expiries = {
    "the selection was saved again": async (email: string) => {
      const { institutionId, degreeId, studyPlanId } = data.origin;
      const saved = await saveStudentContext(
        await loadUserActorByEmail(email),
        {
          institutionId,
          degreeId,
          studyPlanId,
          period: "S2",
          originCourseIds: [data.home.courseId],
        },
      );
      if (!saved.ok) throw new Error(saved.error);
    },
    "its analysis needs review": async (_: string, analysisId: string) => {
      await sql().query(
        "UPDATE engine.analysis SET status = 'needs_review' WHERE id = $1",
        [analysisId],
      );
    },
  };

  it.each(Object.entries(expiries))(
    "does not claim it when %s, and leaves the earlier versions as they were",
    async (_, expire) => {
      const { email, headers, exact } = await analysedBlock();
      const { id: draftId } = await saveNew(headers, exact);
      const freeze = async () => {
        const response = await createVersion(
          request(headers, "versiones", "POST", {
            draftId,
            idempotencyKey: randomUUID(),
            expectedRevision: 1,
          }),
        );
        expect(response.status).toBe(201);
        return (await response.json()).version;
      };
      const pdf = async (versionId: string) => {
        const response = await exportPdf(
          request(headers, `versiones/${versionId}/exportar`, "POST"),
          { params: Promise.resolve({ versionId }) },
        );
        expect(response.status).toBe(200);
        return Buffer.from(await response.arrayBuffer());
      };
      const before = await freeze();
      expect(before.snapshot.blocks).toMatchObject([{ status: exact.status }]);
      const printed = await pdf(before.id);
      expect(readText(printed)).toContain("Equivalencia 1 · Condicional");

      await expire(email, exact.analysisId ?? "");
      const after = await freeze();
      // It still says which analysis it came from, with the existing statuses.
      expect(after.snapshot).toMatchObject({
        blocks: [
          {
            id: exact.id,
            status: "sin_evaluar",
            analysisId: exact.analysisId,
          },
        ],
        analyses: [{ analysisId: exact.analysisId, blockIds: [exact.id] }],
      });
      expect(readText(await pdf(after.id))).toContain(
        "Equivalencia 1 · Sin evaluar",
      );

      const read = await readVersion(
        request(headers, `versiones/${before.id}`),
        { params: Promise.resolve({ versionId: before.id }) },
      );
      expect((await read.json()).version).toEqual(before);
      expect((await pdf(before.id)).equals(printed)).toBe(true);
      // The draft keeps what the analysis said: only its claim expired.
      const draft = await readDraft(request(headers, `borradores/${draftId}`), {
        params: Promise.resolve({ draftId }),
      });
      expect((await draft.json()).draft).toMatchObject({
        revision: 1,
        blocks: [exact],
      });
    },
  );
});

describe("two tabs on the same proposal draft (I2-10)", () => {
  async function openInTwoTabs() {
    const { headers, exact } = await analysedBlock();
    const draft = await saveNew(headers, exact);
    const params = Promise.resolve({ draftId: draft.id });
    const path = `borradores/${draft.id}`;
    return {
      draftId: draft.id,
      headers,
      exact,
      edit: (title: string, expectedRevision: number, block = exact) =>
        updateDraft(
          request(headers, path, "PUT", {
            ...draftBody(block),
            title,
            expectedRevision,
          }),
          { params },
        ),
      read: async () => {
        const response = await readDraft(request(headers, path), { params });
        return { status: response.status, ...(await response.json()) };
      },
      remove: (query: string, as = headers) =>
        deleteDraft(request(as, `${path}${query}`, "DELETE"), { params }),
      freeze: (body: object, as = headers) =>
        createVersion(
          request(as, "versiones", "POST", { draftId: draft.id, ...body }),
        ),
    };
  }

  it("deletes only the revision the student has seen", async () => {
    const tab = await openInTwoTabs();
    expect((await tab.edit("Guardada en la otra pestaña", 1)).status).toBe(200);

    // A client that sends no revision cannot skip the check.
    for (const query of ["", "?expectedRevision=1", "?expectedRevision=3"]) {
      const stale = await tab.remove(query);
      expect(stale.status, query).toBe(409);
      expect(await stale.json()).toEqual({
        error: "conflict",
        currentRevision: 2,
      });
    }
    for (const query of ["?expectedRevision=", "?expectedRevision=dos"])
      expect((await tab.remove(query)).status, query).toBe(400);

    // Another student learns nothing, whatever revision they send.
    const other = await student();
    for (const query of ["", "?expectedRevision=1", "?expectedRevision=2"]) {
      const foreign = await tab.remove(query, other.headers);
      expect(foreign.status, query).toBe(403);
      expect(await foreign.json()).toEqual({ error: "forbidden" });
    }
    expect(await tab.read()).toMatchObject({
      status: 200,
      draft: { revision: 2, title: "Guardada en la otra pestaña" },
    });

    expect((await tab.remove("?expectedRevision=2")).status).toBe(200);
    expect((await tab.read()).status).toBe(403);
  });

  /** Takes a lock in another session, and lets go of it when told. */
  async function hold(statement: string, values: unknown[]) {
    const holder = await sql().connect();
    await holder.query("BEGIN");
    await holder.query(statement, values);
    return async () => {
      await holder.query("COMMIT");
      holder.release();
    };
  }

  const waiting = (count: number) =>
    vi.waitFor(
      async () => {
        const { rowCount } = await sql().query(
          `SELECT FROM pg_stat_activity
           WHERE datname = current_database() AND wait_event_type = 'Lock'
             AND cardinality(pg_blocking_pids(pid)) > 0`,
        );
        expect(rowCount).toBe(count);
      },
      { timeout: 10_000, interval: 20 },
    );

  it.each(["save", "delete"] as const)(
    "a %s that arrives first wins, and the other one changes nothing",
    async (winner) => {
      const tab = await openInTwoTabs();
      const release = await hold(
        "SELECT FROM mobility.proposal_draft WHERE id = $1 FOR UPDATE",
        [tab.draftId],
      );
      const save = () => tab.edit("A la vez", 1);
      const remove = () => tab.remove("?expectedRevision=1");
      const first = winner === "save" ? save() : remove();
      await waiting(1);
      const second = winner === "save" ? remove() : save();
      await waiting(2);
      await release();

      expect((await first).status).toBe(200);
      const lost = await second;
      if (winner === "save") {
        expect(lost.status).toBe(409);
        expect(await lost.json()).toEqual({
          error: "conflict",
          currentRevision: 2,
        });
        expect(await tab.read()).toMatchObject({
          draft: { revision: 2, title: "A la vez" },
        });
      } else {
        // The same answer as any draft that does not exist.
        expect(lost.status).toBe(403);
        expect(await lost.json()).toEqual({ error: "forbidden" });
        expect((await tab.read()).status).toBe(403);
      }
    },
  );

  it.each(["save", "delete"] as const)(
    "a version that waits its turn does not freeze a draft with a %s in between",
    async (change) => {
      const tab = await openInTwoTabs();
      const { draft } = await tab.read();
      const release = await hold("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `ea.proposal_version:${draft.userId}:${draft.destinationInstitutionId}`,
      ]);
      const idempotencyKey = randomUUID();
      const freezing = tab.freeze({ idempotencyKey, expectedRevision: 1 });
      await waiting(1);
      const changed =
        change === "save"
          ? await tab.edit("Guardada mientras esperaba", 1)
          : await tab.remove("?expectedRevision=1");
      expect(changed.status).toBe(200);
      await release();

      const refused = await freezing;
      if (change === "save") {
        expect(refused.status).toBe(409);
        expect(await refused.json()).toEqual({
          error: "conflict",
          currentRevision: 2,
        });
        const next = await tab.freeze({ idempotencyKey, expectedRevision: 2 });
        expect(next.status).toBe(201);
        expect((await next.json()).version).toMatchObject({
          versionNumber: 1,
          snapshot: { title: "Guardada mientras esperaba" },
        });
      } else {
        expect(refused.status).toBe(403);
        expect(await refused.json()).toEqual({ error: "forbidden" });
        const { rowCount } = await sql().query(
          "SELECT FROM mobility.proposal_version WHERE draft_id = $1",
          [tab.draftId],
        );
        expect(rowCount).toBe(0);
      }
    },
  );

  it("dates a save when it is written, not when it started, so it is never taken for part of a version (I2-10)", async () => {
    const tab = await openInTwoTabs();
    // A lock that lets a version read the draft, and makes a save wait.
    const release = await hold(
      "SELECT FROM mobility.proposal_draft WHERE id = $1 FOR SHARE",
      [tab.draftId],
    );
    const saving = tab.edit("Después de la versión", 1);
    await waiting(1);
    const frozen = await tab.freeze({
      idempotencyKey: randomUUID(),
      expectedRevision: 1,
    });
    expect(frozen.status).toBe(201);
    const { version } = await frozen.json();
    await release();

    expect((await saving).status).toBe(200);
    const { draft } = await tab.read();
    expect(draft).toMatchObject({
      revision: 2,
      title: "Después de la versión",
    });
    expect(version.snapshot.title).not.toBe(draft.title);
    // «Mis propuestas» compares these two to say «guardado como v1».
    expect(Date.parse(draft.updatedAt)).toBeGreaterThan(
      Date.parse(version.createdAt),
    );
  });

  it("does not claim an evaluation when another guide is preferred while the version waits", async () => {
    const shared = data;
    data = await catalogues();
    try {
      const tab = await openInTwoTabs();
      const { draft } = await tab.read();
      const release = await hold("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `ea.proposal_version:${draft.userId}:${draft.destinationInstitutionId}`,
      ]);
      const freezing = tab.freeze({
        idempotencyKey: randomUUID(),
        expectedRevision: 1,
      });
      await waiting(1);
      // The guide of a later year is preferred, and replaces no other.
      await sql().query(
        `INSERT INTO catalog.course_edition
         SELECT (jsonb_populate_record(edition, jsonb_build_object(
           'id', $2::text, 'academic_year', '2027-28', 'supersedes_edition_id', NULL
         ))).* FROM catalog.course_edition edition WHERE id = $1`,
        [data.home.editionId, randomUUID()],
      );
      await release();

      const response = await freezing;
      expect(response.status).toBe(201);
      expect((await response.json()).version.snapshot.blocks).toMatchObject([
        { id: tab.exact.id, status: "sin_evaluar" },
      ]);
    } finally {
      data = shared;
    }
  });

  it("never updates a draft created again through the route that creates them", async () => {
    const tab = await openInTwoTabs();
    expect((await tab.remove("?expectedRevision=1")).status).toBe(200);
    const again = await saveNew(tab.headers, tab.exact);
    const late = await createDraft(
      request(tab.headers, "borradores", "PUT", {
        ...draftBody(tab.exact),
        title: "Escrita sobre el borrador anterior",
        expectedRevision: 1,
      }),
    );
    expect(late.status).toBe(409);
    expect(await late.json()).toEqual({
      error: "conflict",
      currentRevision: 1,
    });
    const read = await readDraft(
      request(tab.headers, `borradores/${again.id}`),
      { params: Promise.resolve({ draftId: again.id }) },
    );
    expect((await read.json()).draft).toMatchObject({
      revision: 1,
      title: "Propuesta ficticia",
    });
  });

  it("freezes only the revision the student has seen, and still replays a retry", async () => {
    const tab = await openInTwoTabs();
    const idempotencyKey = randomUUID();
    const seen = { idempotencyKey, expectedRevision: 1 };
    const first = await tab.freeze(seen);
    expect(first.status).toBe(201);
    const { version } = await first.json();

    expect((await tab.edit("Guardada en la otra pestaña", 1)).status).toBe(200);
    // The answer to the first attempt was lost: its retry is the same version.
    const replay = await tab.freeze(seen);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ created: false, version });

    const retried = randomUUID();
    for (const stale of [{}, { expectedRevision: 1 }]) {
      const response = await tab.freeze({ idempotencyKey: retried, ...stale });
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({
        error: "conflict",
        currentRevision: 2,
      });
    }
    const other = await student();
    const foreign = await tab.freeze(
      { idempotencyKey: randomUUID(), expectedRevision: 2 },
      other.headers,
    );
    expect(foreign.status).toBe(403);
    expect(await foreign.json()).toEqual({ error: "forbidden" });

    // A rejected attempt does not use up its key.
    const current = await tab.freeze({
      idempotencyKey: retried,
      expectedRevision: 2,
    });
    expect(current.status).toBe(201);
    expect((await current.json()).version).toMatchObject({
      versionNumber: 2,
      snapshot: { title: "Guardada en la otra pestaña" },
    });
  });

  it("stores an unreadable source date as unknown, also in a draft that already had it", async () => {
    const tab = await openInTwoTabs();
    const [course] = tab.exact.originItems;
    if (!course) throw new Error("block without origin");
    const undated = {
      ...tab.exact,
      analysisId: null,
      originItems: [{ ...course, editionId: null, sourceDate: "s/f." }],
      citations: [
        { ...data.citation, fragmentId: null, capturedAt: "sin fecha" },
      ],
    };
    await sql().query(
      "UPDATE mobility.proposal_draft SET blocks = $1 WHERE id = $2",
      [JSON.stringify([undated]), tab.draftId],
    );
    const frozen = await tab.freeze({
      idempotencyKey: randomUUID(),
      expectedRevision: 1,
    });
    expect(frozen.status).toBe(201);
    const [saved] = (await frozen.json()).version.snapshot.blocks;
    expect(saved.originItems[0].sourceDate).toBeNull();
    expect(saved.citations[0].capturedAt).toBeNull();

    expect((await tab.edit("Con fecha ilegible", 1, undated)).status).toBe(200);
    const { draft } = await tab.read();
    expect(draft.blocks[0].originItems[0].sourceDate).toBeNull();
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
    for (const body of [same, larger]) {
      const response = await byDraft({ ...body, expectedRevision: 1 });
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
      (await byDraft({ ...smaller, doubts, expectedRevision: 2 })).status,
    ).toBe(200);
    expect((await byDraft({ ...smaller, expectedRevision: 3 })).status).toBe(
      413,
    );
  });
});
