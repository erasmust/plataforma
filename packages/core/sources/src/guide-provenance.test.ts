import type { DbTransaction } from "@ea/db";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import {
  allowsUnlinkedEdition,
  buildUamGuideUrl,
  buildUrjcGuideUrl,
  getExtractionOrigin,
  listSourceConnectors,
  readOriginGuideVerifiableFacts,
  requiresOriginPlan,
  UAM_CONNECTOR_ID,
  URJC_CONNECTOR_ID,
} from "./index.ts";
import { source } from "./schema.ts";

const subjectCode = "M-001";
const planCode = "PLAN-X";
const centreCode = "003";
const academicYear = "2099-00";
const urjc = {
  connector: URJC_CONNECTOR_ID,
  extractedCode: subjectCode,
  sourceUrl: buildUrjcGuideUrl({ academicYear, planCode, subjectCode }),
};
const fields = {
  _anoAcademico: "2099",
  _centroDesc: centreCode,
  _codigoPlan: planCode,
  _codAsignatura: subjectCode,
  _codigoCurso: "2",
  entradaPublica: "true",
  idiomaPais: "es.ES",
};
const uam = {
  connector: UAM_CONNECTOR_ID,
  extractedCode: subjectCode,
  sourceUrl: buildUamGuideUrl({ formFields: fields }),
};

describe("guide provenance for edition publication", () => {
  it("uses the source connector from the transaction even with a custom extraction profile", async () => {
    const tx = {
      select(columns: Record<string, unknown>) {
        expect(columns.connector).toBe(source.connector);
        return this;
      },
      from() {
        return this;
      },
      innerJoin() {
        return this;
      },
      async where() {
        return [
          {
            captureStatus: "downloaded",
            fileKey: "captures/example",
            connector: uam.connector,
            sourceUrl: uam.sourceUrl,
            extraction: { profileId: "custom-guide", qualityReport: {} },
          },
        ];
      },
    } as unknown as DbTransaction;
    const origin = await getExtractionOrigin("example", tx);
    expect(origin?.connector).toBe(UAM_CONNECTOR_ID);
    expect(origin?.sourceUrl).toBe(uam.sourceUrl);
  });

  it("requires a plan for exactly the two origin connectors", () => {
    expect(
      listSourceConnectors()
        .map(({ id }) => id)
        .filter(requiresOriginPlan)
        .sort(),
    ).toEqual([UAM_CONNECTOR_ID, URJC_CONNECTOR_ID]);
    expect(requiresOriginPlan("custom-guide")).toBe(false);
  });

  it("correlates an unlinked edition with its extraction and excludes both origins", () => {
    const query = new PgDialect().sqlToQuery(
      allowsUnlinkedEdition(sql`edition.extraction_id`),
    );
    expect(query.sql).toContain('"extraction"."id" = edition.extraction_id');
    expect(query.sql).toContain(
      '"sources"."capture"."id" = "sources"."extraction"."capture_id"',
    );
    expect(query.sql).toContain(
      '"sources"."source"."id" = "sources"."capture"."source_id"',
    );
    expect(query.sql).toContain('"source"."connector" not in');
    expect(query.params.slice(-2).sort()).toEqual([
      UAM_CONNECTOR_ID,
      URJC_CONNECTOR_ID,
    ]);
  });

  it.each([
    [urjc, null],
    [uam, centreCode],
  ] as const)("reads only the facts of %o", (origin, portalCentreCode) => {
    expect(readOriginGuideVerifiableFacts(origin)).toEqual({
      academicYear,
      subjectCode,
      portalPlanCode: planCode,
      portalCentreCode,
    });
  });

  it.each([urjc, uam])(
    "requires an exact extracted code and one canonical URL for $connector",
    (origin) => {
      for (const extractedCode of [null, "", "M-01", "m-001", " M-001"]) {
        expect(
          readOriginGuideVerifiableFacts({ ...origin, extractedCode }),
        ).toBeNull();
      }
      const url = new URL(origin.sourceUrl);
      for (const [name, value] of url.searchParams) {
        for (const duplicate of [value, "other"]) {
          const copy = new URL(url);
          copy.searchParams.append(name, duplicate);
          expect(
            readOriginGuideVerifiableFacts({ ...origin, sourceUrl: copy.href }),
          ).toBeNull();
        }
      }
      for (const sourceUrl of [
        "invalid",
        origin.sourceUrl.replace(url.origin, "https://foreign.test"),
        origin.sourceUrl.replace("https://", "https://user@"),
        origin.sourceUrl.replace(planCode, "PLAN%EF%BB%BF-X"),
        origin.sourceUrl.replace(subjectCode, ""),
        origin.sourceUrl.replace(planCode, ""),
        `${origin.sourceUrl}#discarded`,
        `${origin.sourceUrl}&plan=other`,
      ]) {
        expect(
          readOriginGuideVerifiableFacts({ ...origin, sourceUrl }),
        ).toBeNull();
      }
    },
  );

  it("does not interpret parameters from a different connector", () => {
    for (const { id: connector } of listSourceConnectors()) {
      const other = connector === UAM_CONNECTOR_ID ? urjc : uam;
      expect(
        readOriginGuideVerifiableFacts({ ...other, connector }),
      ).toBeNull();
    }
  });

  it("requires a canonical consecutive year for FU-01", () => {
    for (const year of ["", "2099", "2099-01", "2099/00", "0000-01"]) {
      const sourceUrl = buildUrjcGuideUrl({
        academicYear: year,
        planCode,
        subjectCode,
      });
      expect(readOriginGuideVerifiableFacts({ ...urjc, sourceUrl })).toBeNull();
    }
  });

  it("requires the FU-02 centre and start year even when a course ordinal is present", () => {
    for (const overrides of [
      { _centroDesc: "" },
      { _anoAcademico: "", _codigoCurso: "2099" },
      { _anoAcademico: "2099-00" },
      { _anoAcademico: "0000" },
    ]) {
      const sourceUrl = buildUamGuideUrl({
        formFields: { ...fields, ...overrides },
      });
      expect(readOriginGuideVerifiableFacts({ ...uam, sourceUrl })).toBeNull();
    }
  });
});
