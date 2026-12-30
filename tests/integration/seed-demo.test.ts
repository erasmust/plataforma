import { randomUUID, type UUID } from "node:crypto";
import { closeDb } from "@ea/db";
import { getDestinationAnalysis } from "@ea/engine";
import { getAuth, loadUserActorByEmail } from "@ea/identity";
import { closeJobs } from "@ea/jobs";
import { afterAll, describe, expect, it, vi } from "vitest";
import { alertsView } from "../../apps/web/src/app/estudiante/_home/alerts.ts";
import {
  balanceFor,
  destinationTabs,
} from "../../apps/web/src/app/estudiante/_home/destinations.ts";
import { getStudentHome } from "../../apps/web/src/app/estudiante/_home/get-student-home.ts";
import {
  headlineFor,
  nextStepView,
} from "../../apps/web/src/app/estudiante/_home/hero.ts";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import {
  closeSql,
  newEmail,
  PASSWORD,
  sql,
  verificationTokenFor,
} from "./helpers.ts";

// The local demo seed (M6-03b) builds the prototype scenario of the student
// home for a fictitious account; nothing here is real.

vi.mock(import("node:crypto"), async (importOriginal) => {
  const crypto = await importOriginal();
  return { ...crypto, randomUUID: vi.fn(crypto.randomUUID) };
});

function seedWithUuid(email: string, uuid: UUID) {
  // Only the run ID is fixed. Guide URLs still get their own UUIDs.
  vi.mocked(randomUUID).mockReturnValueOnce(uuid);
  return seedDemo(email);
}

async function checkScenario(
  email: string,
  seeded: Awaited<ReturnType<typeof seedDemo>>,
) {
  const { run, origin, destinations } = seeded;
  expect(run).toMatch(/^[A-P]{32}$/);
  const host = `demo-${run.toLowerCase()}.example.test`;
  expect(host.split(".")[0]?.length).toBeLessThanOrEqual(63);
  const ids = [origin, ...destinations];
  const { rows } = await sql().query(
    `SELECT code, website, source_url FROM institutions.institution
     WHERE id = ANY($1::uuid[]) ORDER BY array_position($1::uuid[], id)`,
    [ids],
  );
  expect(rows).toEqual(
    ["ORIG", "BO", "BR", "LO", "DR"].map((key) => ({
      code: `DEMO-${key}-${run}`,
      website: `https://${host}/${key.toLowerCase()}`,
      source_url: `https://${host}/${key.toLowerCase()}`,
    })),
  );
  const codes = await sql().query(
    `SELECT p.code AS programme, s.code AS plan
     FROM institutions.call c
     JOIN institutions.programme p ON p.id = c.programme_id
     JOIN institutions.degree d ON d.institution_id = c.institution_id
     JOIN institutions.study_plan s ON s.degree_id = d.id
     WHERE c.institution_id = $1`,
    [origin],
  );
  expect(codes.rows).toEqual([
    { programme: `DEMO-PROG-${run}`, plan: `DEMO-PLAN-${run}` },
  ]);
  const guides = await sql().query(
    "SELECT url FROM sources.source WHERE institution_id = ANY($1::uuid[])",
    [ids],
  );
  expect(guides.rows).toHaveLength(21);
  for (const { url } of guides.rows) {
    expect(new URL(url).hostname).toBe(host);
    expect(new URL(url).pathname).toMatch(/^\/guides\/[A-P]{32}$/);
  }
  const home = await getStudentHome(await loadUserActorByEmail(email));
  expect(home.state).toBe("en_marcha");
  expect(home.destinations.map((d) => d.institutionId)).toEqual(destinations);
  expect(home.deadlines[0]?.sourceUrl).toBe(
    `https://${host}/convocatoria#learning-agreement`,
  );
  expect(home.proposal?.versions).toHaveLength(1);
}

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

afterAll(async () => {
  await closeJobs();
  await closeDb();
  await closeSql();
});

