import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  unlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { azureContainer, azureFileStore, type BlobContainer } from "./azure.ts";
import { createFileStore } from "./index.ts";
import { localFileStore } from "./local.ts";
import {
  assertExportKey,
  type CaptureFileStore,
  FileIntegrityError,
  FileNotFoundError,
  FileTooLargeError,
  fileKeyOf,
  InvalidFileKeyError,
  MAX_FILE_BYTES,
} from "./port.ts";

const bytes = (text: string) => new TextEncoder().encode(text);
// SHA-256 of "hello" (a published test vector).
const HELLO_KEY =
  "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, lstat: vi.fn(actual.lstat) };
});

/** In-memory stand-in for a blob container. */
function fakeContainer(): BlobContainer & { blobs: Map<string, Uint8Array> } {
  const blobs = new Map<string, Uint8Array>();
  return {
    blobs,
    async uploadIfAbsent(name, data) {
      if (!blobs.has(name)) blobs.set(name, new Uint8Array(data));
    },
    async download(name) {
      return blobs.get(name) ?? null;
    },
    async exists(name) {
      return blobs.has(name);
    },
    async deleteBlob(name) {
      return blobs.delete(name);
    },
  };
}

/** Behaviour every adapter must share. */
function sharedContract(name: string, make: () => CaptureFileStore) {
  describe(`${name}: shared contract`, () => {
    it("returns the SHA-256 of the bytes as the key", async () => {
      expect(await make().put(bytes("hello"))).toBe(HELLO_KEY);
    });

    it("gives back exactly what was stored", async () => {
      const store = make();
      const key = await store.put(bytes("guía docente"));
      expect(new TextDecoder().decode(await store.get(key))).toBe(
        "guía docente",
      );
      expect(await store.exists(key)).toBe(true);
    });

    it("stores the same bytes once and keeps the same key", async () => {
      const store = make();
      const first = await store.put(bytes("same"));
      const second = await store.put(bytes("same"));
      expect(second).toBe(first);
    });

    it("reports missing files", async () => {
      const store = make();
      const missing = fileKeyOf(bytes("never stored"));
      expect(await store.exists(missing)).toBe(false);
      await expect(store.get(missing)).rejects.toThrow(FileNotFoundError);
    });

    it.each([
      ["a path", "../../etc/passwd"],
      ["uppercase hex", HELLO_KEY.toUpperCase()],
      ["a short key", "abc"],
      ["an unknown space prefix", `other/${HELLO_KEY}`],
      ["a nested traversal prefix", `../captures/${HELLO_KEY}`],
    ])("rejects %s as a key", async (_label, key) => {
      const store = make();
      await expect(store.get(key)).rejects.toThrow(InvalidFileKeyError);
      await expect(store.exists(key)).rejects.toThrow(InvalidFileKeyError);
    });

    it("separates captures/ and exports/ spaces while keeping content addressing", async () => {
      const store = make();
      const captureKey = await store.put(bytes("hello"), { space: "captures" });
      const exportKey = await store.put(bytes("hello"), { space: "exports" });
      expect(captureKey).toBe(`captures/${HELLO_KEY}`);
      expect(exportKey).toBe(`exports/${HELLO_KEY}`);
      expect(await store.exists(captureKey)).toBe(true);
      expect(await store.exists(exportKey)).toBe(true);
      expect(await store.exists(HELLO_KEY)).toBe(false);
      expect(new TextDecoder().decode(await store.get(captureKey))).toBe(
        "hello",
      );
    });

    it("refuses files over the size limit", async () => {
      const huge = new Uint8Array(MAX_FILE_BYTES + 1);
      await expect(make().put(huge)).rejects.toThrow(FileTooLargeError);
    });

    it("deletes only capture keys and reports an already absent original", async () => {
      const store = make();
      const captureKey = await store.put(bytes("hello"), { space: "captures" });
      const exportKey = await store.put(bytes("hello"), { space: "exports" });
      await expect(store.delete(exportKey)).rejects.toThrow(
        InvalidFileKeyError,
      );
      await expect(store.delete(HELLO_KEY)).rejects.toThrow(
        InvalidFileKeyError,
      );
      await expect(store.delete(`captures/../${HELLO_KEY}`)).rejects.toThrow(
        InvalidFileKeyError,
      );
      expect(await store.delete(captureKey)).toBe(true);
      expect(await store.delete(captureKey)).toBe(false);
      expect(await store.exists(captureKey)).toBe(false);
      expect(await store.exists(exportKey)).toBe(true);
    });
  });
}

