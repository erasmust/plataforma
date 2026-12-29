import { randomUUID } from "node:crypto";
import { listPublicEditions } from "@ea/catalog";
import { closeDb } from "@ea/db";
import {
  getPublicDegree,
  getPublicInstitution,
  listPublicInstitutions,
  listPublicInstitutionsWithDegreeCount,
} from "@ea/institutions";
import { afterAll, expect, it } from "vitest";
import { save, seedPublicCatalog } from "../fixtures/public-catalog.ts";

afterAll(closeDb);

it("counts every degree shown on each institution page in stable name and ID order", async () => {
  const prefix = `Institución ficticia ${randomUUID()}`;
  const expected = new Map<string, number>();
  for (const [suffix, count] of [
    ["B", 1],
    ["A", 0],
    ["A", 3],
  ] as const) {
    const institutionId = await save("institution", {
      code: randomUUID(),
      name: `${prefix} ${suffix}`,
      country: "País ficticio",
      website: "https://example.test/registro",
    });
    expected.set(institutionId, count);
    for (let i = 0; i < count; i++) {
      await save("degree", {
        institutionId,
        name: `Titulación ficticia ${i}`,
        level: "Grado ficticio",
      });
    }
  }

  const institutions = (await listPublicInstitutions()).filter(({ id }) =>
    expected.has(id),
  );
  const rows = (await listPublicInstitutionsWithDegreeCount()).filter(
    ({ id }) => expected.has(id),
  );
  expect(rows).toHaveLength(expected.size);
  expect(rows).toEqual(
    institutions.map(({ id, name }) => ({
      id,
      name,
      degreeCount: expected.get(id),
    })),
  );
  for (const { id, degreeCount } of rows) {
    expect((await getPublicInstitution(id))?.degrees).toHaveLength(degreeCount);
  }
});

it("projects only current public editions and original capture metadata using the app role", async () => {
  const fixture = await seedPublicCatalog();
  const publicEditions = await listPublicEditions({
    studyPlanId: fixture.studyPlanId,
  });
  expect(publicEditions).toStrictEqual(
    fixture.editions.map((edition) => ({
      ...edition,
      academicYear: "2026-27",
    })),
  );
  for (const edition of publicEditions) {
    for (const field of [
      "extractionId",
      "contents",
      "learningOutcomes",
      "publishedBy",
      "fieldFragmentRefs",
    ]) {
      expect(edition).not.toHaveProperty(field);
    }
  }
  expect(await listPublicEditions({ studyPlanId: randomUUID() })).toEqual([]);
  expect(await listPublicInstitutions()).toContainEqual({
    id: fixture.institutionId,
    name: fixture.institutionName,
    country: "País ficticio",
  });
  expect(await getPublicInstitution(fixture.institutionId)).toEqual({
    id: fixture.institutionId,
    name: fixture.institutionName,
    degrees: [{ id: fixture.degreeId, name: fixture.degreeName }],
  });
  expect(
    await getPublicDegree(fixture.institutionId, fixture.degreeId),
  ).toEqual({
    id: fixture.degreeId,
    name: fixture.degreeName,
    institution: { id: fixture.institutionId, name: fixture.institutionName },
    plans: [{ id: fixture.studyPlanId, code: "PLAN-PUB" }],
  });
  expect(await getPublicDegree(randomUUID(), fixture.degreeId)).toBeNull();
});
