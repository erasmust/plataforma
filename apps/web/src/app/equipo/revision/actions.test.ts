import {
  CatalogError,
  type PublishCourseEditionHooks,
  publishReviewedCapture,
} from "@ea/catalog";
import { type ActiveMembership, type Actor, getActor } from "@ea/identity";
import { markCourseEditionSuperseded } from "@ea/memory";
import { recordCaptureReview } from "@ea/sources";
import { revalidatePath } from "next/cache";
import { beforeEach, describe, expect, it, vi } from "vitest";
import messages from "../../../../messages/es.json" with { type: "json" };
import { publishReview, saveReviewNote } from "./actions.ts";

vi.mock("@ea/catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ea/catalog")>()),
  publishReviewedCapture: vi.fn(),
}));
vi.mock("@ea/identity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ea/identity")>()),
  getActor: vi.fn(),
}));
vi.mock("@ea/sources", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ea/sources")>()),
  recordCaptureReview: vi.fn(),
}));
vi.mock("@ea/memory", () => ({ markCourseEditionSuperseded: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  forbidden: () => {
    throw new Error("forbidden");
  },
}));

const captureId = "20c5aeb0-bb67-4c94-b3ad-8c82ced87602";
const extractionId = "20c5aeb0-bb67-4c94-b3ad-8c82ced87603";
const planA = "20c5aeb0-bb67-4c94-b3ad-8c82ced87604";
const planB = "20c5aeb0-bb67-4c94-b3ad-8c82ced87605";
const team: ActiveMembership = {
  role: "team",
  scopeType: "global",
  scopeId: null,
  validFrom: new Date(0),
  validUntil: null,
  revokedAt: null,
};
const reviewer = {
  kind: "user",
  userId: "synthetic-reviewer",
  mfaEnabled: true,
  memberships: [team],
} satisfies Actor;

function reviewForm(studyPlanIds: string[] = []) {
  const form = new FormData();
  form.set("academicYear", "2026-27");
  form.set("period", "S1");
  for (const id of studyPlanIds) form.append("studyPlanId", id);
  return form;
}

const deniedActors = [
  [{ kind: "visitor" }, "redirect:/entrar?siguiente=%2Fequipo%2Frevision"],
  [{ ...reviewer, memberships: [{ ...team, role: "student" }] }, "forbidden"],
  [{ ...reviewer, memberships: [] }, "forbidden"],
  [
    { ...reviewer, memberships: [{ ...team, revokedAt: new Date(1) }] },
    "forbidden",
  ],
  [
    { ...reviewer, memberships: [{ ...team, validUntil: new Date(1) }] },
    "forbidden",
  ],
  [
    {
      ...reviewer,
      memberships: [
        { ...team, scopeType: "institution", scopeId: "synthetic-issuer" },
      ],
    },
    "forbidden",
  ],
  [
    { ...reviewer, mfaEnabled: false },
    "redirect:/cuenta/seguridad?motivo=equipo",
  ],
] satisfies [Actor, string][];

