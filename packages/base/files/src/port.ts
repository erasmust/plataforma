import { createHash } from "node:crypto";

/** Logical storage spaces inside the container (I1-05 / I1-16). */
export type FileSpace = "captures" | "exports";

/**
 * A file's key is the SHA-256 of its bytes in lowercase hex, optionally
 * prefixed with its logical space (e.g. `captures/<sha256>`).
 */
export type FileKey = string;

export type PutFileOptions = {
  space?: FileSpace;
  /** Stops an upload over the network, for callers that cannot wait. */
  signal?: AbortSignal;
};

/**
 * Content-addressed, write-once storage. The same bytes always get the same
 * key (within a space), so storing them twice keeps one copy, and a stored
 * file never changes.
 */
export interface FileStore {
  /** Stores the bytes (once) and returns their key. */
  put(bytes: Uint8Array, options?: PutFileOptions): Promise<FileKey>;
  /** Returns the bytes; throws FileNotFoundError or FileIntegrityError. */
  get(key: FileKey): Promise<Uint8Array>;
  exists(key: FileKey): Promise<boolean>;
}

export interface CaptureFileStore extends FileStore {
  /** Deletes a captures/ key. Returns false if the original was already absent. */
  delete(key: FileKey): Promise<boolean>;
  /** Local adapter only. The caller must lock each key and check its references. */
  pruneInterruptedWrites?(
    cutoff: Date,
    reconcile: (
      key: FileKey,
      temporary: boolean,
      removeIfStillExpired: () => Promise<void>,
    ) => Promise<void>,
  ): Promise<void>;
}

/** Captured course guides are a few MB at most; this stops runaway input. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

const KEY = /^(?:(captures|exports)\/)?([0-9a-f]{64})$/;

export class InvalidFileKeyError extends Error {
  override name = "InvalidFileKeyError";
}
export class FileNotFoundError extends Error {
  override name = "FileNotFoundError";
}
export class FileIntegrityError extends Error {
  override name = "FileIntegrityError";
}
export class FileTooLargeError extends Error {
  override name = "FileTooLargeError";
}

const ALLOWED_SPACES = new Set<FileSpace>(["captures", "exports"]);

export function fileKeyOf(bytes: Uint8Array, space?: FileSpace): FileKey {
  if (space !== undefined && !ALLOWED_SPACES.has(space)) {
    throw new InvalidFileKeyError("invalid file space");
  }
  const hash = createHash("sha256").update(bytes).digest("hex");
  return space ? `${space}/${hash}` : hash;
}

/** Rejects anything but a valid key (optionally prefixed with an allowed space). */
export function assertFileKey(key: string): asserts key is FileKey {
  if (!KEY.test(key)) throw new InvalidFileKeyError("invalid file key");
}

/** Splits a validated key into its optional storage space and SHA-256 hash. */
export function parseFileKey(key: string): {
  space: FileSpace | null;
  sha256: string;
} {
  const match = KEY.exec(key);
  if (!match?.[2]) throw new InvalidFileKeyError("invalid file key");
  return {
    space: (match[1] as FileSpace | undefined) ?? null,
    sha256: match[2],
  };
}

export function assertCaptureKey(key: FileKey): void {
  if (parseFileKey(key).space !== "captures") {
    throw new InvalidFileKeyError("only captures can be deleted");
  }
}

export function assertExportKey(key: FileKey): void {
  if (parseFileKey(key).space !== "exports") {
    throw new InvalidFileKeyError("expected an exports file key");
  }
}

export function assertSize(bytes: Uint8Array): void {
  if (bytes.byteLength > MAX_FILE_BYTES) {
    throw new FileTooLargeError("file is larger than the allowed maximum");
  }
}

/** Checks that what came back is exactly what was stored under the key. */
export function verify(key: FileKey, bytes: Uint8Array): Uint8Array {
  const { sha256 } = parseFileKey(key);
  if (fileKeyOf(bytes) !== sha256) {
    throw new FileIntegrityError("stored file does not match its key");
  }
  return bytes;
}
