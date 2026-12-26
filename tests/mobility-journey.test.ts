import type { Actor } from "@ea/identity";
import { describe, expect, it, vi } from "vitest";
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
  instructionVersion: "arrival-v1",
  instructionsVerifiedAt: "2031-01-10",
  lastChecked: "2030-2",
};
const back: Link = {
  ...guide,
  stage: "return",
  instructionVersion: "return-v1",
  instructionsVerifiedAt: "2031-01-12",
};
const sources = { arrival: guide, return: back };
type SourceReference = Pick<
  Link,
  | "institution"
  | "campus"
  | "stage"
  | "instructionsVerifiedAt"
  | "instructionVersion"
>;
type Instruction = {
  sourceUrl: string;
  quote: string;
  officialDeadline: null;
  origin?: SourceReference;
};
type Excerpt = Readonly<SourceReference & { url: string; quote: string }>;

const welcome: Instruction = {
  origin: {
    ...destination,
    stage: "arrival",
    instructionVersion: "arrival-v1",
    instructionsVerifiedAt: "2031-01-10",
  },
  sourceUrl: guide.url,
  quote: "Oficina general",
  officialDeadline: null,
};
const certificate: Instruction = {
  origin: {
    ...destination,
    stage: "return",
    instructionVersion: "return-v1",
    instructionsVerifiedAt: "2031-01-12",
  },
  sourceUrl: back.url,
  officialDeadline: null,
  quote: "Consultas sobre el certificado final",
};
const guidance = { arrival: welcome, return: certificate };
const southLinks = {
  arrival: { ...guide, campus: "south" },
  return: { ...back, campus: "south" },
};
const southGuidance: typeof guidance = {
  arrival: {
    ...welcome,
    origin: {
      institution: "alpha",
      campus: "south",
      stage: "arrival",
      instructionsVerifiedAt: "2031-01-10",
      instructionVersion: "arrival-v1",
    },
    quote: "Acogida del campus sur",
  },
  return: {
    ...certificate,
    origin: {
      institution: "alpha",
      campus: "south",
      stage: "return",
      instructionsVerifiedAt: "2031-01-12",
      instructionVersion: "return-v1",
    },
    quote: "Consultas de regreso del campus sur",
  },
};
const complete = { kind: "complete" } as const;

function pending(procedure: string) {
  return { procedure, confirmedByCentre: null, officialDeadline: null };
}

type Reviews = ReturnType<typeof reviewSemester>;

function hasText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isCalendarDate(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000"))
    return false;
  const day = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value
  );
}

function isSourceUrl(value: string) {
  return (
    hasText(value) &&
    /^https?:\/\/[^/\s]/i.test(value) &&
    !/\s/.test(value) &&
    URL.canParse(value)
  );
}

// Fragmentos ficticios guardados aparte de la instrucción y de la revisión del enlace.
const northExcerpts = {
  arrival: { ...guide, quote: "Oficina general" },
  return: { ...back, quote: "Consultas sobre el certificado final" },
};
const archivedExcerpts: readonly Excerpt[] = [
  northExcerpts.arrival,
  northExcerpts.return,
  { ...southLinks.arrival, quote: "Acogida del campus sur" },
  { ...southLinks.return, quote: "Consultas de regreso del campus sur" },
];

function matchesExcerpt(
  source: Link,
  quote: string,
  excerpts: readonly Excerpt[],
) {
  const matches = excerpts.filter(
    (entry) =>
      entry.institution === source.institution &&
      entry.campus === source.campus &&
      entry.stage === source.stage &&
      entry.url === source.url &&
      entry.instructionVersion === source.instructionVersion &&
      entry.instructionsVerifiedAt === source.instructionsVerifiedAt,
  );
  return matches.length > 0 && matches.every((entry) => entry.quote === quote);
}

function journey(
  { links, instructions } = {
    links: sources,
    instructions: guidance,
  },
  excerpts: readonly Excerpt[] = archivedExcerpts,
) {
  // La fecha y el ámbito se fijan al copiar la cita, antes de revisar la disponibilidad.
  const boundLinks = structuredClone(links);
  const boundInstructions = structuredClone(instructions);
  const verified: Partial<typeof instructions> = {};
  for (const stage of ["arrival", "return"] as const) {
    const source = boundLinks[stage];
    const instruction = boundInstructions[stage];
    const origin = instruction.origin;
    if (
      origin &&
      hasText(origin.institution) &&
      hasText(origin.campus) &&
      hasText(instruction.quote) &&
      isSourceUrl(instruction.sourceUrl) &&
      origin.institution === source.institution &&
      origin.campus === source.campus &&
      origin.stage === stage &&
      source.stage === stage &&
      instruction.sourceUrl === source.url &&
      hasText(origin.instructionVersion) &&
      origin.instructionVersion === source.instructionVersion &&
      isCalendarDate(origin.instructionsVerifiedAt) &&
      origin.instructionsVerifiedAt === source.instructionsVerifiedAt &&
      matchesExcerpt(source, instruction.quote, excerpts)
    ) {
      verified[stage] = instruction;
    }
  }
  const tasks = privateMobilityTasks(verified);

  // La tarea conserva la cita original. Al retomar, solo se ofrece si sigue respaldada.
  function resume(
    actor: Actor,
    stage: Link["stage"],
    now: Date,
    semester: Reviews[number]["semester"],
    reviews: Reviews,
  ) {
    const task = tasks.read(actor, stage, now);
    const source = boundLinks[stage];
    const [candidate, ...others] = reviews.filter(
      (entry) =>
        entry.institution === source.institution &&
        entry.campus === source.campus &&
        entry.stage === stage &&
        entry.stage === source.stage &&
        entry.semester === semester &&
        entry.url === source.url &&
        entry.url === boundInstructions[stage].sourceUrl,
    );
    // El ámbito puede incluir datos de configuración ajenos al resultado de la revisión.
    const conflictingReviews =
      candidate !== undefined &&
      others.some(
        (entry) =>
          entry.reviewer !== candidate.reviewer ||
          entry.status !== candidate.status ||
          entry.instructionVersion !== candidate.instructionVersion ||
          entry.instructionsVerifiedAt !== candidate.instructionsVerifiedAt,
      );
    const review: Reviews[number] | undefined =
      candidate && !conflictingReviews
        ? {
            institution: source.institution,
            campus: source.campus,
            stage,
            semester,
            url: source.url,
            reviewer: candidate.reviewer,
            status: candidate.status,
            instructionVersion: candidate.instructionVersion,
            instructionsVerifiedAt: candidate.instructionsVerifiedAt,
          }
        : undefined;
    const evidence =
      review?.status === "reachable" &&
      review.instructionVersion === source.instructionVersion &&
      review.instructionsVerifiedAt !== null &&
      review.instructionsVerifiedAt === source.instructionsVerifiedAt
        ? task.evidence
        : null;
    // Se enriquece la lectura privada ya emitida, sin crear otra identidad de tarea.
    return Object.assign(task, { evidence, review, conflictingReviews });
  }
  return { ...tasks, resume };
}

