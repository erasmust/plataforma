import { execFile } from "node:child_process";
import { constants } from "node:fs";
import {
  access,
  chmod,
  link,
  mkdir,
  mkdtemp,
  open,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { promisify } from "node:util";
import {
  type DestinationCoverageContext,
  type DestinationCoverageScope,
  listDestinationCoverage,
} from "@ea/catalog";
import { type ActiveMembership, type Actor, getActor } from "@ea/identity";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { loadDestinationCoverageFromFolder } from "./destination-coverage-folder.ts";

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, open: vi.fn(fs.open) };
});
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

const execFileAsync = promisify(execFile);
const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;
const isLinux = process.platform === "linux";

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

const guide = { code: "SYN-101", url: null };
const scope = {
  institutionId: "20c5aeb0-bb67-4c94-b3ad-8c82ced87606",
  destinationCentreId: null,
  offerId: null,
  academicYear: "2026-27",
  period: "desconocido",
  connectorId: "lodz-sylabus-html",
  inventory: null,
  guides: [guide],
} satisfies DestinationCoverageScope;
const scopes = [scope];

const context = {
  asOf: "2026-12-19",
  pilots: [
    {
      packageId: "I1-10",
      institutionId: scope.institutionId,
      destinationCentreId: scope.destinationCentreId,
      connectorId: scope.connectorId,
      originInstitutionId: "20c5aeb0-bb67-4c94-b3ad-8c82ced87607",
      degreeId: "20c5aeb0-bb67-4c94-b3ad-8c82ced87608",
      sourceUrl: "https://example.test/pilotos",
      sourceQuote: "Piloto de movilidad ficticio con revisión.",
    },
  ],
} satisfies DestinationCoverageContext;

const documents = {
  "inventories.json": JSON.stringify({ version: 1, scopes }),
  "registry.json": JSON.stringify({ version: 1, pilots: context.pilots }),
};
type DocumentName = keyof typeof documents;
type FixtureDocuments = Partial<
  Record<DocumentName, string | Uint8Array | null>
>;
const documentNames: DocumentName[] = ["inventories.json", "registry.json"];

async function createTempRoot(sentinel = "folder") {
  const base = await realpath(tmpdir());
  const root = await mkdtemp(join(base, `ea-coverage-${sentinel}-`));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function writeFixtureFolder(
  dir: string,
  overrides: FixtureDocuments = {},
) {
  await mkdir(dir, { recursive: true });
  const fixtures = { ...documents, ...overrides };
  for (const name of documentNames) {
    const content = fixtures[name];
    if (content !== null) await writeFile(join(dir, name), content);
  }
  return dir;
}

function paddedDocument(name: DocumentName, size: number) {
  const base = Buffer.from(documents[name]);
  const result = Buffer.alloc(size, 0x20);
  base.copy(result);
  return result;
}

function expectSanitizedFailure(
  result: Awaited<ReturnType<typeof loadDestinationCoverageFromFolder>>,
  status: "missing" | "invalid" | "unavailable",
  forbiddenTokens: string[],
) {
  expect(result).toStrictEqual({ status });
  expect(Object.keys(result)).toEqual(["status"]);
  const serialized = JSON.stringify(result);
  for (const token of forbiddenTokens) {
    expect(serialized).not.toContain(token);
  }
}

async function expectReaderFailure(
  dir: string,
  status: "missing" | "invalid" | "unavailable",
  forbiddenTokens: string[],
) {
  const result = await loadDestinationCoverageFromFolder(dir);
  expectSanitizedFailure(result, status, forbiddenTokens);
  expect(listDestinationCoverage).not.toHaveBeenCalled();
}

async function canAccess(path: string, mode: number) {
  try {
    await access(path, mode);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EACCES") {
      return false;
    }
    throw error;
  }
}

