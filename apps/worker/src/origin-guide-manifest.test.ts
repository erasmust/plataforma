import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildUamGuideUrl,
  buildUamListingUrl,
  buildUrjcGuideUrl,
  UAM_CONNECTOR_ID,
  URJC_CONNECTOR_ID,
} from "@ea/sources";
import { describe, expect, it } from "vitest";
import { executeOriginGuideBatch } from "./origin-guide-batch.ts";
import {
  parseOriginGuideManifest,
  readOriginGuideManifest,
  validateOriginGuidePlans,
} from "./origin-guide-manifest.ts";

const academicYear = "2026-27";
const uam = {
  connectorId: UAM_CONNECTOR_ID,
  academicYear,
  centerCode: "999",
  planCode: "888",
  listingUrl: buildUamListingUrl({
    academicYear,
    centreCode: "999",
    planCode: "888",
  }),
  expectedCount: 2,
  evidence: {
    url: "https://example.test/plan",
    quote: "Plan ficticio con dos asignaturas",
  },
  guides: [
    {
      code: "100001",
      title: "Materia de prueba",
      guideUrl: buildUamGuideUrl({
        formFields: {
          _codAsignatura: "100001",
          _anoAcademico: "2026",
          _centroDesc: "999",
          _codigoPlan: "888",
          idiomaPais: "es.ES",
          entradaPublica: "true",
        },
      }),
    },
  ],
  incidents: [{ code: "100002", reason: "not_listed", evidence: null }],
};
const urjc = {
  ...uam,
  connectorId: URJC_CONNECTOR_ID,
  centerCode: null,
  planCode: "887",
  listingUrl: "https://servicios.urjc.es/guiasdocentes/mostrarGuias.jsp",
  guides: [
    {
      code: "100001",
      title: "Otra materia de prueba",
      status: "Finalizada",
      guideUrl: buildUrjcGuideUrl({
        academicYear,
        planCode: "887",
        subjectCode: "100001",
      }),
    },
  ],
};
const preflight = {
  command: "preflight",
  limit: 1,
  maxJobs: 1,
  budgetSeconds: 1,
} as const;
const digest = "a".repeat(64);

