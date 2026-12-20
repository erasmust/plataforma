import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildUrjcGuideUrl } from "./urjc.ts";
import {
  buildUrjcInventoryListing,
  buildUrjcSharedGuideManifest,
  parseUrjcDegreeDetail,
  parseUrjcDegreeDirectory,
  parseUrjcPortalPlans,
  reconcileUrjcPlans,
  type UrjcListing,
  type UrjcPlanCandidate,
  withCheckpointRelation,
} from "./urjc-inventory.ts";

const academicYear = "2026-27";
const degree = parseUrjcDegreeDirectory(
  `
  <div class="itemFullText">
    <div class="accordion-body" id="ciencias">
      <h2>Ciencias</h2><ul>
        <li><a href="/estudios/grado/111-ciencia-ficticia">Ciencia ficticia</a></li>
        <li><a href="https://adscrito.test/grado">Grado adscrito ficticio</a></li>
      </ul>
    </div>
    <a href="/images/oferta.pdf">Consulta nuestra oferta académica 2026/2027</a>
  </div>
`,
  "degree",
);
const doubleDegree = parseUrjcDegreeDirectory(
  `
  <div class="itemFullText">
    <div class="accordion-body" id="ciencias">
      <h2>Ciencias</h2><ul><li><a href="/estudios/doble-grado/210-doble-ficticio">Ciencia ficticia + Otra</a></li></ul>
    </div>
  </div>
`,
  "double_degree",
);
const degreeUrl = "https://www.urjc.es/estudios/grado/111-ciencia-ficticia";
const doubleUrl = "https://www.urjc.es/estudios/doble-grado/210-doble-ficticio";
const detail = parseUrjcDegreeDetail(
  `
  <div class="itemFullText">
    <p>Centro responsable: Facultad Ficticia<br>Campus de impartición: Campus Ficticio<br>Idioma: Inglés<br>Coordinador: Docente Ficticio</p>
    <div id="itinerario" class="accordion-body">
      <iframe src="https://servicios.urjc.es/listadoprofesorado/itinerario-formativo/ciencia-ficticia/presencial/2200"></iframe>
      <iframe src="https://externo.test/listadoprofesorado/itinerario-formativo/otra/presencial/9999"></iframe>
    </div>
  </div>
`,
  degreeUrl,
);
const doubleDetail = parseUrjcDegreeDetail(
  `
  <div class="itemFullText">
    <iframe src="https://servicios.urjc.es/listadoprofesorado/itinerario-formativo/doble-ficticio/presencial/2400"></iframe>
    <a href="https://externo.test/guia">Guías Docentes</a>
  </div>
`,
  doubleUrl,
);
const portalHtml = `
  <select id="txtCursoAcademico"><option selected value="2026-27">2026-27</option></select>
  <select id="txtTitulacion">
    <option value="2200">GRADO EN CIENCIA FICTICIA</option>
    <option value="2201">GRADO EN CIENCIA FICTICIA (INGLÉS)</option>
    <option value="2202">GRADO EN CIENCIA FICTICIA (Extinguido)</option>
    <option value="2203">GRADO EN OTRO ESTUDIO</option>
    <option value="6800">MÁSTER EN CIENCIA FICTICIA</option>
  </select>
`;
const portal = parseUrjcPortalPlans(portalHtml, academicYear);
const details = new Map([
  [degreeUrl, detail],
  [doubleUrl, doubleDetail],
]);
const census = reconcileUrjcPlans(
  [...degree.entries, ...doubleDegree.entries],
  details,
  portal,
);

function legacyReceipt({ relation, variantLabel, ...rest }: UrjcListing) {
  return rest;
}

function listing(
  candidate: UrjcPlanCandidate,
  finalized: boolean,
  title = "Materia ficticia",
) {
  const { planCode } = candidate;
  const code = "2200010";
  return buildUrjcInventoryListing(candidate, academicYear, {
    outcome: "ok",
    totalListed: 1,
    finalizedCount: finalized ? 1 : 0,
    guides: [
      {
        academicYear,
        planCode,
        code,
        title,
        finalized,
        status: finalized ? "Finalizada" : "Desconocido",
        guideUrl: buildUrjcGuideUrl({
          planCode,
          academicYear,
          subjectCode: code,
        }),
      },
    ],
  });
}

