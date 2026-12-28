import { BlobServiceClient, type ContainerClient } from "@azure/storage-blob";
import {
  assertCaptureKey,
  assertFileKey,
  assertSize,
  type CaptureFileStore,
  FileNotFoundError,
  fileKeyOf,
  verify,
} from "./port.ts";

/** The part of the SDK the adapter uses; lets tests inject a fake. */
export type BlobContainer = {
  uploadIfAbsent(
    name: string,
    bytes: Uint8Array,
    signal?: AbortSignal,
  ): Promise<void>;
  /** Null when the blob does not exist. */
  download(name: string): Promise<Uint8Array | null>;
  exists(name: string): Promise<boolean>;
  deleteBlob(name: string): Promise<boolean>;
};

function statusOf(error: unknown): number | undefined {
  return typeof error === "object" && error !== null && "statusCode" in error
    ? (error as { statusCode?: number }).statusCode
    : undefined;
}

/** Wraps a real container. The connection string never leaves this module. */
export function azureContainer(
  connectionString: string,
  containerName: string,
): BlobContainer {
  const container: ContainerClient =
    BlobServiceClient.fromConnectionString(connectionString).getContainerClient(
      containerName,
    );
  return {
    async uploadIfAbsent(name, bytes, signal) {
      try {
        await container.getBlockBlobClient(name).uploadData(bytes, {
          abortSignal: signal,
          // Write-once: never overwrite an existing blob.
          conditions: { ifNoneMatch: "*" },
          blobHTTPHeaders: { blobContentType: "application/octet-stream" },
        });
      } catch (error) {
        // 409/412: it already exists, which for content-addressed data
        // means the same bytes are already stored.
        const status = statusOf(error);
        if (status === 409 || status === 412) return;
        throw error;
      }
    },
    async download(name) {
      try {
        return new Uint8Array(
          await container.getBlockBlobClient(name).downloadToBuffer(),
        );
      } catch (error) {
        if (statusOf(error) === 404) return null;
        throw error;
      }
    },
    exists: (name) => container.getBlockBlobClient(name).exists(),
    async deleteBlob(name) {
      const { succeeded } = await container
        .getBlockBlobClient(name)
        .deleteIfExists();
      return succeeded;
    },
  };
}

/**
 * Production adapter: a private Azure Blob Storage container. Blob names are
 * the keys themselves.
 */
export function azureFileStore(container: BlobContainer): CaptureFileStore {
  return {
    async put(bytes, options) {
      assertSize(bytes);
      const key = fileKeyOf(bytes, options?.space);
      await container.uploadIfAbsent(key, bytes, options?.signal);
      return key;
    },
    async get(key) {
      assertFileKey(key);
      const bytes = await container.download(key);
      if (!bytes) throw new FileNotFoundError("file not found");
      return verify(key, bytes);
    },
    async exists(key) {
      assertFileKey(key);
      return container.exists(key);
    },
    async delete(key) {
      assertCaptureKey(key);
      return container.deleteBlob(key);
    },
  };
}
