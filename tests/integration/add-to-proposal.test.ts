import { randomUUID } from "node:crypto";
import { closeDb } from "@ea/db";
import { listDestinationAnalyses } from "@ea/engine";
import { getAuth, loadUserActorByEmail } from "@ea/identity";
import { closeJobs } from "@ea/jobs";
import {
  deleteProposalDraft,
  getStudentContext,
  listProposalDrafts,
  listProposalVersions,
  saveProposalDraft,
  saveProposalVersion,
  saveStudentContext,
} from "@ea/mobility";
import { afterAll, describe, expect, it } from "vitest";
import { POST as addBlockRoute } from "../../apps/web/src/app/api/estudiante/propuestas/bloques/route.ts";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import {
  closeSql,
  cookieHeaders,
  newEmail,
  PASSWORD,
  pageHeaders,
  sql,
  verificationTokenFor,
} from "./helpers.ts";

// «Añadir a mi propuesta» (M6-05) on the fictitious seed:demo scenario:
// Bologna has a draft with its first and third blocks (revision 2, one saved
// version), Brno's analysis needs review and Łódź is still queued.

afterAll(async () => {
  await closeJobs();
  await closeDb();
  await closeSql();
});

async function verifiedAccount(): Promise<string> {
  const email = newEmail();
  await getAuth().api.signUpEmail({
    body: { email, password: PASSWORD, name: "" },
  });
  await getAuth().api.verifyEmail({
    query: { token: verificationTokenFor(email) },
  });
  return email;
}

async function signInHeaders(email: string): Promise<Headers> {
  const { headers } = await getAuth().api.signInEmail({
    body: { email, password: PASSWORD },
    returnHeaders: true,
  });
  return pageHeaders(cookieHeaders(headers));
}

function post(headers: Headers | undefined, body: unknown): Promise<Response> {
  const h = new Headers(headers);
  h.set("content-type", "application/json");
  return addBlockRoute(
    new Request("http://localhost:3000/api/estudiante/propuestas/bloques", {
      method: "POST",
      headers: h,
      body: JSON.stringify(body),
    }),
  );
}