describe("publishReview", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getActor).mockResolvedValue(reviewer);
  });

  it.each(deniedActors)(
    "checks central authorization before publishing (%#)",
    async (actor, error) => {
      vi.mocked(getActor).mockResolvedValue(actor);
      await expect(
        publishReview(
          captureId,
          extractionId,
          null,
          reviewForm([planA, planB]),
        ),
      ).rejects.toThrow(error);
      expect(publishReviewedCapture).not.toHaveBeenCalled();
      expect(markCourseEditionSuperseded).not.toHaveBeenCalled();
    },
  );

  it.each([
    { studyPlanIds: [planA, planB], changed: true, outcome: "published" },
    { studyPlanIds: [], changed: true, outcome: "unlisted" },
    { studyPlanIds: [planA], changed: false, outcome: "unchanged" },
  ])(
    "passes exactly the selected plan UUIDs in one publication",
    async ({ studyPlanIds, changed, outcome }) => {
      const previous = { error: "invalid" } as const;
      const form = reviewForm(studyPlanIds);
      form.append("$ACTION_REF_0", "$ACTION_0:0");
      vi.mocked(publishReviewedCapture).mockResolvedValue({
        changed,
      } as Awaited<ReturnType<typeof publishReviewedCapture>>);
      await expect(
        publishReview(captureId, extractionId, previous, form),
      ).rejects.toThrow(
        `redirect:/equipo/revision?captura=${captureId}&resultado=${outcome}`,
      );
      expect(revalidatePath).toHaveBeenCalledWith("/equipo/revision");
      expect(publishReviewedCapture).toHaveBeenCalledExactlyOnceWith(
        {
          captureId,
          extractionId,
          academicYear: "2026-27",
          periodNormalized: "S1",
          studyPlanIds,
        },
        reviewer.userId,
        { onEditionSuperseded: expect.any(Function) },
      );
      expect(markCourseEditionSuperseded).not.toHaveBeenCalled();
    },
  );

  it.each([
    { failure: null },
    { failure: new Error("Synthetic invalidation failure") },
  ])(
    "awaits memory invalidation with the catalogue's supersession event and transaction (%#)",
    async ({ failure }) => {
      const event = {
        previousEditionId: "20c5aeb0-bb67-4c94-b3ad-8c82ced87606",
        newEditionId: "20c5aeb0-bb67-4c94-b3ad-8c82ced87607",
        actorUserId: reviewer.userId,
      };
      const tx = {} as Parameters<
        NonNullable<PublishCourseEditionHooks["onEditionSuperseded"]>
      >[1];
      const invalidate = vi.mocked(markCourseEditionSuperseded);
      if (failure) invalidate.mockRejectedValueOnce(failure);
      else
        invalidate.mockResolvedValueOnce({
          markedCount: 0,
          affectedAnalysisIds: [],
          affectedMemoryIds: [],
        });
      vi.mocked(publishReviewedCapture).mockImplementationOnce(
        async (_input, _actor, hooks) => {
          if (!hooks?.onEditionSuperseded)
            throw new Error("Missing supersession hook");
          await hooks.onEditionSuperseded(event, tx);
          return { changed: true } as Awaited<
            ReturnType<typeof publishReviewedCapture>
          >;
        },
      );

      const publication = publishReview(
        captureId,
        extractionId,
        null,
        reviewForm([planA]),
      );
      if (failure) await expect(publication).rejects.toBe(failure);
      else
        await expect(publication).rejects.toThrow(
          `redirect:/equipo/revision?captura=${captureId}&resultado=published`,
        );
      expect(invalidate).toHaveBeenCalledTimes(1);
      expect(invalidate.mock.calls[0]?.[0]).toBe(event);
      expect(invalidate.mock.calls[0]?.[1]).toBe(tx);
    },
  );

  it.each([
    ["academicYear", "2026-27"],
    ["period", "S1"],
    ["studyPlanId", ""],
    ["studyPlanId", "invalid"],
    ["studyPlanId", new File([planA], "plan.txt")],
    ["studyPlanIds", planA],
    ["institutionId", planB],
    ["requiresOriginPlan", "false"],
    ["connector", "destination"],
    ["planVerified", "true"],
    ["sourceQuote", "Synthetic plan evidence"],
  ] as const)(
    "rejects malformed or repeated form entries (%#)",
    async (key, value) => {
      const form = reviewForm([planA]);
      form.append(key, value);
      await expect(
        publishReview(captureId, extractionId, null, form),
      ).resolves.toEqual({ error: "invalid" });
      expect(publishReviewedCapture).not.toHaveBeenCalled();
      expect(markCourseEditionSuperseded).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["guide_year", "guideYear", /curso elegido no coincide/],
    ["plan_missing", "planMissing", /Marca al menos un plan/],
    ["plan_unavailable", "planUnavailable", /ya no es la versión vigente/],
    ["plan_institution", "planInstitution", /pertenece a otra institución/],
    ["plan_source", "planSource", /no están en el sitio web registrado/],
    // Neither a repeated parameter nor an unreadable URL proves another plan.
    ["plan_source_scope", "planSourceScope", /^No se puede comprobar/],
    ["plan_centre", "planCentre", /mismo centro registrado/],
    ["plan_repeated", "planRepeated", /mismo código/],
    ["plan_validity", "planValidity", /no cubre todo el curso/],
    [
      "plan_quote",
      "planQuote",
      /plan y el curso.*centro si la titulación tiene uno registrado.*asignatura si el plan no es el que indica la guía/,
    ],
    ["plan_code", "planCode", /ninguno de los marcados tiene su código/],
  ] as const)(
    "translates %s and explains it to the reviewer",
    async (detail, error, explanation) => {
      vi.mocked(publishReviewedCapture).mockRejectedValue(
        new CatalogError("plan_course_conflict", detail),
      );
      await expect(
        publishReview(captureId, extractionId, null, reviewForm([planA])),
      ).resolves.toEqual({ error });
      expect(messages.ReviewErrors[error]).toMatch(explanation);
    },
  );

  it.each([
    ["plan_issuer_mismatch", "plan"],
    ["plan_course_conflict", "plan"],
    ["edition_provenance_conflict", "provenance"],
  ] as const)(
    "explains %s without exposing the institution or selection",
    async (reason, error) => {
      vi.mocked(publishReviewedCapture).mockRejectedValue(
        new CatalogError(reason),
      );
      await expect(
        publishReview(
          captureId,
          extractionId,
          null,
          reviewForm([planA, planB]),
        ),
      ).resolves.toEqual({ error });
      expect(markCourseEditionSuperseded).not.toHaveBeenCalled();
    },
  );
});