function mockPermissionError(entry: string, lockedPath: string) {
  const realOpen = vi.mocked(open).getMockImplementation();
  if (realOpen === undefined) throw new Error("Missing open implementation");

  const denied = vi.fn(() => {
    throw Object.assign(new Error(`EACCES: ${lockedPath}`), { code: "EACCES" });
  });
  vi.mocked(open).mockImplementation(async (path, flags, mode) => {
    const isLockedOpen = entry
      ? flags === constants.O_RDONLY
      : basename(String(path)) === "inventories.json";
    if (isLockedOpen) denied();
    return realOpen(path, flags, mode);
  });
  return denied;
}

describe("loadDestinationCoverageFromFolder", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-20T01:00:00+02:00"));
    vi.mocked(getActor).mockResolvedValue(teamMember);
    vi.mocked(listDestinationCoverage).mockResolvedValue([]);
  });

  afterEach(() => vi.useRealTimers());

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
            scopeId: scope.institutionId,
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
    "denies a $role before validating or opening the folder",
    async ({ actor, error }) => {
      vi.mocked(getActor).mockResolvedValue(actor);
      const root = await createTempRoot();
      const validDir = await writeFixtureFolder(join(root, "valid"));

      for (const dir of [
        "relative/coverage-folder",
        join(root, "missing"),
        validDir,
      ]) {
        await expect(loadDestinationCoverageFromFolder(dir)).rejects.toThrow(
          error,
        );
      }
      expect(open).not.toHaveBeenCalled();
      expect(listDestinationCoverage).not.toHaveBeenCalled();
    },
  );

  it.skipIf(isLinux)(
    "returns unavailable for a valid folder outside Linux",
    async () => {
      const root = await createTempRoot("platform-sentinel");
      await writeFixtureFolder(root);
      await expectReaderFailure(root, "unavailable", [
        root,
        "platform-sentinel",
      ]);
      expect(open).not.toHaveBeenCalled();
    },
  );

  describe.skipIf(!isLinux)("Linux folder reader", () => {
    it("keeps the original folder when its name is replaced between documents", async () => {
      const root = await createTempRoot();
      const dir = await writeFixtureFolder(join(root, "current"));
      const realOpen = vi.mocked(open).getMockImplementation();
      if (!realOpen) throw new Error("Missing open implementation");
      let replaced = false;
      vi.mocked(open).mockImplementation(async (path, flags, mode) => {
        if (basename(String(path)) === "registry.json") {
          await rename(dir, join(root, "original"));
          await writeFixtureFolder(dir, { "registry.json": "invalid" });
          replaced = true;
        }
        return realOpen(path, flags, mode);
      });

      expect(await loadDestinationCoverageFromFolder(dir)).toEqual({
        status: "ready",
        coverage: [],
      });
      expect(replaced).toBe(true);
      expect(listDestinationCoverage).toHaveBeenCalledExactlyOnceWith(
        scopes,
        context,
      );
    });

    it("waits for authorization before touching the filesystem", async () => {
      const root = await createTempRoot();
      const dir = join(root, "created-after-auth");
      vi.mocked(getActor).mockImplementationOnce(async () => {
        await writeFixtureFolder(dir);
        expect(open).not.toHaveBeenCalled();
        return teamMember;
      });

      await expect(loadDestinationCoverageFromFolder(dir)).resolves.toEqual({
        status: "ready",
        coverage: [],
      });
      expect(getActor).toHaveBeenCalledOnce();
      expect(listDestinationCoverage).toHaveBeenCalledExactlyOnceWith(
        scopes,
        context,
      );
    });

    it("reads only the two required documents and returns the queried coverage", async () => {
      const dir = await writeFixtureFolder(await createTempRoot());
      await writeFile(join(dir, "unrelated.json"), "{invalid json");

      const { guides: _guides, inventory: _inventory, ...summary } = scope;
      const coverage: Awaited<ReturnType<typeof listDestinationCoverage>> = [
        {
          ...summary,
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
              code: guide.code,
              active: false,
              captured: false,
              extracted: false,
              reviewed: false,
              published: false,
              editionId: null,
              applicability: "unverified",
              lastAttempt: null,
              changes: [],
            },
          ],
        },
      ];
      vi.mocked(listDestinationCoverage).mockResolvedValue(coverage);

      await expect(loadDestinationCoverageFromFolder(dir)).resolves.toEqual({
        status: "ready",
        coverage,
      });
      expect(listDestinationCoverage).toHaveBeenCalledExactlyOnceWith(
        scopes,
        context,
      );
    });

    it("accepts explicitly empty documents", async () => {
      const dir = await writeFixtureFolder(await createTempRoot(), {
        "inventories.json": JSON.stringify({ version: 1, scopes: [] }),
        "registry.json": JSON.stringify({ version: 1, pilots: [] }),
      });

      await expect(loadDestinationCoverageFromFolder(dir)).resolves.toEqual({
        status: "ready",
        coverage: [],
      });
      expect(listDestinationCoverage).toHaveBeenCalledExactlyOnceWith([], {
        asOf: context.asOf,
        pilots: [],
      });
    });

    it.each([
      { name: "absent folder", fixtures: null },
      { name: "absent inventories", fixtures: { "inventories.json": null } },
      { name: "absent registry", fixtures: { "registry.json": null } },
      {
        name: "empty folder",
        fixtures: { "inventories.json": null, "registry.json": null },
      },
    ])("returns missing for an $name", async ({ fixtures }) => {
      const root = await createTempRoot("missing-sentinel");
      const dir = join(root, "coverage");
      if (fixtures) await writeFixtureFolder(dir, fixtures);
      await expectReaderFailure(dir, "missing", [
        root,
        dir,
        "missing-sentinel",
        "ENOENT",
      ]);
    });

    const badUtf8 = Buffer.from(documents["registry.json"]);
    badUtf8[badUtf8.indexOf(0xc3)] = 0xff;

    it.each([
      { name: "empty inventories", fixtures: { "inventories.json": "" } },
      {
        name: "malformed JSON",
        fixtures: { "inventories.json": '{"private-secret-marker":' },
      },
      {
        name: "unsupported version",
        fixtures: {
          "inventories.json": JSON.stringify({ version: 2, scopes }),
        },
      },
      { name: "invalid UTF-8", fixtures: { "registry.json": badUtf8 } },
      {
        name: "registry containing a date",
        fixtures: {
          "registry.json": JSON.stringify({ version: 1, ...context }),
        },
      },
      {
        name: "unmatched pilot",
        fixtures: {
          "registry.json": JSON.stringify({ version: 1, pilots: [] }),
        },
      },
    ])("returns invalid for $name", async ({ fixtures }) => {
      const root = await createTempRoot();
      const dir = await writeFixtureFolder(join(root, "invalid"), fixtures);
      await expectReaderFailure(dir, "invalid", [
        root,
        dir,
        "private-secret-marker",
      ]);
    });

    it("accepts a registry of exactly 4 MiB", async () => {
      const dir = await writeFixtureFolder(await createTempRoot(), {
        "registry.json": paddedDocument("registry.json", MAX_DOCUMENT_BYTES),
      });
      await expect(loadDestinationCoverageFromFolder(dir)).resolves.toEqual({
        status: "ready",
        coverage: [],
      });
      expect(listDestinationCoverage).toHaveBeenCalledExactlyOnceWith(
        scopes,
        context,
      );
    });

    describe.each(documentNames)("%s", (document) => {
      it("rejects a document above 4 MiB", async () => {
        const root = await createTempRoot();
        const dir = await writeFixtureFolder(join(root, "oversized"), {
          [document]: paddedDocument(document, MAX_DOCUMENT_BYTES + 1),
        });
        await expectReaderFailure(dir, "invalid", [root, "oversized"]);
      });

      it.each(["existing", "missing"])(
        "rejects a symlink to a %s target",
        async (target) => {
          const root = await createTempRoot("symlink-sentinel");
          const targetDir = join(root, "target");
          if (target === "existing") await writeFixtureFolder(targetDir);
          const dir = await writeFixtureFolder(join(root, "coverage"), {
            [document]: null,
          });
          await symlink(join(targetDir, document), join(dir, document));
          await expectReaderFailure(dir, "unavailable", [
            root,
            dir,
            "symlink-sentinel",
            "ELOOP",
          ]);
        },
      );

      it("rejects a hard link", async () => {
        const root = await createTempRoot("hardlink-sentinel");
        const dir = await writeFixtureFolder(join(root, "coverage"));
        await link(join(dir, document), join(root, document));
        await expectReaderFailure(dir, "unavailable", [
          root,
          dir,
          "hardlink-sentinel",
        ]);
      });

      it.each([
        { kind: "directory", create: (path: string) => mkdir(path) },
        {
          kind: "FIFO",
          create: (path: string) => execFileAsync("mkfifo", [path]),
        },
      ])("rejects a $kind in place of a document", async ({ create }) => {
        const root = await createTempRoot("special-sentinel");
        const dir = await writeFixtureFolder(join(root, "coverage"), {
          [document]: null,
        });
        await create(join(dir, document));
        await expectReaderFailure(dir, "unavailable", [
          root,
          dir,
          "special-sentinel",
          "ENOTDIR",
        ]);
      });
    });

    it.each([
      { kind: "folder", nested: "" },
      { kind: "ancestor", nested: "nested" },
    ])("rejects a symlinked $kind", async ({ nested }) => {
      const root = await createTempRoot("symlink-sentinel");
      const target = join(root, "target");
      await writeFixtureFolder(join(target, nested));
      const alias = join(root, "symlink");
      await symlink(target, alias);
      const dir = join(alias, nested);
      await expectReaderFailure(dir, "unavailable", [
        root,
        dir,
        "symlink-sentinel",
        "ELOOP",
      ]);
    });

    it("rejects a regular file as the folder", async () => {
      const root = await createTempRoot("special-sentinel");
      const path = join(root, "not-a-directory.json");
      await writeFile(path, documents["inventories.json"]);
      await expectReaderFailure(path, "unavailable", [
        root,
        path,
        "special-sentinel",
        "ENOTDIR",
      ]);
    });

    it("rejects relative paths, parent traversal, and malformed paths", async () => {
      const root = await createTempRoot("relative-sentinel");
      const dir = await writeFixtureFolder(join(root, "valid"));
      const paths = [
        "",
        ".",
        "/",
        "///",
        "/./.",
        "coverage-folder",
        relative(process.cwd(), dir),
        `${dir}/../${basename(dir)}`,
        `${dir}\0`,
      ];

      for (const path of paths) {
        await expectReaderFailure(path, "unavailable", [
          root,
          dir,
          "relative-sentinel",
        ]);
      }
    });

    it.each([
      { kind: "document", mode: constants.R_OK, entry: "inventories.json" },
      { kind: "folder", mode: constants.X_OK, entry: "" },
    ])(
      "sanitizes an I/O permission error for a $kind",
      async ({ mode, entry }) => {
        const root = await createTempRoot("io-sentinel");
        const dir = await writeFixtureFolder(join(root, "coverage"));
        const lockedPath = join(dir, entry);
        await chmod(lockedPath, 0o000);

        try {
          const expected = [root, lockedPath, "io-sentinel", "EACCES"];
          if (await canAccess(lockedPath, mode)) {
            // A privileged process can bypass mode 000. Fail at the same open.
            const denied = mockPermissionError(entry, lockedPath);
            await expectReaderFailure(dir, "unavailable", expected);
            expect(denied).toHaveBeenCalledOnce();
          } else {
            await expectReaderFailure(dir, "unavailable", expected);
          }
        } finally {
          await chmod(lockedPath, 0o700);
        }
      },
    );

    it("sanitizes catalog query failures", async () => {
      const root = await createTempRoot("io-sentinel");
      const dir = await writeFixtureFolder(join(root, "query-error"));
      vi.mocked(listDestinationCoverage).mockRejectedValueOnce(
        new Error("private query details /srv/hidden/inventories.json"),
      );
      const result = await loadDestinationCoverageFromFolder(dir);
      expectSanitizedFailure(result, "unavailable", [
        root,
        dir,
        "private query details",
        "/srv/hidden",
      ]);
      expect(listDestinationCoverage).toHaveBeenCalledOnce();
    });
  });
});
