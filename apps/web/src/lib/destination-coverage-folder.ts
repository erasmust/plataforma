import { constants } from "node:fs";
import { type FileHandle, open, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { loadDestinationCoverage } from "./destination-coverage.ts";

// Node does not expose Linux O_PATH. Pin the entry without opening a device
// or waiting for a FIFO writer, even if the name changes before stat().
const O_PATH = 0o10000000;
const ENTRY_FLAGS = O_PATH | constants.O_NOFOLLOW;
const DIRECTORY_FLAGS = ENTRY_FLAGS | constants.O_DIRECTORY;

function descriptorPath(handle: FileHandle) {
  return `/proc/self/fd/${handle.fd}`;
}

async function openChild(parent: FileHandle, name: string, flags: number) {
  const base = descriptorPath(parent);
  try {
    return await open(`${base}/${name}`, flags);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    // Missing procfs is an I/O failure, not a missing document.
    await stat(base);
    return null;
  }
}

function directoryParts(directory: string) {
  const parts = directory.split("/").filter((part) => part && part !== ".");
  if (
    process.platform !== "linux" ||
    !isAbsolute(directory) ||
    !parts.length ||
    parts.includes("..")
  )
    throw new Error("Invalid coverage directory");

  return parts;
}

async function* readDocument(entry: FileHandle) {
  const file = await open(descriptorPath(entry), constants.O_RDONLY);
  try {
    const buffer = new Uint8Array(64 * 1024);
    while (true) {
      const { bytesRead } = await file.read(buffer);
      if (!bytesRead) return;
      yield buffer.slice(0, bytesRead);
    }
  } finally {
    await file.close();
  }
}

export async function loadDestinationCoverageFromFolder(directory: string) {
  let folder: FileHandle | null | undefined;
  const entries: FileHandle[] = [];

  async function openDocument(name: "inventories.json" | "registry.json") {
    if (!folder) {
      const parts = directoryParts(directory);
      folder = await open("/", DIRECTORY_FLAGS);
      // O_NOFOLLOW checks only the last component. Keep the final directory
      // pinned across both documents, even if its name is replaced.
      for (const part of parts) {
        const parent: FileHandle = folder;
        folder = null;
        try {
          folder = await openChild(parent, part, DIRECTORY_FLAGS);
        } finally {
          await parent.close();
        }
        if (!folder) return null;
      }
    }
    const entry = await openChild(folder, name, ENTRY_FLAGS);
    if (!entry) return null;
    // Own the descriptor even if the caller never starts iterating.
    entries.push(entry);
    const info = await entry.stat();
    if (!info.isFile() || info.nlink !== 1)
      throw new Error("Invalid coverage document");
    return readDocument(entry);
  }

  let result: Awaited<ReturnType<typeof loadDestinationCoverage>>;
  try {
    result = await loadDestinationCoverage({
      openInventories: () => openDocument("inventories.json"),
      openRegistry: () => openDocument("registry.json"),
    });
  } finally {
    if (folder) entries.push(folder);
    for (const handle of entries) {
      try {
        await handle.close();
      } catch {
        result = { status: "unavailable" };
      }
    }
  }
  return result;
}