describe("localFileStore", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ea-files-"));
  });
  afterEach(async () => {
    vi.mocked(lstat).mockReset();
    await rm(dir, { recursive: true, force: true });
  });

  sharedContract("local", () => localFileStore(dir));

  it("lays files out by key prefix and leaves no temporary files", async () => {
    const key = await localFileStore(dir).put(bytes("hello"));
    expect(await readdir(join(dir, key.slice(0, 2), key.slice(2, 4)))).toEqual([
      key,
    ]);
  });

  it("stores exports under a dedicated exports/ directory separate from captures/", async () => {
    const store = localFileStore(dir);
    const key = await store.put(bytes("hello"), { space: "exports" });
    expect(key).toBe(`exports/${HELLO_KEY}`);
    expect(
      await readdir(
        join(dir, "exports", HELLO_KEY.slice(0, 2), HELLO_KEY.slice(2, 4)),
      ),
    ).toEqual([HELLO_KEY]);
    expect(await readdir(dir)).toEqual(["exports"]);
  });

  it("detects a file changed on disk", async () => {
    const store = localFileStore(dir);
    const key = await store.put(bytes("original"));
    await writeFile(join(dir, key.slice(0, 2), key.slice(2, 4), key), "edited");
    await expect(store.get(key)).rejects.toThrow(FileIntegrityError);
  });

  it("propagates a filesystem error when the capture path is a directory", async () => {
    const key = `captures/${HELLO_KEY}`;
    await mkdir(
      join(
        dir,
        "captures",
        HELLO_KEY.slice(0, 2),
        HELLO_KEY.slice(2, 4),
        HELLO_KEY,
      ),
      { recursive: true },
    );
    await expect(localFileStore(dir).delete(key)).rejects.toThrow();
  });

  const cutoff = new Date("2020-01-01T00:00:00Z");
  async function expiredOriginal(store: CaptureFileStore, content: string) {
    const key = await store.put(bytes(content), { space: "captures" });
    const hash = key.slice("captures/".length);
    const path = join(
      dir,
      "captures",
      hash.slice(0, 2),
      hash.slice(2, 4),
      hash,
    );
    const old = new Date("2019-01-01T00:00:00Z");
    await utimes(path, old, old);
    return { key, path };
  }

  it.each(["before", "during"] as const)(
    "continues after an original disappears %s reconciliation",
    async (when) => {
      const store = localFileStore(dir);
      const originals = [
        await expiredOriginal(store, "expired first"),
        await expiredOriginal(store, "expired second"),
      ];
      let disappeared = false;
      if (when === "before") {
        const actual =
          await vi.importActual<typeof import("node:fs/promises")>(
            "node:fs/promises",
          );
        vi.mocked(lstat).mockImplementation(async (path, options) => {
          if (
            !disappeared &&
            originals.some((original) => path === original.path)
          ) {
            disappeared = true;
            await unlink(path);
          }
          return actual.lstat(path, options);
        });
      }
      const reconcile = vi.fn(async (key, _temporary, remove) => {
        if (when === "during" && !disappeared) {
          const original = originals.find((candidate) => candidate.key === key);
          if (!original) throw new Error("unexpected original");
          disappeared = true;
          await unlink(original.path);
        }
        await remove();
      });

      await store.pruneInterruptedWrites?.(cutoff, reconcile);

      expect(disappeared).toBe(true);
      expect(reconcile).toHaveBeenCalledTimes(when === "before" ? 1 : 2);
      for (const { key } of originals)
        expect(await store.exists(key)).toBe(false);
    },
  );

  it("keeps an original whose modification time changes while waiting for reconciliation", async () => {
    const store = localFileStore(dir);
    const { key, path } = await expiredOriginal(
      store,
      "original recovered after discovery",
    );
    const renewed = new Date("2021-01-01T00:00:00Z");

    const reconcile = vi.fn(async (_key, _temporary, remove) => {
      await utimes(path, renewed, renewed);
      await remove();
    });
    await store.pruneInterruptedWrites?.(cutoff, reconcile);

    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(await store.exists(key)).toBe(true);
  });

  it("propagates a filesystem error other than ENOENT while checking an original", async () => {
    const store = localFileStore(dir);
    const { path } = await expiredOriginal(store, "unreadable original");
    const failure = Object.assign(new Error("access denied"), {
      code: "EACCES",
    });
    const actual =
      await vi.importActual<typeof import("node:fs/promises")>(
        "node:fs/promises",
      );
    vi.mocked(lstat).mockImplementation((target, options) =>
      target === path ? Promise.reject(failure) : actual.lstat(target, options),
    );

    await expect(store.pruneInterruptedWrites?.(cutoff, vi.fn())).rejects.toBe(
      failure,
    );
  });

  it("never rewrites a stored file", async () => {
    const store = localFileStore(dir);
    const key = await store.put(bytes("hello"));
    const path = join(dir, key.slice(0, 2), key.slice(2, 4), key);
    await writeFile(path, "tampered");
    // Putting the original again keeps the existing file untouched...
    await store.put(bytes("hello"));
    // ...so the tampering is still detected instead of silently repaired.
    await expect(store.get(key)).rejects.toThrow(FileIntegrityError);
  });
});

