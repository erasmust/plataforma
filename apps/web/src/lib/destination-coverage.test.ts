import {
  type DestinationCoverageContext,
  DestinationCoverageMismatch,
  type DestinationCoverageScope,
  listDestinationCoverage,
} from "@ea/catalog";
import { type ActiveMembership, type Actor, getActor } from "@ea/identity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadDestinationCoverage } from "./destination-coverage.ts";

vi.mock("@ea/catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ea/catalog")>()),
  listDestinationCoverage: vi.fn(),
}));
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
      sourceQuote: "Piloto de movilidad ficticio con revisión.",
    },
  ],
} satisfies DestinationCoverageContext;

const inventories = { version: 1, scopes };
const registry = { version: 1, pilots: context.pilots };
const encoder = new TextEncoder();
const registryBytes = encoder.encode(JSON.stringify(registry));

async function* chunks(...parts: Uint8Array[]) {
  yield* parts;
}

function openDocument(value: unknown) {
  return vi.fn(
    async (): Promise<AsyncIterable<Uint8Array> | null> =>
      chunks(encoder.encode(JSON.stringify(value))),
  );
}

function documents() {
  return {
    openInventories: openDocument(inventories),
    openRegistry: openDocument(registry),
  };
}

describe("loadDestinationCoverage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-20T01:00:00+02:00"));
    vi.mocked(getActor).mockResolvedValue(teamMember);
    vi.mocked(listDestinationCoverage).mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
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
      role: "team member with a revoked membership",
      actor: {
        ...teamMember,
        memberships: [{ ...membership, revokedAt: new Date(0) }],
      },
      error: "forbidden",
    },
    {
      role: "team member scoped to an institution",
      actor: {
        ...teamMember,
        memberships: [
          {
            ...membership,
            scopeType: "institution",
            scopeId: scopes[0].institutionId,
          },
        ],
      },
      error: "forbidden",
    },
    {
      role: "team member without a second factor",
      actor: { ...teamMember, mfaEnabled: false },
      error: "redirect:/cuenta/seguridad?motivo=equipo",
    },
  ] satisfies { role: string; actor: Actor; error: string }[])(
    "denies a $role before opening either document",
    async ({ actor, error }) => {
      vi.mocked(getActor).mockResolvedValue(actor);

      const readers = documents();
      await expect(loadDestinationCoverage(readers)).rejects.toThrow(error);
      expect(readers.openInventories).not.toHaveBeenCalled();
      expect(readers.openRegistry).not.toHaveBeenCalled();
      expect(listDestinationCoverage).not.toHaveBeenCalled();
    },
  );

  it("waits for authorization, reads split UTF-8 and fixes the UTC day on the server", async () => {
    let resolveActor!: (actor: Actor) => void;
    const pending = new Promise<Actor>((resolve) => {
      resolveActor = resolve;
    });
    vi.mocked(getActor).mockReturnValue(pending);
    const readers = documents();
    const { guides, inventory: _inventory, ...scope } = scopes[0];
    const coverage = [
      {
        ...scope,
        asOf: context.asOf,
        denominator: null,
        complete: false,
        totals: {
          active: 0,
          captured: 0,
          extracted: 0,
          reviewed: 0,
          published: 0,
        },
        rows: [
          {
            code: guides[0].code,
            active: false,
            captured: false,
            extracted: false,
            reviewed: false,
            published: false,
            editionId: null,
            applicability: "unverified" as const,
            lastAttempt: null,
            changes: [],
          },
        ],
      },
    ];
    vi.mocked(listDestinationCoverage).mockResolvedValue(coverage);
    const split = registryBytes.indexOf(0xc3) + 1;
    readers.openRegistry.mockResolvedValue(
      chunks(registryBytes.subarray(0, split), registryBytes.subarray(split)),
    );

    const result = loadDestinationCoverage(readers);
    await vi.waitFor(() => expect(getActor).toHaveBeenCalledOnce());
    expect(readers.openInventories).not.toHaveBeenCalled();
    expect(readers.openRegistry).not.toHaveBeenCalled();
    expect(listDestinationCoverage).not.toHaveBeenCalled();
    resolveActor(teamMember);

    await expect(result).resolves.toEqual({ status: "ready", coverage });
    expect(listDestinationCoverage).toHaveBeenCalledExactlyOnceWith(
      scopes,
      context,
    );
  });

  it("distinguishes an explicitly empty inventory from missing input", async () => {
    const readers = {
      openInventories: openDocument({ version: 1, scopes: [] }),
      openRegistry: openDocument({ version: 1, pilots: [] }),
    };
    await expect(loadDestinationCoverage(readers)).resolves.toEqual({
      status: "ready",
      coverage: [],
    });
    expect(listDestinationCoverage).toHaveBeenCalledExactlyOnceWith([], {
      asOf: context.asOf,
      pilots: [],
    });
  });

  it.each(["openInventories", "openRegistry"] as const)(
    "reports missing when %s returns null",
    async (key) => {
      const readers = documents();
      readers[key].mockResolvedValue(null);
      await expect(loadDestinationCoverage(readers)).resolves.toEqual({
        status: "missing",
      });
      expect(listDestinationCoverage).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["no bytes", ""],
    ["invalid JSON", '{"private":'],
    ["JSON null", "null"],
    ["unsupported version", JSON.stringify({ ...inventories, version: 2 })],
    [
      "self-authorized pilots",
      JSON.stringify({ ...inventories, pilots: registry.pilots }),
    ],
  ])("rejects inventories with %s", async (_, raw) => {
    const readers = documents();
    readers.openInventories.mockResolvedValue(chunks(encoder.encode(raw)));
    await expect(loadDestinationCoverage(readers)).resolves.toEqual({
      status: "invalid",
    });
    expect(listDestinationCoverage).not.toHaveBeenCalled();
  });

  it("rejects malformed UTF-8 even inside an otherwise valid quote", async () => {
    const readers = documents();
    const bytes = registryBytes.slice();
    bytes[bytes.indexOf(0xc3)] = 0xff;
    readers.openRegistry.mockResolvedValue(chunks(bytes));
    await expect(loadDestinationCoverage(readers)).resolves.toEqual({
      status: "invalid",
    });
    expect(listDestinationCoverage).not.toHaveBeenCalled();
  });

  it("rejects a registry that supplies a date or does not admit the scope", async () => {
    for (const candidate of [
      { ...registry, asOf: context.asOf },
      { version: 1, pilots: [] },
    ]) {
      const readers = { ...documents(), openRegistry: openDocument(candidate) };
      await expect(loadDestinationCoverage(readers)).resolves.toEqual({
        status: "invalid",
      });
    }
    expect(listDestinationCoverage).not.toHaveBeenCalled();
  });

  it("accepts exactly 4 MiB and stops the stream on the first excess byte", async () => {
    const readers = documents();
    const padding = new Uint8Array(
      4 * 1024 * 1024 - registryBytes.byteLength,
    ).fill(32);
    readers.openRegistry.mockResolvedValueOnce(chunks(registryBytes, padding));
    await expect(loadDestinationCoverage(readers)).resolves.toEqual({
      status: "ready",
      coverage: [],
    });

    async function* oversized() {
      yield registryBytes;
      yield padding;
      yield Uint8Array.of(32);
      throw new Error("read past the limit");
    }
    readers.openRegistry.mockResolvedValueOnce(oversized());
    await expect(loadDestinationCoverage(readers)).resolves.toEqual({
      status: "invalid",
    });
    expect(listDestinationCoverage).toHaveBeenCalledOnce();
  });

  it("contains failures while opening or streaming private documents", async () => {
    const readers = documents();
    const failure = new Error("private document location");
    readers.openInventories.mockRejectedValueOnce(failure);
    await expect(loadDestinationCoverage(readers)).resolves.toEqual({
      status: "unavailable",
    });
    expect(readers.openRegistry).not.toHaveBeenCalled();

    async function* interrupted() {
      yield registryBytes;
      throw failure;
    }
    readers.openRegistry.mockResolvedValueOnce(interrupted());
    await expect(loadDestinationCoverage(readers)).resolves.toEqual({
      status: "unavailable",
    });
    expect(listDestinationCoverage).not.toHaveBeenCalled();
  });

  it.each([
    "destination_scope_mismatch",
    "destination_pilot_mismatch",
  ] as const)(
    "treats a catalog contract mismatch as invalid without exposing details (%s)",
    async (reason) => {
      vi.mocked(listDestinationCoverage).mockRejectedValueOnce(
        new DestinationCoverageMismatch(reason),
      );
      await expect(loadDestinationCoverage(documents())).resolves.toEqual({
        status: "invalid",
      });
      vi.mocked(listDestinationCoverage).mockRejectedValueOnce(
        new Error(reason),
      );
      await expect(loadDestinationCoverage(documents())).resolves.toEqual({
        status: "unavailable",
      });
    },
  );

  it("contains query failures without exposing the underlying error", async () => {
    vi.mocked(listDestinationCoverage).mockRejectedValue(
      new Error("private query details"),
    );
    await expect(loadDestinationCoverage(documents())).resolves.toEqual({
      status: "unavailable",
    });
    expect(listDestinationCoverage).toHaveBeenCalledOnce();
  });
});