describe("saveReviewNote", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getActor).mockResolvedValue(reviewer);
  });

  function noteForm(decision: string, notes = "Nota ficticia") {
    const form = new FormData();
    form.set("newId", planA);
    form.set("decision", decision);
    form.set("notes", notes);
    return form;
  }

  it.each(
    ["in_review", "rejected"].flatMap((decision) =>
      deniedActors.map(([actor, error]) => ({ decision, actor, error })),
    ),
  )(
    "checks central authorization before saving $decision (%#)",
    async ({ decision, actor, error }) => {
      vi.mocked(getActor).mockResolvedValue(actor);
      await expect(
        saveReviewNote(captureId, extractionId, null, noteForm(decision)),
      ).rejects.toThrow(error);
      expect(recordCaptureReview).not.toHaveBeenCalled();
    },
  );

  it.each(["in_review", "rejected"])(
    "records %s once with the extraction that was read",
    async (decision) => {
      await expect(
        saveReviewNote(captureId, extractionId, null, noteForm(decision)),
      ).rejects.toThrow(
        `redirect:/equipo/revision?captura=${captureId}&resultado=${decision}`,
      );
      expect(revalidatePath).toHaveBeenCalledWith("/equipo/revision");
      expect(recordCaptureReview).toHaveBeenCalledExactlyOnceWith({
        captureId,
        decision,
        notes: "Nota ficticia",
        decidedBy: reviewer.userId,
        expectedExtractionId: extractionId,
        newId: planA,
      });
    },
  );

  it.each(["published", "pending", ""])(
    "never records the decision %j",
    async (decision) => {
      await expect(
        saveReviewNote(captureId, extractionId, null, noteForm(decision)),
      ).resolves.toEqual({ error: "invalid" });
      expect(recordCaptureReview).not.toHaveBeenCalled();
    },
  );

  it("asks to reload when the form carries no identifier for the note", async () => {
    const form = noteForm("in_review");
    form.delete("newId");
    await expect(
      saveReviewNote(captureId, extractionId, null, form),
    ).resolves.toEqual({ error: "stale" });
    expect(recordCaptureReview).not.toHaveBeenCalled();
  });

  it.each(["   ", "x".repeat(2001)])(
    "explains an empty or too long note on its own (%#)",
    async (notes) => {
      await expect(
        saveReviewNote(
          captureId,
          extractionId,
          null,
          noteForm("in_review", notes),
        ),
      ).resolves.toEqual({ error: "note" });
      expect(recordCaptureReview).not.toHaveBeenCalled();
    },
  );
});
