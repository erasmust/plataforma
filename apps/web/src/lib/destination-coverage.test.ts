import {
  type DestinationCoverageContext,
  type DestinationCoverageScope,
  listDestinationCoverage,
} from "@ea/catalog";
import { type ActiveMembership, type Actor, getActor } from "@ea/identity";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadDestinationCoverage } from "./destination-coverage.ts";

vi.mock("@ea/catalog", () => ({ listDestinationCoverage: vi.fn() }));
vi.mock("@ea/identity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ea/identity")>()),
  getActor: vi.fn(),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  forbidden: () => {
    throw new Error("forbidden");
  },
}));

const membership: ActiveMembership = {
  role: "team",
  scopeType: "global",
  scopeId: null,
  validFrom: new Date(0),
  validUntil: null,
  revokedAt: null,
};
const teamMember = {
  kind: "user",
  userId: "synthetic-team-member",
  mfaEnabled: true,
  memberships: [membership],
} satisfies Actor;

const scopes = [
  {
    institutionId: "20c5aeb0-bb67-4c94-b3ad-8c82ced87606",
    destinationCentreId: null,
    offerId: null,
    academicYear: "2026-27",
    period: "desconocido",
    connectorId: "lodz-sylabus-html",
    inventory: null,
    guides: [{ code: "TEST", url: null }],
  },
] as const satisfies readonly DestinationCoverageScope[];

const context = {
  asOf: "2026-12-19",
  pilots: [
    {
      packageId: "I1-10",
      institutionId: scopes[0].institutionId,
      destinationCentreId: scopes[0].destinationCentreId,
      connectorId: scopes[0].connectorId,
      originInstitutionId: "20c5aeb0-bb67-4c94-b3ad-8c82ced87607",
      degreeId: "20c5aeb0-bb67-4c94-b3ad-8c82ced87608",
      sourceUrl: "https://example.test/pilotos",
      sourceQuote: "Piloto de movilidad ficticio.",
    },
  ],
} satisfies DestinationCoverageContext;

describe("loadDestinationCoverage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it.each([
    {
      role: "visitor",
      actor: { kind: "visitor" },
      error: "redirect:/entrar?siguiente=%2Fequipo%2Fcobertura",
    },
    {
      role: "student",
      actor: {
        ...teamMember,
        userId: "synthetic-student",
        memberships: [{ ...membership, role: "student" }],
      },
      error: "forbidden",
    },
    {
      role: "team member without a second factor",
      actor: { ...teamMember, mfaEnabled: false },
      error: "redirect:/cuenta/seguridad?motivo=equipo",
    },
  ] satisfies { role: string; actor: Actor; error: string }[])(
    "denies a $role before querying coverage",
    async ({ actor, error }) => {
      vi.mocked(getActor).mockResolvedValue(actor);

      await expect(loadDestinationCoverage(scopes, context)).rejects.toThrow(
        error,
      );
      expect(listDestinationCoverage).not.toHaveBeenCalled();
    },
  );

  it("queries coverage only after a team member has been authorized", async () => {
    let resolveActor!: (actor: Actor) => void;
    const pending = new Promise<Actor>((resolve) => {
      resolveActor = resolve;
    });
    vi.mocked(getActor).mockReturnValue(pending);
    vi.mocked(listDestinationCoverage).mockResolvedValue([]);

    const result = loadDestinationCoverage(scopes, context);
    expect(listDestinationCoverage).not.toHaveBeenCalled();
    resolveActor(teamMember);

    await expect(result).resolves.toEqual([]);
    expect(listDestinationCoverage).toHaveBeenCalledExactlyOnceWith(
      scopes,
      context,
    );
  });
});