describe("URJC origin inventory", () => {
  it("preserves official degree and double-degree evidence, modality, and portal variants without staff", () => {
    expect(
      degree.entries.map(({ type, external }) => [type, external]),
    ).toEqual([
      ["degree", false],
      ["degree", true],
    ]);
    expect(degree.offer[0]?.quote).toContain("2026/2027");
    expect(detail.academicQuotes.map(({ quote }) => quote)).toEqual([
      "Centro responsable: Facultad Ficticia",
      "Campus de impartición: Campus Ficticio",
      "Idioma: Inglés",
    ]);
    expect(detail.plans).toHaveLength(1);
    expect(detail.plans[0]).toMatchObject({
      code: "2200",
      variant: "presencial",
      evidence: { url: `${degreeUrl}#itinerario` },
    });
    expect(doubleDetail.guideLinks).toEqual([
      { url: "https://externo.test/guia", quote: "Guías Docentes" },
    ]);
    expect(
      census.candidates.map(({ planCode, relation }) => [planCode, relation]),
    ).toEqual([
      ["2200", "official_itinerary"],
      ["2400", "official_itinerary"],
      ["2201", "portal_variant"],
    ]);
    expect(census.incidents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: "portal externo pendiente de evaluación",
        }),
        expect.objectContaining({
          planCode: "2202",
          reason: "Extinguido en FU-01",
        }),
        expect.objectContaining({
          planCode: "2203",
          reason: "plan del portal sin cruce inequívoco",
        }),
      ]),
    );
    expect(() => parseUrjcPortalPlans(portalHtml, "2025-26")).toThrow("year");
  });

  it.each([
    ["ok", "sin asignaturas listadas"],
    ["failed", "HTTP_503"],
  ] as const)(
    "keeps an empty %s listing incident at plan level",
    (outcome, reason) => {
      const [candidate] = census.candidates;
      if (!candidate) throw new Error("Synthetic plan missing");
      const result = buildUrjcInventoryListing(candidate, academicYear, {
        outcome,
        errorCode: reason,
        guides: [],
        totalListed: 0,
        finalizedCount: 0,
      });
      expect(result.listing).toMatchObject({
        expectedCount: null,
        guides: [],
        incidents: [{ code: null, reason, evidence: candidate.evidence }],
      });
      expect(result.subjects).toEqual([]);
      const { plans } = buildUrjcSharedGuideManifest(
        [result.listing],
        new Map(),
      );
      expect(plans[0]?.incidents).toEqual([
        {
          code: null,
          reason,
          evidence: { ...candidate.evidence, url: degreeUrl },
        },
      ]);
    },
  );

  it("distinguishes an invalid code from a valid code with a missing guide or conflicting titles", () => {
    const [candidate] = census.candidates;
    if (!candidate) throw new Error("Synthetic plan missing");
    const subject = (code: string, title: string) => ({
      code,
      title,
      academicYear,
      planCode: candidate.planCode,
      status: "Pendiente",
      finalized: false,
      guideUrl: buildUrjcGuideUrl({
        academicYear,
        planCode: candidate.planCode,
        subjectCode: code,
      }),
    });
    const titles = ["Primera materia", "Otra materia"];
    const guides = [
      subject("INVALID", "Materia sin código"),
      subject("2200010", ""),
      subject("2200011", "PLAN"),
      { ...subject("2200012", "Primera materia"), conflictingTitles: titles },
    ];
    const result = buildUrjcInventoryListing(candidate, academicYear, {
      outcome: "ok",
      guides,
      totalListed: guides.length,
      finalizedCount: 0,
    });
    const invalid = {
      reason: "identificador o título de asignatura no interpretable",
      evidence: candidate.evidence,
    };
    expect(result.listing.incidents).toMatchObject([
      { ...invalid, code: null },
      { ...invalid, code: "2200010" },
      {
        code: "2200011",
        reason: "Pendiente",
        evidence: { quote: "Pendiente" },
      },
      ...titles.map((quote) => ({
        code: "2200012",
        reason: "el mismo código tiene títulos distintos en el listado",
        evidence: { quote },
      })),
    ]);
    expect(result.subjects).toEqual([{ code: "2200011", title: "PLAN" }]);
    expect(result.listing.guides).toEqual([]);
  });

  it("shares only a uniquely identified published URL with the double degree", () => {
    const [ordinary, combined, variant] = census.candidates;
    if (!ordinary || !combined || !variant)
      throw new Error("Synthetic plans missing");
    const single = listing(ordinary, true);
    const pair = listing(combined, false);
    const double = new Map([[combined.planCode, pair.subjects]]);
    const unique = buildUrjcSharedGuideManifest(
      [single.listing, pair.listing],
      double,
    );
    expect(unique.plans[1]?.guides).toEqual(single.listing.guides);
    expect(unique.plans[1]?.incidents).toEqual([]);
    expect(unique.shared).toMatchObject([
      {
        planCode: "2400",
        code: "2200010",
        guideUrls: [single.listing.guides[0]?.guideUrl],
      },
    ]);

    const anotherEdition = listing(variant, true);
    const ambiguous = buildUrjcSharedGuideManifest(
      [single.listing, pair.listing, anotherEdition.listing],
      double,
    );
    expect(ambiguous.plans[1]?.guides).toEqual([]);
    expect(ambiguous.plans[1]?.incidents).toMatchObject([
      { code: "2200010", reason: "Desconocido" },
      {
        code: "2200010",
        reason: "varias guías Finalizada comparten el código y título",
      },
    ]);
    expect(ambiguous.shared[0]?.guideUrls).toHaveLength(2);

    const differentTitle = listing(combined, false, "Otra materia ficticia");
    const mismatch = buildUrjcSharedGuideManifest(
      [single.listing, differentTitle.listing],
      new Map([[combined.planCode, differentTitle.subjects]]),
    );
    expect(mismatch.shared).toEqual([]);
    expect(mismatch.plans[1]?.incidents).toHaveLength(1);
  });

  it("keeps the itinerary link apart from a selector hypothesis of the same title", () => {
    const [ordinary, , variant] = census.candidates;
    if (!ordinary || !variant) throw new Error("Synthetic plans missing");
    const itinerary = listing(ordinary, true).listing;
    const hypothesis = listing(variant, true).listing;
    expect([itinerary.relation, hypothesis.relation]).toEqual([
      "official_itinerary",
      "portal_variant",
    ]);
    const { plans } = buildUrjcSharedGuideManifest(
      [itinerary, hypothesis],
      new Map(),
    );
    expect(
      plans.map(({ planCode, relation, variantLabel, evidence }) => ({
        planCode,
        relation,
        variantLabel,
        evidence,
      })),
    ).toEqual([
      {
        planCode: "2200",
        relation: "official_itinerary",
        variantLabel: "GRADO EN CIENCIA FICTICIA",
        evidence: { ...ordinary.evidence, url: degreeUrl },
      },
      {
        planCode: "2201",
        relation: "portal_variant",
        variantLabel: "GRADO EN CIENCIA FICTICIA (INGLÉS)",
        evidence: variant.evidence,
      },
    ]);
  });

  it("leaves a legacy receipt unknown unless the checkpoint shows the same evidence", () => {
    const [ordinary, , variant] = census.candidates;
    if (!ordinary || !variant) throw new Error("Synthetic plans missing");
    const legacy = legacyReceipt(listing(ordinary, true).listing);
    expect(
      buildUrjcSharedGuideManifest([legacy], new Map()).plans[0],
    ).toMatchObject({ relation: "unknown", variantLabel: null });

    expect(withCheckpointRelation(legacy, ordinary)).toMatchObject({
      relation: "official_itinerary",
      variantLabel: "GRADO EN CIENCIA FICTICIA",
    });
    const reworded = {
      ...legacy,
      evidence: { ...legacy.evidence, quote: "Itinerario anterior" },
    };
    for (const [receipt, candidate] of [
      [reworded, ordinary],
      [legacy, undefined],
      [legacy, variant],
      [{ ...legacy, planCode: variant.planCode }, variant],
    ] as const) {
      expect(withCheckpointRelation(receipt, candidate)).toMatchObject({
        relation: "unknown",
        variantLabel: null,
      });
    }
    // A legacy selector receipt comes back as a hypothesis, never as itinerary.
    expect(
      withCheckpointRelation(
        legacyReceipt(listing(variant, true).listing),
        variant,
      ),
    ).toMatchObject({
      relation: "portal_variant",
      variantLabel: "GRADO EN CIENCIA FICTICIA (INGLÉS)",
    });
    // A recorded relation is never replaced by the current reconciliation.
    const recorded = listing(variant, true).listing;
    expect(withCheckpointRelation(recorded, ordinary)).toBe(recorded);
    expect(legacy).not.toHaveProperty("relation");
  });

  it("rebuilds the manifest offline from a clean synthetic checkpoint", () => {
    const root = mkdtempSync(join(tmpdir(), "urjc-inventory-"));
    try {
      const save = (path: string, value: unknown) =>
        writeFileSync(join(root, path), JSON.stringify(value), { mode: 0o600 });
      mkdirSync(join(root, "details"), { mode: 0o700 });
      mkdirSync(join(root, "listings"), { mode: 0o700 });
      save("degree.json", degree);
      save("double_degree.json", doubleDegree);
      save("portal-plans.json", { plans: portal });
      for (const [url, parsed] of details) {
        const key = createHash("sha256").update(url).digest("hex");
        save(`details/${key}.json`, { detail: parsed });
      }
      const legacy = {
        code: "PLAN",
        reason: "identificador o título de asignatura no interpretable",
        evidence: { url: doubleUrl, quote: "Itinerario ficticio" },
      };
      for (const candidate of census.candidates) {
        const receipt = listing(candidate, candidate.planCode === "2200");
        if (candidate.planCode === "2400")
          receipt.listing.incidents.push(legacy);
        // Receipts written before #347: one still matches the checkpoint,
        // the other was reconciled from different evidence.
        const saved =
          candidate.planCode === "2200"
            ? receipt.listing
            : legacyReceipt(receipt.listing);
        if (candidate.planCode === "2201")
          saved.evidence = { ...saved.evidence, quote: "Opción anterior" };
        save(`listings/${candidate.planCode}.json`, {
          ...receipt,
          listing: saved,
          outcome: "ok",
        });
      }
      const receipts = ["2200", "2201", "2400"].map((code) => {
        const path = join(root, `listings/${code}.json`);
        return [path, readFileSync(path, "utf8")] as const;
      });
      const receiptPath = join(root, "listings/2400.json");
      const original = readFileSync(receiptPath, "utf8");
      const command = fileURLToPath(
        new URL("./urjc-inventory-command.ts", import.meta.url),
      );
      const args = [
        "--experimental-transform-types",
        command,
        "--output-dir",
        root,
        "--offline",
      ];
      const exec = () =>
        execFileSync(process.execPath, args, {
          encoding: "utf8",
          env: { ...process.env, NODE_NO_WARNINGS: "1" },
        });
      expect(JSON.parse(exec())).toMatchObject({
        entries: 3,
        details: 2,
        candidates: 3,
        plans: 3,
        shared: 1,
      });
      const first = readFileSync(join(root, "manifest.json"), "utf8");
      exec();
      expect(readFileSync(join(root, "manifest.json"), "utf8")).toBe(first);
      const plans = Object.fromEntries(
        JSON.parse(first).plans.map((plan: { planCode: string }) => [
          plan.planCode,
          plan,
        ]),
      );
      for (const [path, bytes] of receipts)
        expect(readFileSync(path, "utf8")).toBe(bytes);
      expect(JSON.parse(original).listing).not.toHaveProperty("relation");
      expect(
        Object.values(plans).map(({ planCode, relation }) => [
          planCode,
          relation,
        ]),
      ).toEqual([
        ["2200", "official_itinerary"],
        ["2201", "unknown"],
        ["2400", "official_itinerary"],
      ]);
      expect(plans["2400"].incidents).toEqual([{ ...legacy, code: null }]);
      expect(plans["2400"].guides).toHaveLength(1);
      expect(plans["2400"].guides[0].guideUrl).toBe(
        plans["2200"].guides[0].guideUrl,
      );
      expect(plans["2200"].evidence.url).toBe(degreeUrl);
      const { details: savedDetails } = JSON.parse(
        readFileSync(join(root, "inventory.json"), "utf8"),
      );
      expect(savedDetails[degreeUrl].plans[0].evidence.url).toBe(
        `${degreeUrl}#itinerario`,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 15_000);
});