describe("seed:demo (M6-03b)", () => {
  it("distinguishes UUIDs that differ only in the last digit", async () => {
    const first = await verifiedAccount();
    const second = await verifiedAccount();
    const uuid = "61234567-8901-4234-8567-890123456780";
    const a = await seedWithUuid(first, uuid);
    await expect(seedWithUuid(second, uuid)).rejects.toThrow(
      "institution ORIG: conflict",
    );
    const b = await seedWithUuid(
      second,
      "61234567-8901-4234-8567-890123456781",
    );
    expect(a.run).not.toBe(b.run);
    await checkScenario(first, a);
    await checkScenario(second, b);
  });

  it("keeps overlapping runs with distinct prefixes isolated in one process", async () => {
    const first = await verifiedAccount();
    const second = await verifiedAccount();
    const [a, b] = await Promise.allSettled([
      seedWithUuid(first, "abcd0000-0000-4000-8000-000000000000"),
      seedWithUuid(second, "fedc0000-0000-4000-8000-000000000000"),
    ]);
    if (a.status === "rejected") throw a.reason;
    if (b.status === "rejected") throw b.reason;
    expect(a.value.run).not.toBe(b.value.run);
    await checkScenario(first, a.value);
    await checkScenario(second, b.value);
  });

  it("builds the prototype scenario of the student home", async () => {
    const email = await verifiedAccount();
    const seeded = await seedDemo(email, new Date());
    const [bo, br, lo, dr] = seeded.destinations;

    const home = await getStudentHome(await loadUserActorByEmail(email));
    expect(home.state).toBe("en_marcha");
    expect(home.origin?.courses).toHaveLength(5);
    expect(home.origin?.creditsTotal).toBe("30");
    expect(home.destinations.map((d) => d.institutionId)).toEqual([
      bo,
      br,
      lo,
      dr,
    ]);
    expect(home.destinations.map((d) => d.analysis?.status ?? null)).toEqual([
      "completed",
      "needs_review",
      "queued",
      null,
    ]);

    // Bologna: N:M block, a conditional block and a course without a block.
    const bologna = home.destinations[0]?.totals;
    expect(bologna).toMatchObject({
      recomendada: "18",
      condicional: "6",
      sinBloque: "6",
      // Same selection and recorded editions: the home may compare it with
      // today's 30 ECTS, with the same rule as the Motor headline.
      comparable: true,
    });
    const nm = home.matrix
      .flatMap((row) => row.cells)
      .find((cell) => cell.kind === "bloque" && cell.siblingCourseIds.length);
    expect(nm).toBeDefined();
    // Brno: 5 ECTS against 6 is conditional under the credits rule.
    expect(home.destinations[1]?.totals?.condicional).toBe("6");

    // Deadline nine days ahead with its source, and the guide change.
    expect(home.deadlines[0]).toMatchObject({
      label: "Learning Agreement",
      daysLeft: 9,
    });
    expect(home.alerts.map((a) => a.kind)).toEqual(
      expect.arrayContaining(["plazo", "guia_cambiada"]),
    );
    // The deadline is a dated alert; the step is about Bologna, in focus.
    expect(home.nextStep.rule).toBe("resolver_condicional");

    // The Motor reads what changed (M6-09): Brno's guide superseded an
    // edition the analysis used; Bologna has no change.
    const actor = await loadUserActorByEmail(email);
    const brnoId = home.destinations[1]?.analysis?.id ?? "";
    const brno = await getDestinationAnalysis(actor, brnoId);
    if (!brno.ok) throw new Error(brno.error);
    expect(brno.analysis.changes).toEqual([
      expect.objectContaining({ kind: "course_edition_superseded" }),
    ]);
    // Written in the same marking, a few milliseconds apart.
    expect(
      Math.abs(
        (brno.analysis.changes?.[0]?.at.getTime() ?? 0) -
          (brno.analysis.reviewMarkedAt?.getTime() ?? 0),
      ),
    ).toBeLessThan(1_000);
    const boId = home.destinations[0]?.analysis?.id ?? "";
    const bologna2 = await getDestinationAnalysis(actor, boId);
    if (!bologna2.ok) throw new Error(bologna2.error);
    expect(bologna2.analysis.changes).toEqual([]);
    // The analysis recorded the origin edition of every chosen course, also
    // of the one without a block, so the Motor can prove the 30 ECTS.
    const originEditions = (home.origin?.courses ?? []).map((c) => c.editionId);
    expect(originEditions).toHaveLength(5);
    expect(bologna2.analysis.inputEditionIds).toEqual(
      expect.arrayContaining(originEditions),
    );

    // Focus on the last completed analysis: Bologna, with its proposal.
    expect(home.focus.destinationId).toBe(bo);
    expect(home.proposal).toMatchObject({
      blockCount: 2,
      hasUnversionedChanges: true,
    });
    expect(home.proposal?.versions).toHaveLength(1);
    expect(home.evidence?.status).toBe("condicional");
    expect(home.evidence?.doubts.map((d) => d.message)).toEqual([
      expect.stringContaining("prácticas de laboratorio"),
    ]);

    // Block 1 of the home: conditional credits never count as recommended.
    expect(headlineFor(home)).toMatchObject({
      kind: "resultado",
      recommended: "18",
      conditional: "6",
      uncovered: "6",
      uncoveredTitles: ["Ingeniería del Software"],
      total: "30",
    });
    expect(nextStepView(home)).toMatchObject({
      rule: "resolver_condicional",
      values: { destination: "Bolonia (demostración)", course: "Redes I" },
      elsewhere: false,
    });

    // Block 2: neither the deadline nor Brno's changed guide is the next
    // step, so both are listed.
    expect(alertsView(home)).toEqual([
      expect.objectContaining({
        kind: "plazo",
        label: "Learning Agreement",
        days: 9,
      }),
      expect.objectContaining({
        kind: "guia_cambiada",
        destination: "Brno (demostración)",
      }),
    ]);
    expect(
      destinationTabs(home).map((t) => [t.name, t.current, t.metric.kind]),
    ).toEqual([
      ["Bolonia (demostración)", true, "resultado"],
      ["Brno (demostración)", false, "resultado"],
      ["Łódź (demostración)", false, "analizando"],
      ["Dresde (demostración)", false, "sin_analisis"],
    ]);
    const balance = balanceFor(home);
    if (balance?.kind !== "resultado") throw new Error("unexpected balance");
    expect(balance.segments.map((s) => [s.kind, s.credits])).toEqual([
      ["recomendada", "18"],
      ["condicional", "6"],
      ["sin_cubrir", "6"],
    ]);
    expect(balance).toMatchObject({
      origin: "30",
      destinationCredits: "24",
      difference: { sign: "negative", value: "6" },
    });
  });

  it("keeps the work of destinations that are not saved, only for its owner", async () => {
    const email = await verifiedAccount();
    const { userId, destinations } = await seedDemo(email, new Date());
    const other = await loadUserActorByEmail(await verifiedAccount());
    await sql().query(
      "DELETE FROM mobility.destination_interest WHERE user_id = $1",
      [userId],
    );
    const actor = await loadUserActorByEmail(email);
    const home = await getStudentHome(actor, { unsaved: true });
    expect(home.state).toBe("en_marcha");
    expect(home.focus.destinationId).toBe(destinations[0]);
    expect(home.destinations).toMatchObject([{ notSaved: true }]);
    expect(home.otherWork?.map((w) => w.name)).toEqual([
      "Brno (demostración)",
      "Łódź (demostración)",
    ]);
    expect(headlineFor(home)).toMatchObject({ recommended: "18", total: "30" });

    // The menu and Erasmo do not ask for it: for them nothing is saved.
    expect((await getStudentHome(actor)).state).toBe("sin_destinos");
    const theirs = await getStudentHome(other, {
      unsaved: true,
      destinationId: destinations[0],
    });
    expect(theirs.destinations).toEqual([]);
    expect(theirs.otherWork).toBeUndefined();
  });

  it("refuses an account that already has a context, and remote databases", async () => {
    const email = await verifiedAccount();
    await seedDemo(email, new Date());
    await expect(seedDemo(email, new Date())).rejects.toThrow(
      /already has an academic context/,
    );
    await expect(
      seedDemo(email, new Date(), {
        DATABASE_URL: "postgres://u:p@ea.postgres.database.azure.com/ea",
      }),
    ).rejects.toThrow(/remote_database/);
  });
});