function completeAndReopen(
  { prepare, read, update }: ReturnType<typeof journey>,
  stage: Link["stage"],
  now: Date,
) {
  expect(
    update(owner, stage, now, prepare(read(owner, stage, now), complete)),
  ).toBe("updated");
  const remindAt = now.getTime() + 1;
  expect(
    update(
      owner,
      stage,
      now,
      prepare(read(owner, stage, now), { kind: "reopen", remindAt }),
    ),
  ).toBe("updated");
  return new Date(remindAt);
}

describe("M5-05 · itinerario ficticio de una estancia", () => {
  it("retoma la llegada tras una incidencia y reabre el regreso al perder la fuente", () => {
    const { prepare, read, update, resume } = journey();
    const links = [guide, back];
    const reviews = [
      ...reviewSemester(guide, "2031-1", links, () => 200),
      ...reviewSemester(back, "2031-1", links, () => 200),
    ];
    expect(
      update(
        owner,
        "choice",
        choice,
        prepare(read(owner, "choice", choice), complete),
      ),
    ).toBe("updated");
    const selected = read(owner, "choice", choice);
    expect(selected).toMatchObject({
      action: "compare-options",
      responsible: owner.userId,
      evidence: null,
      completedAt: choice.getTime(),
      pending: pending("application"),
    });

    expect(
      update(
        owner,
        "arrival",
        arrival,
        prepare(read(owner, "arrival", arrival), {
          kind: "schedule",
          remindAt: stay.getTime(),
        }),
      ),
    ).toBe("updated");
    expect(
      update(
        owner,
        "incident",
        arrival,
        prepare(read(owner, "incident", arrival), complete),
      ),
    ).toBe("updated");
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
    expect(update(owner, "arrival", stay, prepare(resumed, complete))).toBe(
      "updated",
    );

    expect(
      update(
        owner,
        "return",
        departure,
        prepare(read(owner, "return", departure), complete),
      ),
    ).toBe("updated");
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
      update(
        owner,
        "return",
        followUp,
        prepare(changed, {
          kind: "reopen",
          remindAt,
        }),
      ),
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

  it.each([
    ["arrival", arrival, welcome, "registration"],
    ["return", departure, certificate, "closure"],
  ] as const)(
    "al reabrir %s mantiene la cita ligada a su fecha y ámbito originales",
    (stage, now, evidence, procedure) => {
      const links = structuredClone(sources);
      const link = links[stage];
      const { prepare, resume, update, read } = journey({
        links,
        instructions: guidance,
      });
      const first = reviewSemester(link, "2031-1", [link], () => 200);
      const originalDate = sources[stage].instructionsVerifiedAt;
      expect(
        update(owner, stage, now, prepare(read(owner, stage, now), complete)),
      ).toBe("updated");
      expect(resume(owner, stage, now, "2031-1", first)).toMatchObject({
        completedAt: now.getTime(),
        evidence,
        review: { instructionsVerifiedAt: originalDate },
      });
      const remindAt = followUp.getTime() + 1;
      expect(
        update(
          owner,
          stage,
          followUp,
          prepare(read(owner, stage, followUp), {
            kind: "reopen",
            remindAt,
          }),
        ),
      ).toBe("updated");
      const later = new Date(remindAt);
      const reopened = read(owner, stage, later);
      expect(reopened).toMatchObject({
        completedAt: null,
        reminderDue: true,
        revision: 2,
        pending: pending(procedure),
        evidence,
      });

      link.instructionsVerifiedAt = "2031-08-17";
      const scope = { ...destination, stage };
      const changed = reviewSemester(scope, "2031-2", [link], () => 200);
      expect(changed).toMatchObject([
        { status: "reachable", instructionsVerifiedAt: "2031-08-17" },
      ]);
      const history = [...first, ...changed];
      const original = structuredClone(history);
      for (const reviews of [history, history.toReversed()]) {
        expect(resume(owner, stage, later, "2031-2", reviews)).toEqual({
          ...reopened,
          evidence: null,
          review: changed[0],
          conflictingReviews: false,
        });
        expect(resume(owner, stage, later, "2031-1", reviews)).toMatchObject({
          evidence,
          review: { instructionsVerifiedAt: originalDate },
        });
      }
      expect(history).toEqual(original);
      expect(read(owner, stage, later)).toEqual(reopened);
    },
  );

  it.each([
    { institution: "beta" },
    { campus: "south" },
    { stage: "arrival" },
    { url: "https://alpha.invalid/other" },
  ] as const)(
    "no traslada la cita al cambiar la configuración de regreso en %o",
    (change) => {
      const links = structuredClone(sources);
      const instructions = structuredClone(guidance);
      const { resume } = journey({ links, instructions });
      Object.assign(links.return, change);
      instructions.return.quote = "Otro texto ficticio";
      instructions.return.sourceUrl = links.return.url;
      const link = links.return;
      const other = reviewSemester(link, "2031-2", [link], () => 200);
      expect(other).toHaveLength(1);
      const exact = reviewSemester(back, "2031-2", [back], () => 200);
      expect(resume(owner, "return", followUp, "2031-2", other)).toMatchObject({
        evidence: null,
        review: undefined,
        conflictingReviews: false,
      });
      for (const history of [
        [...other, ...exact],
        [...exact, ...other],
      ]) {
        expect(
          resume(owner, "return", followUp, "2031-2", history),
        ).toMatchObject({
          evidence: certificate,
          review: {
            ...destination,
            stage: "return",
            instructionsVerifiedAt: "2031-01-12",
          },
          conflictingReviews: false,
        });
      }
    },
  );

  it("una revisión posterior no acredita una cita que se vinculó sin fecha", () => {
    const links = structuredClone(sources);
    links.arrival.instructionsVerifiedAt = null;
    const { resume } = journey({ links, instructions: guidance });
    links.arrival = { ...guide };
    const reviews = reviewSemester(guide, "2031-1", [guide], () => 200);
    expect(resume(owner, "arrival", arrival, "2031-1", reviews)).toMatchObject({
      evidence: null,
      review: { status: "reachable", instructionsVerifiedAt: "2031-01-10" },
    });
  });

  it.each([
    { stage: "arrival" },
    { url: "https://alpha.invalid/other" },
  ] as const)(
    "rechaza una referencia inicial ajena al regreso en %o",
    (change) => {
      const link = { ...back, ...change };
      const { resume } = journey({
        links: { ...sources, return: link },
        instructions: guidance,
      });
      const reviews = reviewSemester(back, "2031-1", [back, link], () => 200);
      expect(
        resume(owner, "return", departure, "2031-1", reviews),
      ).toMatchObject({
        evidence: null,
        review: undefined,
      });
    },
  );

  it.each([
    ["restricted", { robots: false }, 0],
    ["pending", { legalNoticeAllows: null }, 0],
    ["reachable", { instructionsVerifiedAt: null }, 1],
    ["reachable", { instructionsVerifiedAt: "2031-08-20" }, 1],
  ] as const)(
    "conserva el recordatorio sin recuperar una cita sin respaldo ante %s con %o",
    (status, change, calls) => {
      const { prepare, resume, update, read } = journey();
      expect(
        update(
          owner,
          "arrival",
          arrival,
          prepare(read(owner, "arrival", arrival), {
            kind: "schedule",
            remindAt: followUp.getTime(),
          }),
        ),
      ).toBe("updated");
      const south = { ...guide, campus: "south" };
      const other = { ...guide, institution: "beta" };
      const alternate = { ...guide, url: "https://alpha.invalid/other" };
      const history = [
        ...reviewSemester(guide, "2031-1", [guide], () => 200),
        ...[south, other, back, alternate].flatMap((link) =>
          reviewSemester(link, "2031-2", [link], () => 200),
        ),
      ];
      const missing = resume(owner, "arrival", followUp, "2031-2", history);
      expect(missing).toMatchObject({
        evidence: null,
        review: undefined,
        conflictingReviews: false,
        reminderDue: true,
      });

      const simulate = vi.fn(() => 200 as const);
      const current = { ...guide, ...change };
      const reviewed = reviewSemester(guide, "2031-2", [current], simulate);
      expect(
        resume(owner, "arrival", followUp, "2031-2", [...history, ...reviewed]),
      ).toMatchObject({
        reminderDue: true,
        evidence: null,
        review: {
          ...destination,
          stage: "arrival",
          semester: "2031-2",
          url: guide.url,
          status,
          instructionsVerifiedAt: current.instructionsVerifiedAt,
        },
        pending: pending("registration"),
      });
      expect(simulate).toHaveBeenCalledTimes(calls);
    },
  );

  it.each([
    ["enlace roto", {}, 404],
    ["acceso restringido", { robots: false }, 200],
    ["revisión pendiente", {}, 301],
    ["versión distinta el mismo día", { instructionVersion: "v2" }, 200],
    ["fecha ausente", { instructionsVerifiedAt: null }, 200],
    [
      "otra fecha de verificación",
      { instructionsVerifiedAt: "2031-01-20" },
      200,
    ],
  ] as const)(
    "retira la cita en ambos órdenes si las revisiones discrepan por %s",
    (_, change, response) => {
      for (const stage of ["arrival", "return"] as const) {
        const target = journey();
        const { resume, read } = target;
        const link = sources[stage];
        const reviews = [
          ...reviewSemester(link, "2031-2", [link], () => 200),
          ...reviewSemester(
            link,
            "2031-2",
            [{ ...link, ...change }],
            () => response,
          ),
        ];
        expect(reviews).toHaveLength(2);
        const histories = [reviews, reviews.toReversed()];
        const original = structuredClone(histories);
        for (const history of histories) {
          expect(
            resume(owner, stage, followUp, "2031-2", history),
          ).toMatchObject({
            revision: 0,
            conflictingReviews: true,
            evidence: null,
            review: undefined,
          });
        }
        const due = completeAndReopen(target, stage, followUp);
        const reopened = read(owner, stage, due);
        expect(reopened).toMatchObject({
          reminderDue: true,
          completedAt: null,
          evidence: guidance[stage],
          pending: pending(stage === "arrival" ? "registration" : "closure"),
        });
        for (const history of histories) {
          expect(resume(owner, stage, due, "2031-2", history)).toEqual({
            ...reopened,
            conflictingReviews: true,
            evidence: null,
            review: undefined,
          });
        }
        expect(histories).toEqual(original);
        expect(read(owner, stage, due)).toEqual(reopened);
      }
    },
  );

  it.each(["arrival", "return"] as const)(
    "en %s las revisiones equivalentes con ámbito mínimo o ampliado coinciden en ambos órdenes",
    (stage) => {
      const target = journey();
      const { resume } = target;
      const link = sources[stage];
      const scope = { ...destination, stage };
      const minimal = reviewSemester(scope, "2031-1", [link], () => 200);
      const extended = reviewSemester(link, "2031-1", [link], () => 200);
      const reviews = [...minimal, ...extended];
      expect(reviews).toHaveLength(2);
      const histories = [reviews, reviews.toReversed()];
      const original = structuredClone(histories);
      const due = completeAndReopen(target, stage, departure);
      for (const history of histories) {
        const result = resume(owner, stage, due, "2031-1", history);
        expect(result).toMatchObject({
          reminderDue: true,
          completedAt: null,
          evidence: guidance[stage],
          conflictingReviews: false,
        });
        expect(result.review).toEqual(minimal[0]);
      }
      expect(histories).toEqual(original);
    },
  );

  it("conserva la cita si las dos revisiones coinciden", () => {
    const reviews = reviewSemester(guide, "2031-1", [guide, guide], () => 200);
    expect(
      journey().resume(owner, "arrival", arrival, "2031-1", reviews),
    ).toMatchObject({
      conflictingReviews: false,
      evidence: welcome,
      review: { status: "reachable", instructionsVerifiedAt: "2031-01-10" },
    });
  });

  it("separa la llegada, el regreso y las reaperturas de dos estancias del titular", () => {
    const links = southLinks;
    const instructions = southGuidance;
    const north = journey();
    const south = journey({ links, instructions });
    const shared = [guide, back, links.arrival, links.return];
    const reviews = shared.flatMap((link) =>
      reviewSemester(link, "2031-1", shared, () => 200),
    );
    expect(
      north.update(
        owner,
        "choice",
        choice,
        north.prepare(north.read(owner, "choice", choice), complete),
      ),
    ).toBe("updated");
    expect(south.read(owner, "choice", choice).completedAt).toBeNull();
    const stages = [
      ["arrival", arrival, welcome, "registration"],
      ["return", departure, certificate, "closure"],
    ] as const;
    for (const [stage, now, northEvidence, procedure] of stages) {
      const due = new Date(now.getTime() + 1000);
      const later = due.getTime() + 1000;
      expect(
        north.update(
          owner,
          stage,
          now,
          north.prepare(north.read(owner, stage, now), complete),
        ),
      ).toBe("updated");
      const initial = south.resume(owner, stage, now, "2031-1", reviews);
      expect(initial).toMatchObject({
        responsible: owner.userId,
        revision: 0,
        completedAt: null,
        reminderDue: false,
        evidence: instructions[stage],
        review: { campus: "south" },
        pending: pending(procedure),
      });
      expect(
        south.update(owner, stage, now, south.prepare(initial, complete)),
      ).toBe("updated");
      expect(
        north.update(
          owner,
          stage,
          now,
          north.prepare(north.read(owner, stage, now), {
            kind: "reopen",
            remindAt: due.getTime(),
          }),
        ),
      ).toBe("updated");
      expect(south.resume(owner, stage, now, "2031-1", reviews)).toEqual({
        ...initial,
        revision: 1,
        completedAt: now.getTime(),
      });
      expect(
        south.update(
          owner,
          stage,
          now,
          south.prepare(south.read(owner, stage, now), {
            kind: "reopen",
            remindAt: later,
          }),
        ),
      ).toBe("updated");
      expect(north.resume(owner, stage, due, "2031-1", reviews)).toMatchObject({
        responsible: owner.userId,
        revision: 2,
        completedAt: null,
        remindAt: due.getTime(),
        reminderDue: true,
        evidence: northEvidence,
        review: { campus: "north" },
        pending: pending(procedure),
      });
      expect(south.resume(owner, stage, due, "2031-1", reviews)).toEqual({
        ...initial,
        revision: 2,
        remindAt: later,
      });
    }
    expect(north.read(owner, "arrival", followUp).remindAt).toBe(
      arrival.getTime() + 1000,
    );
    expect(south.read(owner, "arrival", followUp).remindAt).toBe(
      arrival.getTime() + 2000,
    );
  });

  it.each(["arrival", "return"] as const)(
    "la revisión del equipo no da acceso ajeno ni prolonga la titularidad en %s",
    (stage) => {
      const { prepare, resume, update, read } = journey();
      const link = sources[stage];
      const reviews = reviewSemester(link, "2031-2", [link], () => 200);
      const peer = { ...owner, userId: "peer-320" };
      const team: Actor = {
        ...owner,
        userId: "reviewer-320",
        memberships: owner.memberships.map((membership) => ({
          ...membership,
          role: "team",
          scopeType: "global",
          scopeId: null,
        })),
      };
      expect(
        update(
          owner,
          stage,
          followUp,
          prepare(read(owner, stage, followUp), complete),
        ),
      ).toBe("updated");
      const reopen = {
        kind: "reopen",
        remindAt: expires.getTime() + 1000,
      } as const;
      const before = new Date(expires.getTime() - 1);
      const operation = prepare(read(owner, stage, before), reopen);
      for (const [actor, now] of [
        [peer, before],
        [team, before],
        [owner, expires],
      ] as const) {
        expect(() => resume(actor, stage, now, "2031-2", reviews)).toThrow(
          "forbidden",
        );
        expect(() => update(actor, stage, now, operation)).toThrow("forbidden");
      }
      expect(resume(owner, stage, before, "2031-2", reviews)).toMatchObject({
        revision: 1,
        completedAt: followUp.getTime(),
        evidence: stage === "arrival" ? welcome : certificate,
        review: { reviewer: "team", status: "reachable" },
        pending: { confirmedByCentre: null, officialDeadline: null },
      });
    },
  );

  it.each(["arrival", "return"] as const)(
    "en %s un reintento de otra estancia no consume la misma revisión",
    (stage) => {
      const a = journey();
      const b = journey({ links: southLinks, instructions: southGuidance });
      for (const target of [a, b]) {
        const current = target.read(owner, stage, arrival);
        expect(
          target.update(
            owner,
            stage,
            arrival,
            target.prepare(current, {
              kind: "schedule",
              remindAt: stay.getTime(),
            }),
          ),
        ).toBe("updated");
      }
      const before = b.read(owner, stage, stay);
      const expected = a.read(owner, stage, stay);
      const retry = a.prepare(expected, {
        kind: "schedule",
        remindAt: followUp.getTime(),
      });
      expect(a.update(owner, stage, stay, retry)).toBe("updated");
      expect(a.update(owner, stage, departure, retry)).toBe("stale");
      expect(b.update(owner, stage, departure, retry)).toBe("stale");
      expect(b.read(owner, stage, stay)).toEqual(before);
      expect(b.update(owner, stage, stay, b.prepare(before, complete))).toBe(
        "updated",
      );
      expect(a.read(owner, stage, stay).remindAt).toBe(followUp.getTime());
    },
  );

  it.each(["arrival", "return"] as const)(
    "en %s no atribuye una cita de otro campus, sin origen o de otra versión",
    (stage) => {
      const link = sources[stage];
      const reviews = reviewSemester(link, "2031-1", [link], () => 200);
      const invalid: Instruction[] = [southGuidance[stage]];
      for (const origin of [
        undefined,
        { ...link, institution: "beta" },
        { ...link, stage: stage === "arrival" ? "return" : "arrival" },
        { ...link, instructionsVerifiedAt: null },
        { ...link, instructionsVerifiedAt: "2031-01-08" },
        { ...link, instructionVersion: undefined },
        { ...link, instructionVersion: "v2" },
      ] as const) {
        invalid.push({ ...guidance[stage], origin });
      }
      for (const instruction of invalid) {
        const instructions = { ...guidance, [stage]: instruction };
        const crossed = journey({ links: sources, instructions });
        expect(crossed.read(owner, stage, stay).evidence).toBeNull();
        expect(
          crossed.resume(owner, stage, stay, "2031-1", reviews),
        ).toMatchObject({
          evidence: null,
          review: { campus: "north" },
          pending: { confirmedByCentre: null, officialDeadline: null },
        });
      }
    },
  );

  it.each(["arrival", "return"] as const)(
    "en %s una revisión sin versión o de otra versión no renueva la cita",
    (stage) => {
      const link = sources[stage];
      const a = journey();
      for (const instructionVersion of [undefined, "v2"]) {
        const changed = reviewSemester(
          link,
          "2031-2",
          [{ ...link, instructionVersion }],
          () => 200,
        );
        expect(
          a.resume(owner, stage, followUp, "2031-2", changed).evidence,
        ).toBeNull();
      }
      expect(a.read(owner, stage, followUp).evidence).toEqual(guidance[stage]);
    },
  );
});

describe("M5-05 · procedencia de la versión", () => {
  it.each(["arrival", "return"] as const)(
    "en %s una versión vacía o de espacios no respalda una cita ni con enlace accesible",
    (stage) => {
      const origin = guidance[stage].origin;
      if (!origin) throw new Error("Falta la procedencia ficticia");
      for (const instructionVersion of ["", " ", " \t\n\u00a0"]) {
        const link = { ...sources[stage], instructionVersion };
        const instructions = {
          ...guidance,
          [stage]: {
            ...guidance[stage],
            origin: { ...origin, instructionVersion },
          },
        };
        const target = journey(
          {
            links: { ...sources, [stage]: link },
            instructions,
          },
          [{ ...northExcerpts[stage], instructionVersion }],
        );
        const reviews = reviewSemester(link, "2031-1", [link], () => 200);
        expect(target.read(owner, stage, stay).evidence).toBeNull();
        expect(
          target.resume(owner, stage, stay, "2031-1", reviews),
        ).toMatchObject({
          review: { status: "reachable" },
          evidence: null,
          pending: { confirmedByCentre: null, officialDeadline: null },
        });
      }
    },
  );

  it.each(["arrival", "return"] as const)(
    "en %s exige la referencia literal y descarta un historial sin versión",
    (stage) => {
      const origin = guidance[stage].origin;
      if (!origin) throw new Error("Falta la procedencia ficticia");
      const instructionVersion = " V1 A ";
      const link = { ...sources[stage], instructionVersion };
      const links = { ...sources, [stage]: link };
      const instruction = {
        ...guidance[stage],
        origin: { ...origin, instructionVersion },
      };
      const excerpts = [{ ...northExcerpts[stage], instructionVersion }];
      const target = journey(
        {
          links,
          instructions: { ...guidance, [stage]: instruction },
        },
        excerpts,
      );
      const reviews = reviewSemester(link, "2031-1", [link], () => 200);
      const historical = reviews.map(
        ({ instructionVersion: _, ...review }) => review,
      );
      expect(
        target.resume(owner, stage, stay, "2031-1", historical).evidence,
      ).toBeNull();
      for (const reference of ["V1 A", " v1 a ", " V1  A "]) {
        const changed = reviewSemester(
          link,
          "2031-1",
          [{ ...link, instructionVersion: reference }],
          () => 200,
        );
        expect(
          target.resume(owner, stage, stay, "2031-1", changed).evidence,
        ).toBeNull();
        const mismatched = journey(
          {
            links,
            instructions: {
              ...guidance,
              [stage]: {
                ...instruction,
                origin: { ...origin, instructionVersion: reference },
              },
            },
          },
          excerpts,
        );
        expect(mismatched.read(owner, stage, stay).evidence).toBeNull();
      }
      expect(
        target.resume(owner, stage, stay, "2031-1", reviews).evidence,
      ).toStrictEqual(instruction);
    },
  );
});

describe("M5-05 · seguimiento de dos estancias del titular", () => {
  const links = southLinks;
  const instructions = southGuidance;
  const all = [guide, back, links.arrival, links.return];
  const first = all.flatMap((link) =>
    reviewSemester(link, "2031-1", all, () => 200),
  );
  const history = [
    ...first,
    ...reviewSemester(
      guide,
      "2031-2",
      [{ ...guide, instructionsVerifiedAt: "2031-08-20" }],
      () => 200,
    ),
    ...reviewSemester(back, "2031-2", all, () => 404),
    ...reviewSemester(links.arrival, "2031-2", all, () => 200),
    ...reviewSemester(links.return, "2031-2", all, () => 200),
  ];
  const later = Date.parse("2031-09-01T10:00:00Z");
  const postponed = { kind: "schedule", remindAt: later } as const;

  it("alterna A/B/A sin perder la incidencia, el canal ni el pendiente", () => {
    const a = journey();
    const b = journey({ links, instructions });
    expect(
      a.update(
        owner,
        "choice",
        choice,
        a.prepare(a.read(owner, "choice", choice), complete),
      ),
    ).toBe("updated");
    expect(b.read(owner, "choice", choice).completedAt).toBeNull();
    expect(
      a.update(
        owner,
        "arrival",
        arrival,
        a.prepare(a.read(owner, "arrival", arrival), {
          kind: "schedule",
          remindAt: stay.getTime(),
        }),
      ),
    ).toBe("updated");
    expect(
      a.update(
        owner,
        "incident",
        arrival,
        a.prepare(a.read(owner, "incident", arrival), complete),
      ),
    ).toBe("updated");
    expect(
      b.update(
        owner,
        "arrival",
        arrival,
        b.prepare(b.read(owner, "arrival", arrival), postponed),
      ),
    ).toBe("updated");
    const untouched = b.resume(owner, "arrival", stay, "2031-1", first);
    expect(untouched).toMatchObject({
      evidence: instructions.arrival,
      reminderDue: false,
      review: { campus: "south" },
    });
    expect(b.read(owner, "incident", stay).completedAt).toBeNull();
    expect(a.read(owner, "incident", stay)).toMatchObject({
      action: "collect-evidence",
      completedAt: arrival.getTime(),
      responsible: owner.userId,
      pending: pending("resolution"),
    });
    const recovered = a.resume(owner, "arrival", stay, "2031-1", first);
    expect(recovered).toMatchObject({
      evidence: welcome,
      reminderDue: true,
      pending: pending("registration"),
      responsible: owner.userId,
      review: {
        campus: "north",
        reviewer: "team",
        instructionsVerifiedAt: "2031-01-10",
      },
    });
    const postpone = a.prepare(recovered, postponed);
    expect(a.update(owner, "arrival", stay, postpone)).toBe("updated");
    expect(a.update(owner, "arrival", stay, postpone)).toBe("stale");
    expect(
      a.update(owner, "arrival", stay, a.prepare(recovered, complete)),
    ).toBe("stale");
    expect(b.resume(owner, "arrival", stay, "2031-1", first)).toEqual(
      untouched,
    );
    expect(
      a.update(
        owner,
        "return",
        departure,
        a.prepare(a.read(owner, "return", departure), complete),
      ),
    ).toBe("updated");
    expect(a.resume(owner, "return", departure, "2031-1", first)).toMatchObject(
      {
        evidence: certificate,
        completedAt: departure.getTime(),
        pending: pending("closure"),
      },
    );
    for (const reviews of [history, history.toReversed()]) {
      const current = a.resume(
        owner,
        "arrival",
        new Date(later - 1),
        "2031-2",
        reviews,
      );
      expect(current).toMatchObject({
        evidence: null,
        reminderDue: false,
        remindAt: later,
        revision: 2,
        pending: pending("registration"),
        review: {
          status: "reachable",
          campus: "north",
          instructionsVerifiedAt: "2031-08-20",
        },
      });
      expect(
        a.resume(owner, "arrival", new Date(later), "2031-2", reviews),
      ).toEqual({ ...current, reminderDue: true });
      expect(
        b.resume(owner, "arrival", followUp, "2031-2", reviews),
      ).toMatchObject({
        evidence: instructions.arrival,
        revision: 1,
        review: { campus: "south" },
      });
      expect(
        a.resume(owner, "return", followUp, "2031-2", reviews),
      ).toMatchObject({
        completedAt: departure.getTime(),
        responsible: owner.userId,
        evidence: null,
        review: {
          campus: "north",
          status: "broken",
          instructionsVerifiedAt: "2031-01-12",
        },
        pending: pending("closure"),
      });
      expect(
        b.resume(owner, "return", followUp, "2031-2", reviews),
      ).toMatchObject({
        evidence: instructions.return,
        revision: 0,
        completedAt: null,
        review: { campus: "south" },
        pending: pending("closure"),
      });
    }
    expect(
      a.update(
        owner,
        "return",
        followUp,
        a.prepare(a.read(owner, "return", followUp), {
          kind: "reopen",
          remindAt: later,
        }),
      ),
    ).toBe("updated");
    expect(
      a.resume(owner, "return", new Date(later), "2031-2", history),
    ).toMatchObject({
      completedAt: null,
      revision: 2,
      reminderDue: true,
      evidence: null,
      pending: pending("closure"),
    });
    expect(b.read(owner, "return", new Date(later)).revision).toBe(0);
  });

  it("revalida pertenencia antes de reintentar en A o B y antes de consultar el historial", () => {
    const formerStudent: Actor = { ...owner, memberships: [] };
    const revoked: Actor = {
      ...owner,
      memberships: owner.memberships.map((m) => ({
        ...m,
        revokedAt: followUp,
      })),
    };
    const filter = vi.fn(() => {
      throw new Error("historial consultado");
    });
    const guarded = Object.assign([...history], { filter });
    for (const target of [journey(), journey({ links, instructions })]) {
      for (const stage of ["arrival", "return"] as const) {
        const finish = target.prepare(
          target.read(owner, stage, departure),
          complete,
        );
        expect(target.update(owner, stage, departure, finish)).toBe("updated");
        const before = new Date(expires.getTime() - 1);
        const snapshot = target.resume(owner, stage, before, "2031-2", history);
        const retry = {
          kind: "reopen",
          remindAt: expires.getTime() + 1000,
        } as const;
        const reopen = target.prepare(snapshot, retry);
        for (const [actor, now] of [
          [revoked, followUp],
          [formerStudent, followUp],
          [owner, expires],
          [{ ...owner, userId: "peer" }, before],
        ] as const) {
          expect(() =>
            target.resume(actor, stage, now, "2031-2", guarded),
          ).toThrow("forbidden");
          expect(() => target.update(actor, stage, now, finish)).toThrow(
            "forbidden",
          );
          expect(() => target.update(actor, stage, now, reopen)).toThrow(
            "forbidden",
          );
        }
        expect(target.resume(owner, stage, before, "2031-2", history)).toEqual(
          snapshot,
        );
      }
    }
    expect(filter).not.toHaveBeenCalled();
  });
});

it("dos estancias de idéntico ámbito admiten recordatorios distintos aun con la misma revisión", () => {
  const x = journey();
  const y = journey();
  const due = departure.getTime() + 1000;
  for (const [target, remindAt] of [
    [x, due],
    [y, due + 1000],
  ] as const) {
    expect(
      target.update(
        owner,
        "return",
        departure,
        target.prepare(target.read(owner, "return", departure), {
          kind: "schedule",
          remindAt,
        }),
      ),
    ).toBe("updated");
  }
  expect(x.read(owner, "return", new Date(due))).toMatchObject({
    revision: 1,
    reminderDue: true,
  });
  expect(y.read(owner, "return", new Date(due))).toMatchObject({
    revision: 1,
    reminderDue: false,
  });
  const fromX = x.prepare(x.read(owner, "return", new Date(due)), complete);
  expect(y.update(owner, "return", new Date(due), fromX)).toBe("stale");
  expect(() =>
    y.update({ ...owner, userId: "peer" }, "return", new Date(due), fromX),
  ).toThrow("forbidden");
  expect(() => y.update(owner, "return", expires, fromX)).toThrow("forbidden");
  expect(
    y.update(
      owner,
      "return",
      new Date(due),
      y.prepare(y.read(owner, "return", new Date(due)), complete),
    ),
  ).toBe("updated");
  expect(x.read(owner, "return", new Date(due + 1000))).toMatchObject({
    remindAt: due,
    revision: 1,
    completedAt: null,
    pending: pending("closure"),
  });
  expect(y.read(owner, "return", new Date(due + 1000))).toMatchObject({
    remindAt: null,
    revision: 2,
    completedAt: due,
    pending: pending("closure"),
  });
});

it.each(["arrival", "return"] as const)(
  "en %s ni una revisión del ámbito anterior ni una mezcla inversa cambian la procedencia",
  (stage) => {
    const original = structuredClone(southGuidance);
    const links = structuredClone(southLinks);
    const first = reviewSemester(
      links[stage],
      "2031-1",
      [links[stage]],
      () => 200,
    );
    const target = journey({ links, instructions: original });
    const crossed = journey({ links, instructions: guidance });
    const next = { ...links[stage], instructionVersion: "next" };
    const reviewed = reviewSemester(links[stage], "2031-2", [next], () => 200);
    const other = reviewSemester(
      sources[stage],
      "2031-2",
      [sources[stage]],
      () => 200,
    );
    original[stage].origin = guidance[stage].origin;
    links[stage].instructionVersion = "next";
    expect(target.resume(owner, stage, stay, "2031-1", first).evidence).toEqual(
      southGuidance[stage],
    );
    expect(
      crossed.resume(owner, stage, stay, "2031-1", first).evidence,
    ).toBeNull();
    const history = [...first, ...reviewed, ...other];
    expect(
      target.resume(owner, stage, followUp, "2031-2", history),
    ).toMatchObject({
      evidence: null,
      review: { campus: "south", instructionVersion: "next" },
    });
    const origin = southGuidance[stage].origin;
    if (!origin) throw new Error("Falta la procedencia ficticia del sur");
    const corrected = journey(
      {
        links,
        instructions: {
          ...southGuidance,
          [stage]: {
            ...southGuidance[stage],
            quote: "Consulta actualizada",
            origin: { ...origin, instructionVersion: "next" },
          },
        },
      },
      [{ ...next, quote: "Consulta actualizada" }],
    );
    expect(
      corrected.resume(owner, stage, followUp, "2031-2", history).evidence
        ?.quote,
    ).toBe("Consulta actualizada");
    expect(
      corrected.resume(owner, stage, stay, "2031-1", history).evidence,
    ).toBeNull();
  },
);

describe("M5-05 · calidad de la referencia inicial", () => {
  for (const stage of ["arrival", "return"] as const) {
    it.each([
      ["fecha vacía", { instructionsVerifiedAt: "  " }, {}],
      ["fecha imposible", { instructionsVerifiedAt: "2031-02-31" }, {}],
      ["URL vacía", { url: "" }, {}],
      ["URL sin servidor", { url: "https:///" }, {}],
      ["URL relativa", { url: "/movilidad" }, {}],
      ["campus vacío", { campus: " " }, {}],
      ["institución vacía", { institution: " " }, {}],
      ["literal vacío", {}, { quote: "  " }],
    ] as const)(
      `${stage} descarta %s aunque los datos coincidan`,
      (_, change, text) => {
        const link = { ...sources[stage], ...change };
        const origin = guidance[stage].origin;
        if (!origin) throw new Error("Falta la procedencia ficticia");
        const instruction = {
          ...guidance[stage],
          ...text,
          sourceUrl: link.url,
          origin: { ...origin, ...change },
        };
        const target = journey(
          {
            links: { ...sources, [stage]: link },
            instructions: { ...guidance, [stage]: instruction },
          },
          [{ ...northExcerpts[stage], ...change, ...text }],
        );
        const reviews = reviewSemester(link, "2031-1", [link], () => 200);
        expect(target.read(owner, stage, stay).evidence).toBeNull();
        expect(
          target.resume(owner, stage, stay, "2031-1", reviews),
        ).toMatchObject({
          evidence: null,
          pending: { confirmedByCentre: null, officialDeadline: null },
        });
      },
    );
  }

  it("distingue el día bisiesto y exige una fecha de calendario completa", () => {
    for (const day of ["2000-02-29", "2032-02-29", "2031-04-30"])
      expect(isCalendarDate(day)).toBe(true);
    for (const day of [
      "1900-02-29",
      "2031-02-29",
      "2031-04-31",
      "2031-13-01",
      "2031-00-10",
      "2031-01-00",
      "0000-01-01",
      "31-01-01",
      "2031-01-01T00:00:00Z",
      "2031-01-01 ",
    ])
      expect(isCalendarDate(day)).toBe(false);
  });
});

describe("M5-05 · cotejo literal con el fragmento guardado", () => {
  for (const stage of ["arrival", "return"] as const) {
    const link = sources[stage];
    const reviews = reviewSemester(link, "2031-1", [link], () => 200);
    const excerpt = northExcerpts[stage];
    const replaced = { ...guidance[stage], quote: "Canal alternativo" };
    const changed = { ...excerpt, quote: "Canal alternativo" };

    it(`${stage} retira un texto sustituido aunque coincidan versión y fecha`, () => {
      const target = journey({
        links: sources,
        instructions: { ...guidance, [stage]: replaced },
      });
      expect(target.read(owner, stage, stay).evidence).toBeNull();
      expect(
        target.resume(owner, stage, stay, "2031-1", reviews),
      ).toMatchObject({
        evidence: null,
        review: {
          status: "reachable",
          instructionVersion: link.instructionVersion,
        },
        pending: { confirmedByCentre: null, officialDeadline: null },
      });
    });

    it(`${stage} distingue la disponibilidad del enlace de una cita cotejada`, () => {
      const config = { links: sources, instructions: guidance };
      for (const refs of [
        [],
        [excerpt, changed],
        [changed, excerpt],
        [{ ...excerpt, quote: `${excerpt.quote} ` }],
        [{ ...excerpt, instructionVersion: "v2" }],
        [{ ...excerpt, instructionsVerifiedAt: "2031-02-01" }],
        [{ ...excerpt, campus: "south" }],
        [{ ...excerpt, institution: "beta" }],
        [{ ...excerpt, url: "https://alpha.invalid/otro" }],
        [{ ...excerpt, stage: stage === "arrival" ? "return" : "arrival" }],
      ] as const) {
        const target = journey(config, refs);
        expect(
          target.resume(owner, stage, stay, "2031-1", reviews),
        ).toMatchObject({
          review: { status: "reachable" },
          evidence: null,
        });
      }
      const original = structuredClone(excerpt);
      const target = journey(config, [original, excerpt]);
      original.quote = changed.quote;
      expect(
        target.resume(owner, stage, stay, "2031-1", reviews).evidence,
      ).toStrictEqual(guidance[stage]);
      expect(
        target.resume(owner, stage, followUp, "2031-2", reviews).evidence,
      ).toBeNull();
      expect(target.read(owner, stage, followUp).evidence).toStrictEqual(
        guidance[stage],
      );
    });
  }
});