describe("I1-17 origin guide manifest", () => {
  it("normalizes only the URJC v1 incident marker and keeps the original preflight digest", async () => {
    const incident = {
      code: "PLAN",
      reason: "sin asignaturas listadas",
      evidence: urjc.evidence,
    };
    const bytes = JSON.stringify({
      version: 1,
      plans: [
        { ...urjc, expectedCount: null, guides: [], incidents: [incident] },
        { ...uam, incidents: [incident] },
      ],
    });
    const directory = await mkdtemp(join(tmpdir(), "origin-manifest-"));
    try {
      const path = join(directory, "manifest.json");
      await writeFile(path, bytes);
      const input = await readOriginGuideManifest(path);
      expect(input.manifest.plans[0]).toMatchObject({
        expectedCount: null,
        incidents: [{ ...incident, code: null }],
      });
      expect(input.manifest.plans[1]?.incidents).toEqual([incident]);
      expect(await executeOriginGuideBatch(input, preflight)).toMatchObject({
        manifestSha256: createHash("sha256").update(bytes).digest("hex"),
        plans: 2,
        associations: 1,
        guides: 1,
        incidents: 2,
        nextCursor: null,
      });
      expect(await readFile(path, "utf8")).toBe(bytes);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("reads a v1 manifest without link method as unknown and rejects any other method", async () => {
    const variant = {
      ...urjc,
      planCode: "886",
      relation: "portal_variant",
      variantLabel: "GRADO EN ESTUDIO FICTICIO (INGLÉS)",
      guides: [],
    };
    const bytes = JSON.stringify({ version: 1, plans: [urjc, variant] });
    const directory = await mkdtemp(join(tmpdir(), "origin-manifest-"));
    try {
      const path = join(directory, "manifest.json");
      await writeFile(path, bytes);
      const input = await readOriginGuideManifest(path);
      expect(
        input.manifest.plans.map(({ relation, variantLabel }) => [
          relation,
          variantLabel,
        ]),
      ).toEqual([
        ["unknown", undefined],
        ["portal_variant", variant.variantLabel],
      ]);
      expect(input.digest).toBe(
        createHash("sha256").update(bytes).digest("hex"),
      );
      expect(await readFile(path, "utf8")).toBe(bytes);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
    for (const plan of [
      { ...urjc, relation: "confirmed" },
      { ...urjc, relation: null },
      { ...urjc, variantLabel: "x".repeat(281) },
    ]) {
      expect(() =>
        parseOriginGuideManifest({ version: 1, plans: [plan] }),
      ).toThrow("expected v1");
    }
  });

  it("keeps a smaller legacy SIGMA total unverified without double counting codes", () => {
    const parse = (code: string) =>
      parseOriginGuideManifest({
        version: 1,
        plans: [
          {
            ...uam,
            expectedCount: 1,
            incidents: [{ code, reason: "no_canonical_guide", evidence: null }],
          },
        ],
      }).plans[0];
    expect(parse("100002")).toMatchObject({
      expectedCount: null,
      incidents: [
        { code: "100002", reason: "no_canonical_guide" },
        { code: null, reason: "listing_denominator_unverified" },
      ],
    });
    expect(parse("100001")?.expectedCount).toBe(1);
  });

  it("only accepts explicit recovery for one canonical guide and one attempt, before opening the database", async () => {
    const enqueue = {
      ...preflight,
      command: "enqueue",
      recoverAttemptId: "11111111-1111-4111-8111-111111111111",
    } as const;
    const single = parseOriginGuideManifest({ version: 1, plans: [urjc] });
    for (const options of [
      { ...enqueue, command: "preflight" as const },
      { ...enqueue, command: "run" as const },
      { ...enqueue, cursor: `${digest}:0` },
      { ...enqueue, retryFailed: true },
      { ...enqueue, recoverAttemptId: "" },
      { ...enqueue, recoverAttemptId: "wrong" },
    ]) {
      await expect(
        executeOriginGuideBatch({ manifest: single, digest }, options),
      ).rejects.toThrow("--recover-attempt");
    }
    const manifest = parseOriginGuideManifest({
      version: 1,
      plans: [urjc, uam],
    });
    await expect(
      executeOriginGuideBatch({ manifest, digest }, enqueue),
    ).rejects.toThrow("--recover-attempt");
  });

  it("keeps plan associations and incidents while only paging unique canonical sources", async () => {
    const shared = {
      ...uam,
      planCode: "777",
      listingUrl: buildUamListingUrl({
        academicYear,
        centreCode: "999",
        planCode: "777",
      }),
    };
    const manifest = parseOriginGuideManifest({
      version: 1,
      plans: [shared, uam, urjc],
    });
    const first = await executeOriginGuideBatch(
      { manifest, digest },
      preflight,
    );
    expect(first).toMatchObject({
      plans: 3,
      associations: 3,
      guides: 2,
      incidents: 3,
      pageSize: 1,
      nextCursor: `${digest}:1`,
    });
    const second = await executeOriginGuideBatch(
      { manifest, digest },
      { ...preflight, cursor: first.nextCursor ?? undefined },
    );
    expect(second).toMatchObject({ offset: 1, pageSize: 1, nextCursor: null });
    await expect(
      executeOriginGuideBatch(
        { manifest, digest: "b".repeat(64) },
        { ...preflight, cursor: first.nextCursor ?? undefined },
      ),
    ).rejects.toThrow("Cursor");
  });

  it("runs a guide shared by an itinerary plan and a selector hypothesis once", () => {
    const manifest = parseOriginGuideManifest({
      version: 1,
      plans: [
        { ...urjc, relation: "official_itinerary" },
        { ...urjc, planCode: "886", relation: "portal_variant" },
        { ...urjc, planCode: "885" },
      ],
    });
    expect(manifest.plans.map(({ relation }) => relation)).toEqual([
      "official_itinerary",
      "portal_variant",
      "unknown",
    ]);
    expect(validateOriginGuidePlans(manifest)).toEqual([
      {
        connectorId: URJC_CONNECTOR_ID,
        guide: expect.objectContaining({
          guideUrl: urjc.guides[0]?.guideUrl,
        }),
      },
    ]);
  });

  it.each([
    { ...uam, listingUrl: "https://example.test/doa/consultaPublica" },
    {
      ...uam,
      guides: [
        {
          ...uam.guides[0],
          guideUrl: `${uam.guides[0]?.guideUrl}&email=person%40example.test`,
        },
      ],
    },
    { ...uam, planCode: "777" },
    { ...urjc, guides: [{ ...urjc.guides[0], status: "Pendiente" }] },
  ])(
    "rejects out-of-scope plans and URLs before work is queued (%#)",
    (plan) => {
      const manifest = parseOriginGuideManifest({ version: 1, plans: [plan] });
      expect(() => validateOriginGuidePlans(manifest)).toThrow();
    },
  );

  it("represents a plan without available guides without inventing a denominator", async () => {
    const manifest = parseOriginGuideManifest({
      version: 1,
      plans: [{ ...uam, guides: [], expectedCount: null }],
    });
    expect(
      await executeOriginGuideBatch({ manifest, digest }, preflight),
    ).toMatchObject({ guides: 0, incidents: 1, nextCursor: null });
    expect(manifest.plans[0]?.expectedCount).toBeNull();
  });

  it("reports an unverified legacy SIGMA zero even when preflight has no page to process", async () => {
    const empty = { guides: [], incidents: [], expectedCount: 0 };
    const manifest = parseOriginGuideManifest({
      version: 1,
      plans: [
        { ...uam, ...empty },
        { ...urjc, ...empty },
      ],
    });
    expect(manifest.plans[0]).toMatchObject({
      expectedCount: null,
      incidents: [
        {
          code: null,
          reason: "listing_denominator_unverified",
          evidence: uam.evidence,
        },
      ],
    });
    expect(manifest.plans[1]).toMatchObject(empty);
    expect(
      await executeOriginGuideBatch({ manifest, digest }, preflight),
    ).toMatchObject({ plans: 2, guides: 0, incidents: 1, nextCursor: null });
  });

  it("only clears legacy transport codes attributable to the SIGMA plan", () => {
    const failure = {
      code: uam.planCode,
      evidence: uam.evidence,
      reason: "HTTP_503",
    };
    const plans = [
      failure,
      { ...failure, reason: "ROBOTS_DISALLOWED" },
      { ...failure, reason: "no_canonical_guide" },
      { ...failure, code: "90101" },
      { ...failure, evidence: { url: uam.listingUrl, quote: uam.planCode } },
      { ...failure, reason: "UNKNOWN" },
    ].map((incident) => ({
      ...uam,
      expectedCount: null,
      guides: [],
      incidents: [incident],
    }));
    const manifest = parseOriginGuideManifest({ version: 1, plans });
    expect(manifest.plans.map((plan) => plan.incidents[0]?.code)).toEqual([
      null,
      null,
      uam.planCode,
      "90101",
      uam.planCode,
      uam.planCode,
    ]);
  });
});