describe("azureFileStore", () => {
  it("stops an upload when its signal says so", async () => {
    // Accepts connections and never answers.
    const server = createServer(() => {});
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as { port: number };
    const sockets = new Set<import("node:net").Socket>();
    server.on("connection", (socket) => sockets.add(socket));
    const key = Buffer.from("synthetic").toString("base64");
    const store = azureFileStore(
      azureContainer(
        `DefaultEndpointsProtocol=http;AccountName=synthetic;AccountKey=${key};BlobEndpoint=http://127.0.0.1:${port}/synthetic;`,
        "files",
      ),
    );
    try {
      const uploading = store.put(bytes("hello"), {
        space: "exports",
        signal: AbortSignal.timeout(300),
      });
      await expect(
        Promise.race([
          uploading,
          new Promise((done) => setTimeout(done, 3000, "still waiting")),
        ]),
      ).rejects.toThrow();
      expect(sockets.size).toBe(1);
    } finally {
      for (const socket of sockets) socket.destroy();
      server.close();
    }
  });

  sharedContract("azure", () => azureFileStore(fakeContainer()));

  it("names each blob after its key", async () => {
    const container = fakeContainer();
    const key = await azureFileStore(container).put(bytes("hello"));
    expect([...container.blobs.keys()]).toEqual([key]);
  });

  it("prefixes exported blobs with exports/ outside the captures/ lifecycle prefix", async () => {
    const container = fakeContainer();
    const store = azureFileStore(container);
    const exportKey = await store.put(bytes("hello"), { space: "exports" });
    expect(exportKey).toBe(`exports/${HELLO_KEY}`);
    expect([...container.blobs.keys()]).toEqual([`exports/${HELLO_KEY}`]);
    expect(exportKey.startsWith("captures/")).toBe(false);
  });

  it("detects a blob that does not match its key", async () => {
    const container = fakeContainer();
    container.blobs.set(HELLO_KEY, bytes("not hello"));
    await expect(azureFileStore(container).get(HELLO_KEY)).rejects.toThrow(
      FileIntegrityError,
    );
  });

  it("propagates a blob storage failure", async () => {
    const error = new Error("storage unavailable");
    const store = azureFileStore({
      ...fakeContainer(),
      async deleteBlob() {
        throw error;
      },
    });
    await expect(store.delete(`captures/${HELLO_KEY}`)).rejects.toBe(error);
  });
});

describe("createFileStore", () => {
  it("builds the local adapter", () => {
    expect(() =>
      createFileStore({ FILES_DRIVER: "local", FILES_LOCAL_DIR: ".tmp/x" }),
    ).not.toThrow();
    expect(
      createFileStore({ FILES_DRIVER: "local", FILES_LOCAL_DIR: ".tmp/x" }),
    ).not.toHaveProperty("delete");
  });

  it("requires a directory for the local adapter", () => {
    expect(() => createFileStore({ FILES_DRIVER: "local" })).toThrow(
      /FILES_LOCAL_DIR/,
    );
  });

  it("requires a connection string for the azure adapter", () => {
    expect(() => createFileStore({ FILES_DRIVER: "azure" })).toThrow(
      /AZURE_STORAGE_CONNECTION_STRING/,
    );
  });

  it("allows only azure in production", () => {
    expect(() =>
      createFileStore({
        FILES_DRIVER: "local",
        FILES_LOCAL_DIR: "/tmp/x",
        NODE_ENV: "production",
      }),
    ).toThrow(/only azure is allowed in production/);
  });

  it("rejects an invalid container name", () => {
    expect(() =>
      createFileStore({
        FILES_DRIVER: "azure",
        AZURE_STORAGE_CONNECTION_STRING: "x",
        FILES_CONTAINER: "Bad_Name",
      }),
    ).toThrow();
  });

  it("rejects unknown storage spaces in fileKeyOf", () => {
    expect(() => fileKeyOf(bytes("hello"), "../escape" as never)).toThrow(
      InvalidFileKeyError,
    );
  });

  it("validates export keys strictly with assertExportKey", () => {
    expect(() => assertExportKey(`exports/${HELLO_KEY}`)).not.toThrow();
    for (const invalid of [
      `captures/${HELLO_KEY}`,
      HELLO_KEY,
      `exports/../captures/${HELLO_KEY}`,
      "exports/not-a-hash",
    ]) {
      expect(() => assertExportKey(invalid)).toThrow(InvalidFileKeyError);
    }
  });
});
