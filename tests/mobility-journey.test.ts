import type { Actor } from "@ea/identity";
import { describe, expect, it } from "vitest";
import { type Link, reviewSemester } from "./fixtures/arrival-return-links.ts";
import { privateMobilityTasks } from "./fixtures/private-mobility-tasks.ts";

const choice = new Date("2031-01-15T00:00:00Z");
const arrival = new Date("2031-02-01T00:00:00Z");
const stay = new Date("2031-02-02T00:00:00Z");
const departure = new Date("2031-06-01T00:00:00Z");
const followUp = new Date("2031-09-01T00:00:00Z");
const expires = new Date("2031-09-02T00:00:00Z");
const owner = {
  kind: "user",
  userId: "owner-462",
  mfaEnabled: true,
  memberships: [
    {
      role: "student",
      scopeType: "institution",
      scopeId: "origin-462",
      validFrom: choice,
      validUntil: expires,
      revokedAt: null,
    },
  ],
} satisfies Actor;

const destination = { institution: "alpha", campus: "north" };
const guide: Link = {
  ...destination,
  stage: "arrival",
  url: "https://alpha.invalid/mobility",
  robots: true,
  legalNoticeAllows: true,
  instructionsVerifiedAt: "2031-01-10",
  lastChecked: "2030-2",
};
const back: Link = {
  ...guide,
  stage: "return",
  instructionsVerifiedAt: "2031-01-12",
};
const sources = { arrival: guide, return: back };
const welcome = {
  sourceUrl: guide.url,
  quote: "Oficina general",
  officialDeadline: null,
};
const certificate = {
  sourceUrl: back.url,
  officialDeadline: null,
  quote: "Consultas sobre el certificado final",
};
const complete = { kind: "complete" } as const;

function pending(procedure: string) {
  return { procedure, confirmedByCentre: null, officialDeadline: null };
}

type Reviews = ReturnType<typeof reviewSemester>;

function journey() {
  const tasks = privateMobilityTasks({ arrival: welcome, return: certificate });

  // La tarea conserva la cita original. Al retomar, solo se ofrece si sigue respaldada.
  function resume(
    actor: Actor,
    stage: Link["stage"],
    now: Date,
    semester: Reviews[number]["semester"],
    reviews: Reviews,
  ) {
    const task = tasks.read(actor, stage, now);
    const review = reviews.find(
      (entry) =>
        entry.institution === destination.institution &&
        entry.campus === destination.campus &&
        entry.stage === stage &&
        entry.semester === semester &&
        entry.url === task.evidence?.sourceUrl,
    );
    const evidence =
      review?.status === "reachable" &&
      review.instructionsVerifiedAt !== null &&
      review.instructionsVerifiedAt === sources[stage].instructionsVerifiedAt
        ? task.evidence
        : null;
    return { ...task, evidence, review };
  }
  return { ...tasks, resume };
}

describe("M5-05 · itinerario ficticio de una estancia", () => {
  it("retoma la llegada tras una incidencia y reabre el regreso al perder la fuente", () => {
    const { read, update, resume } = journey();
    const links = [guide, back];
    const reviews = [
      ...reviewSemester(guide, "2031-1", links, () => 200),
      ...reviewSemester(back, "2031-1", links, () => 200),
    ];
    expect(update(owner, "choice", choice, 0, complete)).toBe("updated");
    const selected = read(owner, "choice", choice);
    expect(selected).toMatchObject({
      action: "compare-options",
      responsible: owner.userId,
      evidence: null,
      completedAt: choice.getTime(),
      pending: pending("application"),
    });

    expect(
      update(owner, "arrival", arrival, 0, {
        kind: "schedule",
        remindAt: stay.getTime(),
      }),
    ).toBe("updated");
    expect(update(owner, "incident", arrival, 0, complete)).toBe("updated");
    const incident = read(owner, "incident", stay);
    expect(incident).toMatchObject({
      action: "collect-evidence",
      responsible: owner.userId,
      evidence: null,
      completedAt: arrival.getTime(),
      pending: pending("resolution"),
    });
    const resumed = resume(owner, "arrival", stay, "2031-1", reviews);
    expect(resumed).toMatchObject({
      action: "prepare-documents",
      responsible: owner.userId,
      reminderDue: true,
      completedAt: null,
      evidence: welcome,
      review: { reviewer: "team", instructionsVerifiedAt: "2031-01-10" },
      pending: pending("registration"),
    });
    expect(update(owner, "arrival", stay, resumed.revision, complete)).toBe(
      "updated",
    );

    expect(update(owner, "return", departure, 0, complete)).toBe("updated");
    const closed = resume(owner, "return", departure, "2031-1", reviews);
    expect(closed).toMatchObject({
      action: "review-documents",
      responsible: owner.userId,
      evidence: certificate,
      completedAt: departure.getTime(),
      pending: pending("closure"),
    });

    const next = reviewSemester(back, "2031-2", links, () => 404);
    const history = [...reviews, ...next];
    const beforeReopening = structuredClone(history);
    const changed = resume(owner, "return", followUp, "2031-2", history);
    expect(changed).toMatchObject({
      completedAt: departure.getTime(),
      evidence: null,
      review: {
        status: "broken",
        reviewer: "team",
        instructionsVerifiedAt: "2031-01-12",
      },
      pending: closed.pending,
    });
    const remindAt = followUp.getTime() + 1000;
    expect(
      update(owner, "return", followUp, changed.revision, {
        kind: "reopen",
        remindAt,
      }),
    ).toBe("updated");
    const later = new Date(remindAt);
    expect(resume(owner, "return", later, "2031-2", history)).toEqual({
      ...changed,
      completedAt: null,
      revision: 2,
      remindAt,
      reminderDue: true,
    });
    expect(history).toEqual(beforeReopening);
    expect(read(owner, "choice", later)).toEqual(selected);
    expect(read(owner, "incident", later)).toEqual(incident);
    expect(read(owner, "arrival", later)).toMatchObject({
      completedAt: stay.getTime(),
      pending: resumed.pending,
    });
  });
});
