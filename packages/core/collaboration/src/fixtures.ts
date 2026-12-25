import type { RehearsalActor } from "@ea/identity";
import type { MobilityCase } from "./assignments.ts";

export function person(
  userId: string,
  role: RehearsalActor["role"],
  overrides: Partial<RehearsalActor> = {},
): RehearsalActor {
  return {
    kind: "rehearsal",
    userId,
    role,
    membershipId: `${userId}-1`,
    institutionId: "origin",
    centreId: "north",
    validFrom: 0,
    validUntil: 100,
    revoked: false,
    secondFactorVerified: role !== "student",
    ...overrides,
  };
}

export function mobility(
  code: string,
  overrides: Partial<MobilityCase> = {},
): MobilityCase {
  return {
    code,
    ownerId: "owner",
    institutionId: "origin",
    centreId: "north",
    destinationId: `destination-${code}`,
    period: "S1",
    academicYear: "year",
    validFrom: 1,
    validUntil: 80,
    ...overrides,
  };
}

export function directory() {
  const clock = { at: 10 };
  const users = [
    person("owner", "student"),
    person("other", "student"),
    person("c1", "coordinator"),
    person("c2", "coordinator"),
    person("dispatch", "dispatcher"),
    person("backup", "dispatcher"),
    person("staff", "team"),
    person("admin", "admin"),
    person("outside", "coordinator", { centreId: "south" }),
  ];
  const actors = new Map(users.map((actor) => [actor.userId, actor]));
  const resolve = (id: string) => actors.get(id);
  const now = () => clock.at;
  return { clock, actors, resolve, now };
}

export function order(
  code = "A",
  coordinatorId = "c1",
  expectedRevision = 0,
  validFrom = 10,
  validUntil = 70,
) {
  return {
    code,
    expectedRevision,
    replacement: { coordinatorId, validFrom, validUntil },
  };
}
