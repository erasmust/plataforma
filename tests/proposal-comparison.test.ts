import type { ActiveMembership, Actor } from "@ea/identity";
import { describe, expect, it, vi } from "vitest";
import {
  compareProposals,
  type Version,
} from "./fixtures/proposal-comparison.ts";

const now = new Date("2031-02-01T00:00:00Z");
function membership(scopeId: string): ActiveMembership {
  return {
    role: "student",
    scopeType: "institution",
    scopeId,
    validFrom: new Date("2031-01-01T00:00:00Z"),
    validUntil: null,
    revokedAt: null,
  };
}
const owner = {
  kind: "user",
  userId: "student",
  mfaEnabled: false,
  memberships: [membership("origin-a")],
} satisfies Actor;

function line(revised = false) {
  const suffix = revised ? "b" : "a";
  const values = {
    courseId: `course-${suffix}`,
    editionId: `edition-${suffix}`,
    guideVersionId: `guide-${suffix}`,
    creditsValue: revised ? "4.35" : "6",
    creditsSystem: "ECTS",
    period: revised ? "S2" : "S1",
    campusId: `campus-${suffix}`,
    institutionId: `destination-${suffix}`,
    academicYear: revised ? "2031/32" : "2030/31",
    equivalenceIds: [`pair-${suffix}`],
  } as const;
  const sources = Object.fromEntries(
    Object.entries(values).map(([field, value]) => [
      field,
      {
        sourceUrl: `https://ficcion.test/${suffix}/${field}`,
        quote: `${field} = ${value}`,
      },
    ]),
  );
  return { code: "FIC-1", title: "Materia ficticia", values, sources };
}

function version(id: string, lines: Version["lines"]): Version {
  return { id, userId: owner.userId, originInstitutionId: "origin-a", lines };
}

const before = version("v1", new Map([["stable", line()]]));
const after = version("v2", new Map([["stable", line(true)]]));

function matchedFields(next: Version) {
  const result = compareProposals(owner, before, next, now);
  if (!result.ok || result.lines[0]?.kind !== "matched")
    throw new Error("Expected matched line");
  return result.lines[0].fields;
}

describe("M7-03 · comparación ficticia de versiones", () => {
  it("no acredita créditos con la cita de otra cantidad", () => {
    const original = line();
    const inconsistent = {
      ...original,
      values: { ...original.values, creditsValue: "60" },
    };
    const fields = matchedFields(
      version("v2", new Map([["stable", inconsistent]])),
    );
    expect(fields.find((f) => f.field === "creditsValue")).toMatchObject({
      status: "unknown",
      to: null,
    });
  });

  it("distingue ediciones de la misma materia si ambas están acreditadas", () => {
    const original = line();
    const revised = line(true);
    const next = {
      ...revised,
      values: { ...revised.values, courseId: original.values.courseId },
      sources: { ...revised.sources, courseId: original.sources.courseId },
    };
    const fields = matchedFields(version("v2", new Map([["stable", next]])));
    expect(fields.find((f) => f.field === "courseId")?.status).toBe(
      "unchanged",
    );
    expect(fields.find((f) => f.field === "editionId")?.status).toBe("changed");
  });

  it("distingue cada cambio con el mismo código y conserva las dos versiones", () => {
    const originals = structuredClone([before, after]);
    const fields = matchedFields(after);
    expect(
      fields.filter((f) => f.status === "changed").map((f) => f.field),
    ).toEqual([
      "courseId",
      "editionId",
      "guideVersionId",
      "creditsValue",
      "period",
      "campusId",
      "institutionId",
      "academicYear",
      "equivalenceIds",
    ]);
    expect(fields.find((f) => f.field === "creditsValue")).toEqual({
      field: "creditsValue",
      status: "changed",
      from: {
        value: "6",
        quote: "creditsValue = 6",
        sourceUrl: "https://ficcion.test/a/creditsValue",
      },
      to: {
        value: "4.35",
        quote: "creditsValue = 4.35",
        sourceUrl: "https://ficcion.test/b/creditsValue",
      },
    });
    expect([before, after]).toStrictEqual(originals);
  });

  it("separa ausencia de evidencia, igualdad y cambios en una misma línea", () => {
    const item = line();
    const next = {
      ...item,
      values: {
        ...item.values,
        courseId: null,
        period: "desconocido" as const,
        guideVersionId: "guide-b",
        campusId: "unverified",
      },
      sources: {
        ...item.sources,
        guideVersionId: line(true).sources.guideVersionId,
        campusId: { sourceUrl: "https://ficcion.test/campus", quote: " " },
      },
    };
    const fields = matchedFields(version("v3", new Map([["stable", next]])));
    expect(
      fields.filter((f) => f.status === "unknown").map((f) => f.field),
    ).toEqual(["courseId", "period", "campusId"]);
    expect(fields.find((f) => f.field === "campusId")?.to).toBeNull();
    expect(fields.find((f) => f.field === "guideVersionId")?.status).toBe(
      "changed",
    );
    expect(fields.find((f) => f.field === "editionId")?.status).toBe(
      "unchanged",
    );
  });

  it("distingue alta y baja aunque coincidan código, título y posición", () => {
    const next = version("v3", new Map([["other", line(true)]]));
    expect(compareProposals(owner, before, next, now)).toMatchObject({
      ok: true,
      before: "v1",
      after: "v3",
      lines: [
        {
          key: "stable",
          kind: "removed",
          fields: expect.arrayContaining([
            expect.objectContaining({
              field: "courseId",
              evidence: expect.objectContaining({ value: "course-a" }),
            }),
          ]),
        },
        {
          key: "other",
          kind: "added",
          fields: expect.arrayContaining([
            expect.objectContaining({
              field: "courseId",
              evidence: expect.objectContaining({ value: "course-b" }),
            }),
          ]),
        },
      ],
    });
  });

  it.each(["before", "after"])(
    "deniega versión ajena o revocada en %s sin leer ninguna línea",
    (side) => {
      const read = vi.fn(() => before.lines);
      const allowed = {
        ...before,
        get lines() {
          return read();
        },
      };
      const denied = {
        ...after,
        get lines() {
          return read();
        },
      };
      const actor = {
        ...owner,
        memberships: [
          ...owner.memberships,
          { ...membership("origin-b"), revokedAt: now },
        ],
      };
      for (const change of [
        { userId: "other" },
        { originInstitutionId: "origin-b" },
      ]) {
        Object.assign(
          denied,
          { userId: owner.userId, originInstitutionId: "origin-a" },
          change,
        );
        const result =
          side === "before"
            ? compareProposals(actor, denied, allowed, now)
            : compareProposals(actor, allowed, denied, now);
        expect(result).toStrictEqual({ ok: false, error: "forbidden" });
        expect(read).not.toHaveBeenCalled();
      }
    },
  );
});