describe("add a block to the proposal from the evidence (M6-05)", () => {
  it("adds whole blocks with revision checks, overlap warnings and permissions, and never saves a version", async () => {
    const email = await verifiedAccount();
    const seeded = await seedDemo(email, new Date());
    const [bo, br, lo] = seeded.destinations;
    const actor = await loadUserActorByEmail(email);
    const headers = await signInHeaders(email);

    const analyses = await listDestinationAnalyses(actor);
    if (!analyses.ok) throw new Error(analyses.error);
    const latest = (destination: string | undefined) =>
      analyses.analyses
        .filter((a) => a.destinationInstitutionId === destination)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    const boAnalysis = latest(bo);
    const [bo1, bo2] = boAnalysis?.blocks ?? [];
    if (!boAnalysis || !bo1 || !bo2) throw new Error("bologna analysis");

    const draftFor = async (destination: string | undefined) => {
      const drafts = await listProposalDrafts(actor);
      if (!drafts.ok) throw new Error(drafts.error);
      return drafts.drafts.find(
        (d) => d.destinationInstitutionId === destination,
      );
    };
    const versionCount = async () => {
      const versions = await listProposalVersions(actor);
      if (!versions.ok) throw new Error(versions.error);
      return versions.versions.length;
    };
    const draft = await draftFor(bo);
    if (!draft) throw new Error("bologna draft");
    expect(draft.revision).toBe(2);
    expect(await versionCount()).toBe(1);

    const add = { analysisId: boAnalysis.id, blockId: bo2.id };

    // Not signed in, a malformed body or fields that are not allowed.
    expect((await post(undefined, add)).status).toBe(401);
    expect((await post(headers, { ...add, blockId: "" })).status).toBe(400);
    expect(
      (
        await post(headers, {
          ...add,
          expectedDraftId: draft.id,
          expectedRevision: 2,
          title: "x",
        })
      ).status,
    ).toBe(400);
    expect((await post(headers, { ...add, analysisId: "nope" })).status).toBe(
      400,
    );
    // A page opened before the draft was sent learns that it has to refresh,
    // even at the right revision; a malformed request is still refused.
    const older = await post(headers, { ...add, expectedRevision: 2 });
    expect(older.status).toBe(409);
    expect(await older.json()).toEqual({ error: "conflict" });
    for (const wrong of [
      { expectedRevision: 0 },
      { expectedRevision: 2, replaceBlockIds: "b" },
      { expectedRevision: 2, expectedDraftId: null },
      { expectedRevision: 2, expectedDraftId: "nope" },
    ])
      expect((await post(headers, { ...add, ...wrong })).status).toBe(400);
    const untouched = await listProposalDrafts(actor);
    expect(untouched.ok && untouched.drafts).toContainEqual(draft);
    expect(
      (await post(headers, { ...add, expectedDraftId: draft.id })).status,
    ).toBe(400);

    // A stale revision (another tab saved meanwhile) changes nothing.
    const stale = await post(headers, {
      ...add,
      expectedDraftId: draft.id,
      expectedRevision: 1,
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({
      error: "conflict",
      currentRevision: 2,
    });
    // Neither does thinking there is no draft when there is one.
    expect((await post(headers, add)).status).toBe(409);

    // Redes I, with its doubt, is added whole; no version is saved.
    const added = await post(headers, {
      ...add,
      expectedDraftId: draft.id,
      expectedRevision: 2,
    });
    expect(added.status).toBe(200);
    expect(await added.json()).toMatchObject({
      outcome: "added",
      draftId: draft.id,
      revision: 3,
      created: false,
      replaced: [],
    });
    const afterAdd = await draftFor(bo);
    expect(afterAdd?.blocks.map((b) => b.id)).toEqual([
      ...draft.blocks.map((b) => b.id),
      bo2.id,
    ]);
    const addedBlock = afterAdd?.blocks.at(-1);
    expect(addedBlock?.analysisId).toBe(boAnalysis.id);
    expect(addedBlock?.status).toBe(bo2.status);
    expect(addedBlock?.citations.length).toBeGreaterThan(0);
    expect(afterAdd?.doubts.some((d) => d.blockId === bo2.id)).toBe(true);
    expect(await versionCount()).toBe(1);

    // Adding it again is a no-op.
    const again = await post(headers, {
      ...add,
      expectedDraftId: draft.id,
      expectedRevision: 3,
    });
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({
      outcome: "already_included",
      revision: 3,
    });

    // A hand-made block that already covers Estadística II overlaps with the
    // first block of the analysis: the student has to agree to replace it.
    const manual = {
      ...draft.blocks[0],
      id: "manual-est",
      analysisId: null,
    };
    const withManual = await saveProposalDraft(
      actor,
      {
        academicYear: draft.academicYear,
        period: draft.period,
        title: draft.title,
        expectedRevision: 3,
        blocks: [manual, ...(afterAdd?.blocks.slice(1) ?? [])],
        doubts: afterAdd?.doubts ?? [],
      },
      { draftId: draft.id },
    );
    if (!withManual.ok) throw new Error(withManual.error);
    const first = { analysisId: boAnalysis.id, blockId: bo1.id };
    const overlap = await post(headers, {
      ...first,
      expectedDraftId: draft.id,
      expectedRevision: 4,
    });
    expect(overlap.status).toBe(409);
    expect(await overlap.json()).toMatchObject({
      error: "overlap",
      currentRevision: 4,
      overlaps: [{ blockId: "manual-est" }],
    });
    const replaced = await post(headers, {
      ...first,
      expectedDraftId: draft.id,
      expectedRevision: 4,
      replaceBlockIds: ["manual-est"],
    });
    expect(replaced.status).toBe(200);
    expect(await replaced.json()).toMatchObject({
      outcome: "added",
      revision: 5,
      replaced: ["manual-est"],
    });
    const afterReplace = await draftFor(bo);
    expect(afterReplace?.blocks.map((b) => b.id)).not.toContain("manual-est");
    expect(afterReplace?.blocks.map((b) => b.id)).toContain(bo1.id);

    // Brno's guide changed (needs review) and Łódź is queued: not addable.
    for (const destination of [br, lo]) {
      const analysis = latest(destination);
      if (!analysis) throw new Error("analysis");
      const res = await post(headers, {
        analysisId: analysis.id,
        blockId: analysis.blocks[0]?.id ?? "none",
      });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "not_ready" });
    }
    // A block that is not in the analysis.
    expect(
      (
        await post(headers, {
          analysisId: boAnalysis.id,
          blockId: "not-a-block",
          expectedDraftId: draft.id,
          expectedRevision: 5,
        })
      ).status,
    ).toBe(400);

    // Another student cannot add from this analysis, nor learn about it.
    const other = await verifiedAccount();
    const otherHeaders = await signInHeaders(other);
    const foreign = await post(otherHeaders, {
      ...add,
      expectedDraftId: draft.id,
      expectedRevision: 5,
    });
    expect(foreign.status).toBe(403);
    expect(await foreign.json()).toEqual({ error: "forbidden" });
    expect((await draftFor(bo))?.revision).toBe(5);

    // Without a draft, adding creates one with the default title.
    const removed = await deleteProposalDraft(actor, draft.id, {
      expectedRevision: 5,
    });
    if (!removed.ok) throw new Error(removed.error);
    const created = await post(headers, add);
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({
      outcome: "added",
      revision: 1,
      created: true,
    });
    const fresh = await draftFor(bo);
    expect(fresh?.title).toBe("Propuesta para Bolonia (demostración)");
    expect(fresh?.blocks.map((b) => b.id)).toEqual([bo2.id]);
    expect(await versionCount()).toBe(1);

    // Several at once (M6-25): all of them in one change, or none.
    const others = boAnalysis.blocks.filter((b) => b.id !== bo2.id);
    const many = {
      analysisId: boAnalysis.id,
      blockId: bo1.id,
      alsoBlockIds: others.map((b) => b.id),
      expectedDraftId: fresh?.id,
      expectedRevision: 1,
    };
    // A real block, but of another analysis of the same student.
    const elsewhere = latest(br)?.blocks[0]?.id;
    if (!elsewhere) throw new Error("block of another analysis");
    expect(boAnalysis.blocks.map((b) => b.id)).not.toContain(elsewhere);
    for (const bad of [
      { ...many, alsoBlockIds: [elsewhere] },
      { ...many, alsoBlockIds: "all" },
      { ...many, alsoBlockIds: [1] },
      { ...many, alsoBlockIds: [bo1.id, "not-a-block"] },
    ])
      expect((await post(headers, bad)).status).toBe(400);
    expect((await post(otherHeaders, many)).status).toBe(403);
    expect((await draftFor(bo))?.revision).toBe(1);
    const all = await post(headers, many);
    expect(all.status).toBe(200);
    expect(await all.json()).toMatchObject({ outcome: "added", revision: 2 });
    expect((await draftFor(bo))?.blocks.map((b) => b.id)).toEqual([
      bo2.id,
      ...others.map((b) => b.id),
    ]);
    expect(await versionCount()).toBe(1);
  });

  it("refuses another draft at the same revision and an analysis older than the selection", async () => {
    const email = await verifiedAccount();
    const [bo] = (await seedDemo(email, new Date())).destinations;
    const actor = await loadUserActorByEmail(email);
    const headers = await signInHeaders(email);
    const analyses = await listDestinationAnalyses(actor);
    if (!analyses.ok) throw new Error(analyses.error);
    const analysis = analyses.analyses.find(
      (a) => a.destinationInstitutionId === bo,
    );
    const [bo1, bo2, bo3] = analysis?.blocks ?? [];
    if (!analysis || !bo1 || !bo2 || !bo3) throw new Error("bologna analysis");
    const draft = async () => {
      const drafts = await listProposalDrafts(actor);
      if (!drafts.ok) throw new Error(drafts.error);
      return drafts.drafts.find((d) => d.destinationInstitutionId === bo);
    };

    // Another tab deletes the draft in view and starts one, up to its revision.
    const seen = await draft();
    if (!seen) throw new Error("bologna draft");
    await deleteProposalDraft(actor, seen.id, {
      expectedRevision: seen.revision,
    });
    const add = (blockId: string, over: object) =>
      post(headers, { analysisId: analysis.id, blockId, ...over });
    expect(
      (
        await add(bo1.id, {
          expectedDraftId: seen.id,
          expectedRevision: seen.revision,
        })
      ).status,
      "there is no draft any more",
    ).toBe(409);
    expect((await add(bo1.id, { expectedDraftId: null })).status).toBe(201);
    const first = { expectedDraftId: (await draft())?.id, expectedRevision: 1 };
    expect((await add(bo3.id, first)).status).toBe(200);
    const fresh = await draft();
    expect(fresh?.revision).toBe(seen.revision);
    expect(fresh?.id).not.toBe(seen.id);

    const other = await add(bo2.id, {
      expectedDraftId: seen.id,
      expectedRevision: seen.revision,
    });
    expect(other.status).toBe(409);
    expect(await other.json()).toEqual({
      error: "conflict",
      currentRevision: seen.revision,
    });
    expect(
      (await add(bo2.id, { expectedDraftId: "nope", expectedRevision: 1 }))
        .status,
    ).toBe(400);
    expect(await draft()).toEqual(fresh);

    // The selection is saved again: that analysis is no longer of today.
    const current = await getStudentContext(actor);
    if (!current.ok || !current.context) throw new Error("context");
    const c = current.context;
    const saved = await saveStudentContext(actor, {
      institutionId: c.institutionId,
      degreeId: c.degreeId,
      studyPlanId: c.studyPlanId,
      academicYear: c.academicYear,
      period: "S2",
      languages: c.languages,
      originCourseIds: c.originCourseIds,
    });
    if (!saved.ok) throw new Error(saved.error);
    const old = await add(bo2.id, {
      expectedDraftId: fresh?.id,
      expectedRevision: fresh?.revision,
    });
    expect(old.status).toBe(409);
    expect(await old.json()).toEqual({ error: "not_ready" });
    // What was already there stays.
    expect(await draft()).toEqual(fresh);
  });

  async function bologna() {
    const email = await verifiedAccount();
    const [bo] = (await seedDemo(email, new Date())).destinations;
    const actor = await loadUserActorByEmail(email);
    const headers = await signInHeaders(email);
    const analyses = await listDestinationAnalyses(actor);
    if (!analyses.ok) throw new Error(analyses.error);
    const analysis = analyses.analyses.find(
      (a) => a.destinationInstitutionId === bo,
    );
    const block = analysis?.blocks[1];
    if (!analysis || !block || actor.kind !== "user")
      throw new Error("bologna analysis");
    const draft = async () => {
      const drafts = await listProposalDrafts(actor);
      if (!drafts.ok) throw new Error(drafts.error);
      return drafts.drafts.find((d) => d.destinationInstitutionId === bo);
    };
    const seen = await draft();
    return {
      actor,
      userId: actor.userId,
      block,
      draft,
      seen,
      add: () =>
        post(headers, {
          analysisId: analysis.id,
          blockId: block.id,
          expectedDraftId: seen?.id,
          expectedRevision: seen?.revision,
        }),
    };
  }

  it("dates the block when it is written, so a version saved meanwhile is never taken to have it (I2-10)", async () => {
    const { actor, draft, seen, add } = await bologna();
    if (!seen) throw new Error("bologna draft");
    // A lock that lets a version read the draft, and makes the block wait.
    const other = await sql().connect();
    try {
      await other.query("BEGIN");
      await other.query(
        "SELECT FROM mobility.proposal_draft WHERE id = $1 FOR SHARE",
        [seen.id],
      );
      const adding = add();
      await expect
        .poll(
          async () =>
            (
              await sql().query(
                `SELECT FROM pg_stat_activity
                 WHERE datname = current_database() AND wait_event_type = 'Lock'
                   AND query ILIKE '%proposal_draft%'`,
              )
            ).rowCount,
          { timeout: 15_000 },
        )
        .toBe(1);
      const frozen = await saveProposalVersion(actor, seen.id, {
        idempotencyKey: randomUUID(),
        expectedRevision: seen.revision,
      });
      if (!frozen.ok) throw new Error(frozen.error);
      await other.query("COMMIT");

      expect((await adding).status).toBe(200);
      const after = await draft();
      expect(after?.blocks.length).toBe(seen.blocks.length + 1);
      expect(frozen.version.snapshot.blocks.length).toBe(seen.blocks.length);
      expect(after?.updatedAt.getTime()).toBeGreaterThan(
        frozen.version.createdAt.getTime(),
      );
    } finally {
      await other.query("ROLLBACK");
      other.release();
    }
  });

  it("refuses the block when the selection is saved while it is being added", async () => {
    const { userId, draft, seen, add } = await bologna();
    // The other tab has written its selection but not confirmed it yet: every
    // check before the write still reads the old one.
    const other = await sql().connect();
    try {
      await other.query("BEGIN");
      await other.query(
        "UPDATE mobility.student_context SET updated_at = now() WHERE user_id = $1",
        [userId],
      );
      let settled = false;
      const adding = add().finally(() => {
        settled = true;
      });
      const waiting = async () =>
        (
          await sql().query(
            "SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE '%student_context%for share%'",
          )
        ).rowCount;
      await expect
        .poll(async () => settled || (await waiting()), { timeout: 15_000 })
        .toBeTruthy();
      await other.query("COMMIT");
      const response = await adding;
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: "not_ready" });
    } finally {
      await other.query("ROLLBACK");
      other.release();
    }
    expect(await draft()).toEqual(seen);
  });

  it("refuses the block when one of its guides was replaced", async () => {
    const { block, draft, seen, add } = await bologna();
    // Without marking the analysis for review, nor touching the selection.
    const replaced = await sql().query(
      `INSERT INTO catalog.course_edition
       SELECT (jsonb_populate_record(e, jsonb_build_object(
         'id', gen_random_uuid(), 'supersedes_edition_id', e.id,
         'credits_value', 9))).*
       FROM catalog.course_edition e WHERE e.id = $1`,
      [block.destinationCourseEditionIds[0]],
    );
    expect(replaced.rowCount).toBe(1);
    const response = await add();
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "not_ready" });
    expect(await draft()).toEqual(seen);
  });
});
