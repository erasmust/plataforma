import { randomUUID } from "node:crypto";
import { listPublicEditions } from "@ea/catalog";
import { closeDb } from "@ea/db";
import {
  getPublicDegree,
  getPublicInstitution,
  listPublicInstitutions,
} from "@ea/institutions";
import { afterAll, expect, it } from "vitest";
import { seedPublicCatalog } from "../fixtures/public-catalog.ts";

afterAll(closeDb);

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
